/* Passport MRZ (ICAO 9303 TD3: two lines of 44 characters) reader.
   parseMrz(ocrText) finds the two lines, repairs common OCR mistakes using the check digits, and returns
   {surname, given, nationality, dob, sex, passportNo, expiry, personal, ic, valid, checks} or null.
   Works in the browser (window.Mrz) and in Node (module.exports). */
(function (root) {
  const W = [7, 3, 1];
  const val = c => (c === '<' ? 0 : /\d/.test(c) ? +c : c.charCodeAt(0) - 55);
  const cd = s => String([...s].reduce((a, c, i) => a + val(c) * W[i % 3], 0) % 10);
  const toDigit = { O: '0', Q: '0', D: '0', U: '0', I: '1', L: '1', T: '1', Z: '2', S: '5', B: '8', G: '6', A: '4' };
  const toAlpha = { 0: 'O', 1: 'I', 2: 'Z', 5: 'S', 8: 'B', 6: 'G', 4: 'A' };
  const digits = s => s.replace(/[A-Z]/g, c => toDigit[c] || c);
  const alphas = s => s.replace(/\d/g, c => toAlpha[c] || c);

  function normLine(l) {
    return l.toUpperCase().replace(/\s+/g, '').replace(/[«‹(\[{]/g, '<').replace(/[^A-Z0-9<]/g, '<');
  }

  // Try the passport number with letter/digit swaps until its check digit fits.
  function fixDoc(field, check) {
    if (cd(field) === check) return field;
    const opts = [...field].map(c => [...new Set([c, toDigit[c], toAlpha[c]].filter(Boolean))]);
    let best = null;
    const walk = (i, acc, changes) => {
      if (best || changes > 2) return;
      if (i === opts.length) { if (cd(acc) === check) best = acc; return; }
      for (const o of opts[i]) walk(i + 1, acc + o, changes + (o !== field[i]));
    };
    walk(0, '', 0);
    return best || field;
  }

  function parseMrz(text) {
    const lines = String(text).split(/\r?\n/).map(normLine).filter(l => l.length >= 30);
    let l1 = null, l2 = null;
    for (let i = 0; i < lines.length; i++) {
      if (/^P[A-Z<]/.test(lines[i]) && lines[i].includes('<<') && lines[i + 1]) { l1 = lines[i]; l2 = lines[i + 1]; break; }
    }
    if (!l2) { // fall back: the last two long lines
      const long = lines.filter(l => l.length >= 40);
      if (long.length >= 2) { l1 = long[long.length - 2]; l2 = long[long.length - 1]; }
    }
    if (!l1 || !l2) return null;
    l1 = (l1 + '<'.repeat(44)).slice(0, 44);
    l2 = (l2 + '<'.repeat(44)).slice(0, 44);

    const issuing = alphas(l1.slice(2, 5)).replace(/</g, '');
    let names = alphas(l1.slice(5)).replace(/<+$/, '');
    // filler '<' is often read as K, L or C: drop trailing pieces made only of those (or single letters)
    for (let m; (m = names.match(/<+([^<]*)$/)) && (/^[KLC]*$/.test(m[1]) || m[1].length === 1);) names = names.slice(0, m.index);
    names = names.replace(/[KLC]{4,}$/, '').replace(/<+$/, '');
    const [sur, giv = ''] = names.split('<<');
    const doc = fixDoc(l2.slice(0, 9), digits(l2[9]));
    const nat = alphas(l2.slice(10, 13)).replace(/</g, '');
    const dobR = digits(l2.slice(13, 19)), dobC = digits(l2[19]);
    const sex = { M: 'M', F: 'F', H: 'M', N: 'M' }[l2[20]] || '<';
    const expR = digits(l2.slice(21, 27)), expC = digits(l2[27]);
    const pers = l2.slice(28, 42), persC = l2[42];
    const persD = nat === 'MYS' ? digits(pers) : pers;
    const checks = {
      passport: cd(doc) === digits(l2[9]),
      dob: cd(dobR) === dobC,
      expiry: cd(expR) === expC,
      personal: persC === '<' ? !/[^<]/.test(pers) || true : cd(persD) === digits(persC)
    };
    const composite = doc + digits(l2[9]) + dobR + dobC + expR + expC + persD + (persC === '<' ? '<' : digits(persC));
    checks.composite = cd(composite) === digits(l2[43]);
    const yy = (s, future) => { const y = +s.slice(0, 2), now = new Date().getFullYear() % 100; return (future ? 2000 : (y > now ? 1900 : 2000)) + y; };
    const date = (s, future) => /^\d{6}$/.test(s) ? `${s.slice(4, 6)}/${s.slice(2, 4)}/${yy(s, future)}` : '';
    const personal = persD.replace(/<+$/, '').replace(/</g, '');
    return {
      issuing, nationality: nat,
      surname: (sur || '').replace(/</g, ' ').trim(), given: giv.replace(/</g, ' ').trim(),
      passportNo: doc.replace(/</g, ''), dob: date(dobR, false), sex, expiry: date(expR, true),
      personal, ic: nat === 'MYS' && /^\d{12}$/.test(personal) ? personal : '',
      checks, valid: checks.passport && checks.dob && checks.expiry && checks.composite,
      lines: [l1, l2]
    };
  }

  const api = { parseMrz, cd };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Mrz = api;
})(typeof self !== 'undefined' ? self : this);

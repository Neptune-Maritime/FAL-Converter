/* FAL -> MMSW converter. Plain script: works in the browser (window.FalConvert) and in Node (module.exports).
   convert(workbook, master) reads a SheetJS workbook and returns
   { sheets: [{name, header, rows}], fixes: [...], flags: [...] }.
   Each output cell is {t:'s'|'n', v} or null (blank). Flags point at sheet/row/col so the page can let the user edit them. */
(function (root) {
  // Keyword fallbacks for vessel files whose column names differ from the MMSW template (by column index).
  const HEADER_HINTS = {
    'FAL 7': { 0: /STOW|POSITION|BAY|LOCATION/, 1: /^REF|REFERENCE|BOOKING|B ?L\b/, 2: /MARK|CONTAINER|CNTR/, 3: /\bUN\b|UNNO|UN NO|UN NUMBER/,
      4: /SHIPPING|PROPER|TECHNICAL|DESCRIPTION|COMMODITY|SUBSTANCE/, 5: /CLASS|IMO|IMDG|HAZARD/, 6: /PACK.*GROUP|\bPG\b/, 7: /REMARK/,
      8: /NO.*PK|NUMBER.*PACK|PKGS?$|QUANTITY|QTY/, 9: /TYPE|KIND/, 10: /MASS|WEIGHT|KG|GROSS/, 11: /VOL|LIT|\(L\)|M3|CBM/, 12: /EMS|EMERGENCY/ },
    'FAL 3': { 0: /ARTICLE|DESCRIPTION|ITEM|NAME/, 1: /QUANT|QTY/, 2: /LOCATION|PLACE|STORE/, 3: /OFFICIAL/ },
    'FAL 5': { 0: /FAMILY|SURNAME|LAST NAME/, 1: /GIVEN|FIRST NAME/, 2: /RANK|RATING/, 3: /NATIONAL/, 4: /BIRTH.*DATE|DATE.*BIRTH|DOB/,
      5: /PLACE.*BIRTH|BIRTH.*PLACE/, 6: /GENDER|SEX/, 7: /EMBARK/, 9: /NATURE|TYPE.*DOC|ID.*TYPE/, 10: /PASSPORT.*NO|NO.*IDENTITY|DOCUMENT NO/,
      12: /SEAMAN|SEAMEN|SIRB|CDC/ }
  };
  // Usual packing group per IMDG class, taken from the team's accepted files (class 9 always III).
  const PG_BY_CLASS = { '1': 'II', '2': 'II', '2.1': 'II', '2.2': 'II', '2.3': 'II', '3': 'II', '4': 'II', '4.1': 'II', '4.2': 'II', '4.3': 'III',
    '5': 'II', '5.1': 'II', '5.2': 'III', '6': 'II', '6.1': 'II', '6.2': 'II', '7': 'III', '8': 'II', '9': 'III' };
  // FAL 4 "Other": MMSW rejected ~205 characters ("Other exceeds max length"); 172 was accepted (Sparrow).
  const OTHER_MAX = 170;
  function shortOther(t) {
    let s = t.replace(/\s+/g, ' ').trim();
    const steps = [
      x => x.replace(/\s*W\/\s*ACCESSOR(IES|Y)/gi, ''), x => x.replace(/\bACCESSOR(IES|Y)\b/gi, 'ACC'),
      x => x.replace(/\bPERSONAL EFFECTS?\b/gi, 'P.E'), x => x.replace(/\b(\d+)\s*(PCS|PC|PIECES?|NOS?|UNITS?)\.?\s+/gi, '$1 '),
      x => x.replace(/\bASSORTED\b/gi, 'ASST'), x => x.replace(/\s*,\s*/g, ','), x => x.replace(/\s*&\s*/g, '&')
    ];
    for (const f of steps) { if (s.length <= OTHER_MAX) break; s = f(s); }
    if (s.length > OTHER_MAX) { // still too long: keep whole items up to the limit, then "& P.E"
      const cut = s.slice(0, OTHER_MAX - 5); const k = cut.lastIndexOf(',');
      s = (k > 40 ? cut.slice(0, k) : cut).replace(/[,&\s]+$/, '') + '&P.E';
    }
    return s;
  }
  const SHEETS = [
    { key: 'FAL 3', name: 'FAL 3 - Ships Store EU',
      header: ['Name of Articles', 'Quantity', 'Location on Board', 'Official Use'] },
    { key: 'FAL 4', name: 'FAL 4 - Crews Effect',
      header: ['Family Name', 'Given Name', 'Rank/Rating', 'Restriction/Prohibition Article', 'Qty', 'Other'] },
    { key: 'FAL 5', name: 'FAL 5 - Crew List',
      header: ['Family Name', 'Given Name', 'Rank/Rating', 'Nationality', 'Date of Birth', 'Place of Birth', 'Gender',
        'Date of Embarkation', 'Date of Disembarkation', 'Nature of Identity Document', 'No of Identity Document',
        'Expiry Date', 'Seamen Book No', 'Expiry Date Seamen Book No'] },
    { key: 'FAL 6', name: 'FAL 6 - Passenger List',
      header: ['Family Name', 'Given Name', 'Nationality', 'Date of Birth', 'Gender', 'Type of Travel Document',
        'Sr No of Travel Document', 'Issuing Country of Travel Document', 'Issuing Date of Travel Document',
        'Expiry Date of Travel Document', 'Port of Embarkation', 'Port of Disembarkation', 'Transit Passenger or Not'] },
    { key: 'FAL 7', name: 'FAL 7 - IMDG Cargo',
      header: ['Stowage Position', 'Ref No', 'Marks & No', 'UN No', 'Shipping Name (Technical Specs)',
        'Class(Subsidairy/Risk(s)) ', 'Packing Group', 'Additional Remarks', 'No of Pkgs', 'Type of Pkgs',
        'Mass(Kg)', 'Volume(L)', 'EMS'] }
  ];

  // Common ways vessels write nationality -> country name used in the MMSW master list.
  const DEMONYMS = {
    'FILIPINO': 'PHILIPPINES', 'FILIPINA': 'PHILIPPINES', 'PHILIPPINE': 'PHILIPPINES', 'INDIAN': 'INDIA',
    'CHINESE': 'CHINA', 'PRC': 'CHINA', 'P R CHINA': 'CHINA', 'PEOPLES REPUBLIC OF CHINA': 'CHINA', 'PEOPLE S REPUBLIC OF CHINA': 'CHINA',
    'SRI LANKAN': 'SRI LANKA', 'BURMESE': 'MYANMAR', 'MYANMARESE': 'MYANMAR', 'MYANMAR NATIONAL': 'MYANMAR',
    'INDONESIAN': 'INDONESIA', 'MALAYSIAN': 'MALAYSIA', 'SINGAPOREAN': 'SINGAPORE', 'THAI': 'THAILAND',
    'VIETNAMESE': 'VIETNAM', 'VIET NAM': 'VIETNAM', 'BANGLADESHI': 'BANGLADESH', 'PAKISTANI': 'PAKISTAN', 'NEPALI': 'NEPAL', 'NEPALESE': 'NEPAL',
    'UKRAINIAN': 'UKRAINE', 'RUSSIAN': 'RUSSIAN FEDERATION', 'RUSSIA': 'RUSSIAN FEDERATION', 'POLISH': 'POLAND',
    'ROMANIAN': 'ROMANIA', 'BULGARIAN': 'BULGARIA', 'CROATIAN': 'CROATIA', 'SERBIAN': 'SERBIA', 'MONTENEGRIN': 'MONTENEGRO',
    'GEORGIAN': 'GEORGIA', 'LATVIAN': 'LATVIA', 'LITHUANIAN': 'LITHUANIA', 'ESTONIAN': 'ESTONIA', 'GREEK': 'GREECE',
    'TURKISH': 'TURKEY', 'TURKIYE': 'TURKEY', 'ITALIAN': 'ITALY', 'SPANISH': 'SPAIN', 'PORTUGUESE': 'PORTUGAL', 'FRENCH': 'FRANCE',
    'GERMAN': 'GERMANY', 'DUTCH': 'NETHERLANDS', 'BRITISH': 'UNITED KINGDOM', 'UK': 'UNITED KINGDOM', 'ENGLISH': 'UNITED KINGDOM',
    'SCOTTISH': 'UNITED KINGDOM', 'IRISH': 'IRELAND', 'NORWEGIAN': 'NORWAY', 'SWEDISH': 'SWEDEN', 'DANISH': 'DENMARK', 'FINNISH': 'FINLAND',
    'AMERICAN': 'UNITED STATES', 'USA': 'UNITED STATES', 'US': 'UNITED STATES', 'UNITED STATES OF AMERICA': 'UNITED STATES',
    'CANADIAN': 'CANADA', 'AUSTRALIAN': 'AUSTRALIA', 'NEW ZEALANDER': 'NEW ZEALAND', 'JAPANESE': 'JAPAN',
    'KOREAN': 'KOREA REPUBLIC OF', 'SOUTH KOREAN': 'KOREA REPUBLIC OF', 'SOUTH KOREA': 'KOREA REPUBLIC OF', 'KOREA': 'KOREA REPUBLIC OF',
    'NORTH KOREAN': 'KOREA DEMOCRATIC PEOPLE S REP OF', 'TAIWANESE': 'TAIWAN PROVINCE OF CHINA', 'TAIWAN': 'TAIWAN PROVINCE OF CHINA',
    'HONG KONGER': 'HONG KONG', 'ETHIOPIAN': 'ETHIOPIA', 'ERITREAN': 'ERITREA', 'KENYAN': 'KENYA', 'TANZANIAN': 'TANZANIA UNITED REPUBLIC OF',
    'TANZANIA': 'TANZANIA UNITED REPUBLIC OF', 'NIGERIAN': 'NIGERIA', 'GHANAIAN': 'GHANA', 'EGYPTIAN': 'EGYPT', 'SUDANESE': 'SUDAN',
    'SOUTH AFRICAN': 'SOUTH AFRICA', 'MOROCCAN': 'MOROCCO', 'TUNISIAN': 'TUNISIA', 'ALGERIAN': 'ALGERIA', 'IRANIAN': 'IRAN ISLAMIC REPUBLIC OF',
    'IRAN': 'IRAN ISLAMIC REPUBLIC OF', 'IRAQI': 'IRAQ', 'SYRIAN': 'SYRIAN ARAB REPUBLIC', 'SYRIA': 'SYRIAN ARAB REPUBLIC', 'LEBANESE': 'LEBANON',
    'JORDANIAN': 'JORDAN', 'YEMENI': 'YEMEN', 'OMANI': 'OMAN', 'EMIRATI': 'UNITED ARAB EMIRATES', 'UAE': 'UNITED ARAB EMIRATES',
    'SAUDI': 'SAUDI ARABIA', 'KUWAITI': 'KUWAIT', 'QATARI': 'QATAR', 'BAHRAINI': 'BAHRAIN', 'MALDIVIAN': 'MALDIVES', 'CAMBODIAN': 'CAMBODIA',
    'LAOTIAN': 'LAO PEOPLE S DEMOCRATIC REPUBLIC', 'LAOS': 'LAO PEOPLE S DEMOCRATIC REPUBLIC', 'BRUNEIAN': 'BRUNEI DARUSSALAM', 'BRUNEI': 'BRUNEI DARUSSALAM',
    'TIMORESE': 'TIMOR LESTE', 'EAST TIMOR': 'TIMOR LESTE', 'PAPUAN': 'PAPUA NEW GUINEA', 'FIJIAN': 'FIJI', 'KIRIBATI NATIONAL': 'KIRIBATI', 'TUVALUAN': 'TUVALU',
    'BRAZILIAN': 'BRAZIL', 'ARGENTINIAN': 'ARGENTINA', 'ARGENTINE': 'ARGENTINA', 'CHILEAN': 'CHILE', 'PERUVIAN': 'PERU', 'MEXICAN': 'MEXICO',
    'CUBAN': 'CUBA', 'HONDURAN': 'HONDURAS', 'PANAMANIAN': 'PANAMA', 'COLOMBIAN': 'COLOMBIA', 'VENEZUELAN': 'VENEZUELA', 'JAMAICAN': 'JAMAICA',
    'BELARUSIAN': 'BELARUS', 'MOLDOVAN': 'MOLDOVA REPUBLIC OF', 'MOLDOVA': 'MOLDOVA REPUBLIC OF', 'AZERBAIJANI': 'AZERBAIJAN', 'KAZAKH': 'KAZAKHSTAN',
    'UZBEK': 'UZBEKISTAN', 'ARMENIAN': 'ARMENIA', 'ALBANIAN': 'ALBANIA', 'SLOVENIAN': 'SLOVENIA', 'SLOVAK': 'SLOVAKIA', 'CZECH': 'CZECH REPUBLIC',
    'HUNGARIAN': 'HUNGARY', 'AUSTRIAN': 'AUSTRIA', 'SWISS': 'SWITZERLAND', 'BELGIAN': 'BELGIUM', 'MALTESE': 'MALTA', 'CYPRIOT': 'CYPRUS',
    'ICELANDIC': 'ICELAND', 'MACEDONIAN': 'MACEDONIA', 'NORTH MACEDONIA': 'MACEDONIA', 'BOSNIAN': 'BOSNIA AND HERZEGOVINA', 'ISRAELI': 'ISRAEL',
    'PALESTINIAN': 'PALESTINE STATE OF', 'MAURITIAN': 'MAURITIUS', 'MADAGASCAN': 'MADAGASCAR', 'MALAGASY': 'MADAGASCAR', 'SENEGALESE': 'SENEGAL',
    'CAMEROONIAN': 'CAMEROON', 'UGANDAN': 'UGANDA', 'SOMALI': 'SOMALIA', 'IVORIAN': 'COTE D IVOIRE', 'IVORY COAST': 'COTE D IVOIRE',
    'LIBERIAN': 'LIBERIA', 'SIERRA LEONEAN': 'SIERRA LEONE', 'ANGOLAN': 'ANGOLA', 'MOZAMBICAN': 'MOZAMBIQUE', 'ZAMBIAN': 'ZAMBIA', 'ZIMBABWEAN': 'ZIMBABWE',
    'MONGOLIAN': 'MONGOLIA', 'AFGHAN': 'AFGHANISTAN', 'BHUTANESE': 'BHUTAN', 'SAMOAN': 'SAMOA', 'TONGAN': 'TONGA', 'MARSHALLESE': 'MARSHALL ISLANDS',
    'SOLOMON ISLANDER': 'SOLOMON ISLANDS', 'VANUATUAN': 'VANUATU', 'NI VANUATU': 'VANUATU', 'TRINIDADIAN': 'TRINIDAD AND TOBAGO', 'GUYANESE': 'GUYANA',
    'ECUADORIAN': 'ECUADOR', 'URUGUAYAN': 'URUGUAY', 'PARAGUAYAN': 'PARAGUAY', 'BOLIVIAN': 'BOLIVIA', 'GUATEMALAN': 'GUATEMALA', 'NICARAGUAN': 'NICARAGUA',
    'SALVADORAN': 'EL SALVADOR', 'COSTA RICAN': 'COSTA RICA', 'DOMINICAN': 'DOMINICAN REPUBLIC', 'HAITIAN': 'HAITI', 'BAHAMIAN': 'BAHAMAS',
    'BARBADIAN': 'BARBADOS', 'BELIZEAN': 'BELIZE', 'SURINAMESE': 'SURINAME', 'LIBYAN': 'LIBYA', 'DJIBOUTIAN': 'DJIBOUTI', 'GAMBIAN': 'GAMBIA',
    'GUINEAN': 'GUINEA', 'TOGOLESE': 'TOGO', 'BENINESE': 'BENIN', 'NAMIBIAN': 'NAMIBIA', 'BOTSWANAN': 'BOTSWANA', 'MALAWIAN': 'MALAWI',
    'RWANDAN': 'RWANDA', 'BURUNDIAN': 'BURUNDI', 'CONGOLESE': 'CONGO', 'GABONESE': 'GABON', 'CAPE VERDEAN': 'CAPE VERDE', 'SEYCHELLOIS': 'SEYCHELLES',
    'COMORAN': 'COMOROS', 'TAJIK': 'TAJIKISTAN', 'TURKMEN': 'TURKMENISTAN', 'KYRGYZ': 'KYRGYZSTAN', 'MACANESE': 'MACAO', 'MACAU': 'MACAO'
  };

  const PKG_ABBR = { CNTR: 'CONTAINER', CNTRS: 'CONTAINER', CTNR: 'CONTAINER', CONT: 'CONTAINER', CONTAINERS: 'CONTAINER', CTR: 'CONTAINER',
    CTN: 'CARTONS', CTNS: 'CARTONS', CARTON: 'CARTONS', PKG: 'PACKAGES', PKGS: 'PACKAGES', PK: 'PACKAGES', PLT: 'PALLETS', PLTS: 'PALLETS',
    PALLET: 'PALLETS', DRM: 'DRUMS', DRMS: 'DRUMS', DRUM: 'DRUMS', BX: 'BOXES', BOX: 'BOXES', BXS: 'BOXES', BAG: 'BAGS', BG: 'BGS',
    BDL: 'BUNDLES', BDLS: 'BUNDLES', BUNDLE: 'BUNDLES', CS: 'CASES', CASE: 'CASES', CYL: 'CYLINDER', CYLINDERS: 'CYLINDER',
    PC: 'PIECES', PCS: 'PIECES', PIECE: 'PIECES', UNIT: 'UNITS', COIL: 'COILS', ROLL: 'ROLLS', REEL: 'REELS', IBC: 'CONTAINER', ISOTANK: 'CONTAINER', 'ISO TANK': 'CONTAINER' };
  // Proper shipping name only: drop "(including ...)", lower-case qualifiers and N.O.S. (accepted files did this).
  function shortName(v) {
    let s = (v == null ? '' : String(v)).replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!s) return '';
    const p = s.indexOf('(');
    if (p > 3 && (s.length > 40 || /\([a-z]/.test(s))) s = s.slice(0, p);
    const parts = s.split(',').map(x => x.trim()).filter(Boolean);
    const keep = [];
    for (const x of parts) { if (/^[a-z]/.test(x) && /[\d%]/.test(x)) break; keep.push(x); }
    if (!keep.length && parts[0]) keep.push(parts[0]);
    while (keep.join(', ').length > 45 && keep.length > 1) keep.pop(); // longest accepted name seen is 42 characters
    return keep.join(', ').replace(/[\s,;:]+$/, '').trim();
  }
  // MMSW chokes on full-width / non-ASCII characters (e.g. Chinese commas): map the common ones, drop the rest.
  function ascii(s) {
    return s.replace(/[\uFF01-\uFF5E]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/[\u3001\u3002]/g, ',')
      .replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[\u2013\u2014]/g, '-').replace(/\u00A0|\u3000/g, ' ')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7E\r\n\t]/g, '').replace(/[`'"]/g, '');
  }
  const BUNKERS = /^(VLSFO|LSFO|HSFO|HFO|IFO|MDO|MGO|LSMGO|ULSFO|FUEL( OIL)?|DIESEL( OIL)?|GAS ?OIL|LUB(E|RICATING)? ?OIL|LUBOIL|L\.?O\.?|F\.?O\.?|D\.?O\.?|CYL(INDER)? ?OIL|SYSTEM OIL|FRESH ?WATER|F\.?W\.?)$/;
  const MONTHS = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, SEPT: 9, OCT: 10, NOV: 11, DEC: 12 };
  const EMPTYISH = /^(|NIL|NILL|NONE|NON|NO|N\/?A|N\.A\.?|NA|-+|0|NOT APPLICABLE)$/;

  const clean = v => ascii(v == null ? '' : String(v)).replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  const key = v => clean(v).toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
  const S = v => (v === '' || v == null ? null : { t: 's', v: String(v) });
  const N = v => ({ t: 'n', v: Number(v) });
  const pad = n => String(n).padStart(2, '0');

  // Turn whatever is in a cell into a text date dd/mm/yyyy. kind: 'past' (birth) or 'future' (expiry/embark).
  function toDate(raw, kind) {
    if (raw == null || raw === '') return { ok: false, empty: true };
    let d, m, y;
    if (typeof raw === 'number' || raw instanceof Date) {
      let dt = raw instanceof Date ? raw : null;
      if (!dt) { // Excel serial (1900 system)
        const ms = Math.round((raw - 25569) * 86400000);
        dt = new Date(ms);
        d = dt.getUTCDate(); m = dt.getUTCMonth() + 1; y = dt.getUTCFullYear();
      } else { d = dt.getDate(); m = dt.getMonth() + 1; y = dt.getFullYear(); }
    } else {
      const s = clean(raw).toUpperCase();
      let r;
      if ((r = s.match(/^(\d{1,2})[\/\-. ](\d{1,2})[\/\-. ](\d{2,4})$/))) { d = +r[1]; m = +r[2]; y = +r[3]; }
      else if ((r = s.match(/^(\d{4})[\/\-. ](\d{1,2})[\/\-. ](\d{1,2})$/))) { y = +r[1]; m = +r[2]; d = +r[3]; }
      else if ((r = s.match(/^(\d{1,2})[\/\-. ]?([A-Z]{3,4})[A-Z]*[\/\-. ,]*(\d{2,4})$/)) && MONTHS[r[2]]) { d = +r[1]; m = MONTHS[r[2]]; y = +r[3]; }
      else if ((r = s.match(/^([A-Z]{3,4})[A-Z]*[\/\-. ]+(\d{1,2})[, ]+(\d{4})$/)) && MONTHS[r[1]]) { m = MONTHS[r[1]]; d = +r[2]; y = +r[3]; }
      else if (/^\d{5}(\.\d+)?$/.test(s)) return toDate(Number(s), kind);
      else return { ok: false };
      if (y < 100) {
        const nowYY = new Date().getFullYear() % 100;
        y += kind === 'past' ? (y > nowYY ? 1900 : 2000) : 2000;
      }
    }
    if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && y > 1900 && y < 2100)) return { ok: false };
    // a day the month doesn't have (31/11, 30/02): MMSW rejects it, so suggest the month's last day
    const last = new Date(y, m, 0).getDate();
    if (d > last) return { ok: false, bad: true, v: `${pad(d)}/${pad(m)}/${y}`, fix: `${pad(last)}/${pad(m)}/${y}` };
    return { ok: true, v: `${pad(d)}/${pad(m)}/${y}` };
  }

  const isNum = v => typeof v === 'number' || /^-?\d+(\.\d+)?$/.test(clean(v));
  // passport / seaman book / travel document numbers: letters and digits only
  const idText = v => (typeof v === 'number' ? String(Math.round(v)) : clean(v).toUpperCase().replace(/[^A-Z0-9]/g, ''));

  function convert(wb, master, XLSX) {
    const natSet = new Set(master.nationalities);
    const natByKey = new Map(master.nationalities.map(n => [key(n), n]));
    const pkgByKey = new Map(master.pkgs.map(p => [key(p), p]));
    const portCodes = master.ports ? new Map(master.ports.map(([c, n]) => [c.toUpperCase(), n])) : null;
    const portByName = master.ports ? new Map(master.ports.map(([c, n]) => [key(n), c])) : null;
    const fixes = [], flags = [];
    const out = [];

    function editDist(a, b, max) {
      if (Math.abs(a.length - b.length) >= max) return max;
      let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
      for (let i = 1; i <= a.length; i++) {
        const cur = [i]; let rowMin = i;
        for (let j = 1; j <= b.length; j++) {
          cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
          if (a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], prev[j - 2 < 0 ? 0 : j - 2] + 1);
          if (cur[j] < rowMin) rowMin = cur[j];
        }
        if (rowMin >= max) return max;
        prev = cur;
      }
      return prev[b.length];
    }
    function nationality(raw) {
      const k = key(raw);
      if (!k) return { ok: false, v: '' };
      if (natByKey.has(k)) return { ok: true, v: natByKey.get(k) };
      if (DEMONYMS[k]) return { ok: true, v: DEMONYMS[k] };
      const k2 = k.replace(/\bNATIONAL(ITY)?\b/, '').trim();
      if (natByKey.has(k2)) return { ok: true, v: natByKey.get(k2) };
      if (DEMONYMS[k2]) return { ok: true, v: DEMONYMS[k2] };
      const starts = master.nationalities.filter(n => key(n).startsWith(k));
      if (starts.length === 1) return { ok: true, v: starts[0] };
      // spelling mistakes (PHILLIPINES -> PHILIPPINES): closest country within 2 letters, if only one
      if (k.length >= 5) {
        let best = null, bestD = 3, tie = false;
        for (const n of master.nationalities) {
          const d = editDist(k, key(n), 3); if (d >= 3) continue;
          if (d < bestD) { best = n; bestD = d; tie = false; } else if (d === bestD) tie = true;
        }
        if (best && !tie && bestD <= 2) return { ok: true, v: best, spelling: true };
      }
      return { ok: false, v: clean(raw).toUpperCase() };
    }

    function pkgType(raw) {
      const k = key(raw);
      if (!k) return null;
      if (pkgByKey.has(k)) return pkgByKey.get(k);
      if (PKG_ABBR[k]) return PKG_ABBR[k];
      const words = k.split(' ');
      for (const w of words.slice().reverse()) {
        for (const cand of [w, w + 'S', w + 'ES', w.replace(/S$/, ''), w.replace(/ES$/, '')]) {
          if (pkgByKey.has(cand)) return pkgByKey.get(cand);
        }
      }
      if (/\bBOX/.test(k)) return 'BOXES';
      if (/\bDRUM/.test(k)) return 'DRUMS';
      if (/\bCONT(AINER)?S?\b|\bCNTR|\bISO TANK|\bTANK/.test(k)) return 'CONTAINER';
      return null;
    }

    // Locate input sheet and map its header names to target columns.
    function findSheet(spec) {
      const n = wb.SheetNames.find(s => key(s).startsWith(key(spec.key))) ||
        wb.SheetNames.find(s => key(s).includes(key(spec.name.split(' - ')[1])));
      if (!n) return null;
      const aoa = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: '' });
      // header row: first row that matches at least 2 target headers
      let hr = 0, best = -1;
      for (let i = 0; i < Math.min(aoa.length, 15); i++) {
        const hits = aoa[i].filter(c => spec.header.some(h => key(h) === key(c))).length;
        if (hits > best) { best = hits; hr = i; }
      }
      const hdr = aoa[hr] || [];
      // 1) exact name, 2) same letters ignoring spaces/punctuation/typos like Subsidairy, 3) keyword hints
      const tight = v => key(v).replace(/[^A-Z]/g, '').replace(/SUBSIDAIRY/g, 'SUBSIDIARY');
      const taken = new Set();
      const map = spec.header.map(h => { const i = hdr.findIndex(c => key(c) === key(h)); if (i >= 0) taken.add(i); return i; });
      spec.header.forEach((h, j) => {
        if (map[j] >= 0) return;
        let i = hdr.findIndex((c, k) => !taken.has(k) && clean(c) && tight(c) === tight(h));
        const hint = (HEADER_HINTS[spec.key] || {})[j];
        if (i < 0 && hint) i = hdr.findIndex((c, k) => !taken.has(k) && hint.test(key(c)));
        if (i >= 0) { map[j] = i; taken.add(i); }
      });
      if (best >= spec.header.length - 1) spec.header.forEach((h, j) => { if (map[j] < 0 && !taken.has(j)) map[j] = j; });
      const rows = aoa.slice(hr + 1);
      let items = null;
      // FAL 4 variant: one column per dutiable item (Cigarette(pcs), Beer(case)...) and an unlabelled "other effects" column.
      if (spec.key === 'FAL 4' && map[3] < 0) {
        const used = new Set(map.filter(x => x >= 0));
        items = [];
        const width = Math.max(hdr.length, ...rows.map(r => r.length));
        for (let c = 0; c < width; c++) {
          if (used.has(c)) continue;
          if (clean(hdr[c])) items.push({ idx: c, label: clean(hdr[c]).replace(/[（(]\s*([^)）]*)[)）]/, ' $1').toUpperCase().trim() });
          else if (map[5] < 0 && rows.some(r => clean(r[c]) && !isNum(r[c]))) map[5] = c;
        }
      }
      return { name: n, rows, map, items };
    }

    const note = (sheet, r, c, from, to, why) => fixes.push({ sheet, row: r, col: c, from: clean(from), to: to == null ? '' : String(to), why });
    const flag = (sheet, r, c, value, msg, options) => flags.push({ sheet, row: r, col: c, value: value == null ? '' : String(value), msg, options });

    for (const spec of SHEETS) {
      const src = findSheet(spec);
      const sheet = { name: spec.name, header: spec.header, rows: [] };
      out.push(sheet);
      if (!src) { fixes.push({ sheet: spec.name, row: -1, col: -1, from: '', to: '', why: 'Sheet missing in vessel file, added with header only' }); continue; }
      const get = (row, j) => (src.map[j] >= 0 ? row[src.map[j]] : '');
      let stowSeq = 0;
      const dataRows = src.rows.filter(r => {
        const vals = spec.header.map((_, j) => key(get(r, j))).filter(Boolean);
        return vals.length && !vals.every(v => EMPTYISH.test(v));
      });
      if (!dataRows.length && src.rows.some(r => r.some(c => clean(c)))) {
        fixes.push({ sheet: spec.name, row: -1, col: -1, from: 'NIL row', to: '', why: 'No entries, so only the header row is kept' });
      }
      if (spec.key === 'FAL 3') {
        for (let i = dataRows.length - 1; i >= 0; i--) {
          const nm = key(get(dataRows[i], 0)).replace(/ /g, ' ');
          if (false && BUNKERS.test(nm)) {
            fixes.push({ sheet: spec.name, row: -1, col: -1, from: clean(get(dataRows[i], 0)) + ' ' + clean(get(dataRows[i], 1)), to: '', why: 'Fuel / oil / water row removed (as in accepted files)' });
            dataRows.splice(i, 1);
          }
        }
      }
      dataRows.forEach((r, i) => {
        const raw = spec.header.map((_, j) => get(r, j));
        const o = raw.map(v => (clean(v) === '' ? null : (typeof v === 'number' ? N(v) : S(clean(v)))));
        const rn = i; // index into sheet.rows
        const txt = (j, v, why) => { const nv = v === '' || v == null ? null : S(v); if (clean(raw[j]) !== (nv ? nv.v : '')) note(spec.name, rn, j, raw[j], nv ? nv.v : '', why); o[j] = nv; };
        const num = (j, why) => { if (clean(raw[j]) === '') return false; if (isNum(raw[j])) { if (typeof raw[j] !== 'number') note(spec.name, rn, j, raw[j], Number(clean(raw[j])), why || 'Number stored as text'); o[j] = N(clean(raw[j])); return true; } return false; };
        // Quantities: NIL / NONE / N.A / - become 0, "100 pcs" or "1,200 kg" become the number.
        const qty = (j, label) => {
          if (num(j)) return true;
          const t = clean(raw[j]);
          if (!t || EMPTYISH.test(key(t)) || !/\d/.test(t)) { // NIL, TBA, TBC, N/A or any text without a number -> 0
            if (t) note(spec.name, rn, j, raw[j], 0, `${label} written as 0`); o[j] = N(0); return true; }
          const m = t.replace(/(\d),(\d{3})/g, '$1$2').match(/^(\d+(\.\d+)?)\s*[A-Za-z(.\/]*/);
          if (m && m[0].length >= t.replace(/\s+/g, ' ').length - 12) { note(spec.name, rn, j, raw[j], m[1], 'Unit removed, number only'); o[j] = N(m[1]); return true; }
          return false;
        };
        const date = (j, kind, required) => {
          const d = toDate(raw[j], kind);
          if (d.ok) { if (typeof raw[j] === 'string' && clean(raw[j]) === d.v) { o[j] = S(d.v); return; } note(spec.name, rn, j, typeof raw[j] === 'number' ? '(Excel date)' : raw[j], d.v, 'Date written as dd/mm/yyyy text'); o[j] = S(d.v); }
          else if (d.bad) { o[j] = S(d.fix); flag(spec.name, rn, j, d.fix, `${d.v} is not a real date (the month has fewer days). Changed to ${d.fix}, please check`); }
          else if (d.empty) { o[j] = null; if (required) flag(spec.name, rn, j, '', 'Date missing'); }
          else { o[j] = S(clean(raw[j])); flag(spec.name, rn, j, clean(raw[j]), 'Date not understood, use dd/mm/yyyy'); }
        };
        // IDs made only of digits are written as numbers (accepted files did this, e.g. 000070079 -> 70079)
        const idCell = (j, label) => {
          const t = idText(raw[j]);
          // Always text: MMSW reads a long all-digit number such as 776658797 as 7.76659e+008 and rejects it.
          if (typeof raw[j] === 'number') { o[j] = S(t); note(spec.name, rn, j, raw[j], t, `${label} number saved as text so MMSW reads it correctly`); }
          else txt(j, t, `${label} number tidied`);
        };
        const expired = (j, label) => {
          const c = o[j]; if (!c) return; const m = String(c.v).match(/^(\d\d)\/(\d\d)\/(\d{4})$/); if (!m) return;
          const d = new Date(+m[3], +m[2] - 1, +m[1]); const t = new Date(); t.setHours(0, 0, 0, 0);
          if (d < t) { flag(spec.name, rn, j, c.v, `${label} expired on ${c.v}. Enter the new expiry date`); if (label === 'Passport' && o[10]) flag(spec.name, rn, 10, String(o[10].v), `Passport expired on ${c.v}. Enter the new passport number`); }
        };
        const fillNames = () => {
          const a = clean(raw[0]), b = clean(raw[1]);
          if (!a && b) { o[0] = S(b); note(spec.name, rn, 0, '', b, 'Family name empty, filled with the given name'); }
          else if (a && !b) { o[1] = S(a); note(spec.name, rn, 1, '', a, 'Given name empty, filled with the family name'); }
        };
        const name = j => txt(j, clean(raw[j]).toUpperCase() === clean(raw[j]) ? clean(raw[j]) : clean(raw[j]), 'Extra spaces removed');
        const nat = (j, label) => {
          const n = nationality(raw[j]);
          if (n.ok) txt(j, n.v, n.spelling ? 'Spelling corrected to MMSW country list' : 'Matched to MMSW country list');
          else { o[j] = S(n.v); flag(spec.name, rn, j, n.v, `${label} not in MMSW list`, 'nationalities'); }
        };
        const gender = j => {
          const k = key(raw[j]);
          const v = /^M(ALE)?$/.test(k) ? 'Male' : /^F(EMALE)?$/.test(k) ? 'Female' : null;
          if (v) txt(j, v, 'Gender written as Male/Female'); else { o[j] = S(clean(raw[j])); flag(spec.name, rn, j, clean(raw[j]), 'Gender must be Male or Female', 'genders'); }
        };
        const idType = j => {
          const k = key(raw[j]);
          if (!k || /^P(P|ASS(PORT)?)?$|PASSPORT/.test(k)) txt(j, 'Passport', 'Identity document written as Passport');
          else { o[j] = S(clean(raw[j])); flag(spec.name, rn, j, clean(raw[j]), 'MMSW only accepts Passport', 'idDocs'); }
        };

        if (spec.key === 'FAL 3') {
          txt(0, clean(raw[0]).replace(/\s*\((ctns?|cartons?|pcs|pkts?|btls?|cases?|kgs?|ltrs?|mt|tins?|bags?)\)\s*$/i, ''), 'Unit removed from article name');
          if (!qty(1, 'Quantity')) flag(spec.name, rn, 1, clean(raw[1]), 'Quantity must be a number');
          txt(2, /^BOND(ED)? STORES?$/.test(key(raw[2])) ? 'Bonded Store' : /^PROVISION STORES?$/.test(key(raw[2])) ? 'Provision Store' : clean(raw[2]), 'Location tidied');
          if (key(raw[3]) !== 'YES') txt(3, 'YES', 'Official Use must be YES');
          else o[3] = S(clean(raw[3]));
        }
        if (spec.key === 'FAL 4') {
          name(0); name(1); fillNames(); txt(2, clean(raw[2]), 'Extra spaces removed');
          if (src.items) {
            const have = src.items.map(it => ({ it, q: Number(clean(r[it.idx])) || 0 })).filter(x => x.q > 0);
            if (have.length) note(spec.name, rn, 3, have.map(x => `${x.it.label} ${x.q}`).join(', '), 'NIL', 'Separate dutiable-item columns replaced by NIL / 0 (as in accepted files)');
            raw[3] = ''; raw[4] = 0;
          }
          const rk = key(raw[3]);
          if (EMPTYISH.test(rk)) {
            txt(3, 'NIL', 'Restriction written as NIL');
            if (!(isNum(raw[4]) && Number(clean(raw[4])) === 0)) note(spec.name, rn, 4, raw[4], 0, 'Qty is 0 when restriction is NIL');
            o[4] = N(0);
          } else {
            txt(3, clean(raw[3]));
            if (!qty(4, 'Qty')) flag(spec.name, rn, 4, clean(raw[4]), 'Qty of restricted articles must be a number');
          }
          const ot = clean(raw[5]);
          if (!ot || EMPTYISH.test(key(ot))) { o[5] = S('PERSONAL EFFECTS'); note(spec.name, rn, 5, raw[5], 'PERSONAL EFFECTS', 'Other was empty or 0, filled with PERSONAL EFFECTS'); }
          else if (ot.length <= OTHER_MAX) txt(5, ot, 'Extra spaces removed');
          else { const sh = shortOther(ot); o[5] = S(sh); note(spec.name, rn, 5, ot, sh, `Other shortened to ${sh.length} characters (MMSW rejects long text: "Other exceeds max length")`); }
        }
        if (spec.key === 'FAL 5') {
          name(0); name(1); fillNames(); txt(2, clean(raw[2]), 'Extra spaces removed');
          if (!clean(raw[0]) && !clean(raw[1])) flag(spec.name, rn, 0, '', 'Family name missing');
          nat(3, 'Nationality');
          date(4, 'past', true);
          const pob = clean(raw[5]);
          if (/[,.\-]/.test(pob)) txt(5, pob.split(',')[0].replace(/^[A-Za-z]{1,3}\.\s*/, '').replace(/[.\-]/g, '').trim(), 'Commas, dots and hyphens not allowed in Place of Birth');
          else txt(5, pob, 'Extra spaces removed');
          if (!pob) flag(spec.name, rn, 5, '', 'Place of birth missing');
          gender(6);
          date(7, 'future', true);
          if (clean(raw[8])) { note(spec.name, rn, 8, raw[8], '', 'Disembarkation date left blank (as in accepted files)'); }
          o[8] = null;
          idType(9);
          if (clean(raw[10])) idCell(10, 'Passport'); else flag(spec.name, rn, 10, '', 'Passport number missing');
          date(11, 'future', true); expired(11, 'Passport');
          if (clean(raw[12])) idCell(12, 'Seaman book'); else o[12] = null;
          if (/^(UNLIMITED|UNLIMIT|PERMANENT|INDEFINITE|LIFETIME|NO EXPIRY|NIL|N ?A)$/.test(key(raw[13]))) { o[13] = null; note(spec.name, rn, 13, raw[13], '', 'Seaman book expiry "' + clean(raw[13]) + '" left blank'); } else { date(13, 'future', false); expired(13, 'Seaman book'); }
        }
        if (spec.key === 'FAL 6') {
          name(0); name(1); fillNames(); nat(2, 'Nationality'); date(3, 'past', true); gender(4); idType(5);
          if (clean(raw[6])) txt(6, idText(raw[6]), 'Document number written as text'); else flag(spec.name, rn, 6, '', 'Travel document number missing');
          nat(7, 'Issuing country'); date(8, 'past', false); date(9, 'future', true);
          o[11] = null; if (clean(raw[11])) note(spec.name, rn, 11, raw[11], '', 'Port of Disembarkation left empty');
          for (const j of [10]) {
            const v = clean(raw[j]).toUpperCase().replace(/\s+/g, '');
            if (portCodes && portCodes.has(v)) txt(j, v, 'Port code tidied');
            else if (portByName && portByName.has(key(raw[j]))) txt(j, portByName.get(key(raw[j])), 'Port name changed to UN/LOCODE');
            else { o[j] = S(clean(raw[j])); flag(spec.name, rn, j, clean(raw[j]), 'Port code not in MMSW list (use 5-letter code, e.g. MYPKG)'); }
          }
          const t = key(raw[12]);
          if (/^(Y|YES|TRUE)$/.test(t)) txt(12, 'Yes', 'Transit written as Yes/No');
          else if (/^(N|NO|FALSE|NIL)?$/.test(t)) txt(12, 'No', 'Transit written as Yes/No');
          else { o[12] = S(clean(raw[12])); flag(spec.name, rn, 12, clean(raw[12]), 'Transit must be Yes or No', 'transit'); }
        }
        if (spec.key === 'FAL 7') {
          if (!num(0, 'Stowage position stored as text (accepted files use a number)')) txt(0, clean(raw[0]), 'Extra spaces removed');
          if (!clean(raw[0])) { o[0] = N(++stowSeq); note(spec.name, rn, 0, '', stowSeq, 'Stowage position empty, numbered in sequence 1, 2, 3...'); }
          if (!clean(raw[1])) { if (clean(raw[2])) { o[1] = S(clean(raw[2])); note(spec.name, rn, 1, '', clean(raw[2]), 'Ref No empty, filled with the container number (as in accepted files)'); } else o[1] = null; }
          else if (!num(1)) txt(1, clean(raw[1]));
          txt(2, clean(raw[2]), 'Extra spaces removed');
          if (!num(3, 'UN number stored as text')) flag(spec.name, rn, 3, clean(raw[3]).replace(/^UN\s*/i, ''), 'UN number must be 4 digits');
          const sn = shortName(raw[4]);
          txt(4, sn, 'Shipping name shortened to the proper name (as in accepted files)');
          if (!sn) flag(spec.name, rn, 4, '', 'Shipping name missing');
          else if (sn.length > 45) flag(spec.name, rn, 4, sn, 'Shipping name is long (accepted names are 45 characters or less); please shorten');
          const cl = clean(raw[5]);
          if (isNum(cl)) num(5, 'Class stored as text'); else if (cl && !EMPTYISH.test(key(cl))) txt(5, cl); else { o[5] = null; flag(spec.name, rn, 5, '', 'IMDG class missing, please fill in'); }
          const pg = key(raw[6]).replace(/^PG ?/, '');
          const pgv = { '1': 'I', '2': 'II', '3': 'III', I: 'I', II: 'II', III: 'III' }[pg];
          if (pgv) txt(6, pgv, 'Packing group written as I/II/III');
          else {
            // fill from the IMDG class. Same UN in accepted files first, then the class's usual group.
            const unK = String(o[3] ? o[3].v : clean(raw[3])).replace(/^UN\s*/i, '');
            const cls = String(o[5] ? o[5].v : '').trim();
            const byUn = master.pg && master.pg[unK];
            const byClass = PG_BY_CLASS[cls] || PG_BY_CLASS[cls.split('.')[0]];
            const v = byUn || byClass;
            if (v) { o[6] = S(v); note(spec.name, rn, 6, raw[6], v, byUn ? `Packing group from accepted files for UN ${unK}` : `Packing group filled from IMDG class ${cls}`); }
            else { o[6] = null; flag(spec.name, rn, 6, '', 'Packing group missing or "-", please fill in (I, II or III)', ['I', 'II', 'III']); }
          }
          txt(7, 'NIL', 'Additional Remarks written as NIL (as in accepted files)');
          if (!num(8) && !clean(raw[8])) { o[8] = N(1); note(spec.name, rn, 8, '', 1, 'No of Pkgs empty, filled with 1'); }
          else if (!num(8)) {
            o[8] = N(1);
            flag(spec.name, rn, 8, '1', `No of Pkgs must be a number (vessel wrote "${clean(raw[8])}")`);
          }
          const pt = pkgType(raw[9]);
          if (!clean(raw[9])) { o[9] = S('CONTAINER'); note(spec.name, rn, 9, '', 'CONTAINER', 'Type of Pkgs empty, filled with CONTAINER'); }
          else if (pt && (key(pt) === key(raw[9]) || PKG_ABBR[key(raw[9])])) txt(9, pt, 'Package type matched to MMSW list');
          else { o[9] = S(pt || 'CONTAINER'); flag(spec.name, rn, 9, pt || 'CONTAINER', `Package type must be from MMSW list (vessel wrote "${clean(raw[9])}")`, 'pkgs'); }
          if (!num(10)) flag(spec.name, rn, 10, clean(raw[10]), 'Mass (kg) must be a number');
          if (!num(11)) { if (clean(raw[11]) && !EMPTYISH.test(key(raw[11]))) flag(spec.name, rn, 11, clean(raw[11]), 'Volume (L) must be a number'); else { note(spec.name, rn, 11, raw[11], 0, 'Empty volume written as 0 (as in accepted files)'); o[11] = N(0); } }
          const ems = clean(raw[12]).toUpperCase().replace(/\s*,\s*/g, ',').replace(/\s*-\s*/g, '-');
          const unKey = String(Math.round(Number(clean(raw[3]).replace(/^UN\s*/i, ''))) || '');
          if (ems) txt(12, ems, 'EMS tidied');
          else if (master.ems && master.ems[unKey]) { note(spec.name, rn, 12, '', master.ems[unKey], `EMS for UN ${unKey} taken from earlier accepted files`); o[12] = S(master.ems[unKey]); }
          else { o[12] = null; flag(spec.name, rn, 12, '', `EMS missing and UN ${unKey || '?'} not seen before, please fill in (e.g. F-E,S-D)`); }
        }
        sheet.rows.push(o);
      });
    }
    // keep flagged cells' values in the grid in sync with the suggestion
    for (const f of flags) {
      const sh = out.find(s => s.name === f.sheet);
      const cur = sh.rows[f.row][f.col];
      if (f.value !== '' && (!cur || String(cur.v) !== f.value)) sh.rows[f.row][f.col] = isNum(f.value) && [1, 4, 8, 10, 11].includes(f.col) && f.sheet !== 'FAL 5 - Crew List' ? N(f.value) : S(f.value);
    }
    return { sheets: out, fixes, flags };
  }

  // Column widths copied from the team's accepted FAL files (Calibri 11, plain, no borders).
  const FAL_WIDTHS = {
    'FAL 3 - Ships Store EU': [33, 9.86, 18.14, 11.14],
    'FAL 4 - Crews Effect': [13.86, 28.57, 12.57, 30.57, 4.71, 6.71],
    'FAL 5 - Crew List': [13.86, 28.57, 16.43, 11, 12.14, 31.14, 7.57, 19.29, 22.29, 27, 23.29, 11.86, 16.14, 27],
    'FAL 6 - Passenger List': [13.57, 12.71, 11.57, 13, 8.14, 25.29, 25.71, 35.71, 32.43, 31.71, 20.29, 23.43, 24.57],
    'FAL 7 - IMDG Cargo': [16.43, 7, 13.86, 6.71, 59.43, 23.57, 13.71, 18.57, 10.29, 12, 9, 10.29, 9.14]
  };
  // Build an .xls (BIFF8) workbook from the converted sheets.
  // xlsx-js-style keeps style tables between writes; a styled .xlsx write would
  // otherwise leave bad XF indexes in the next .xls. Use a fresh library instance.
  function freshLib(XLSX) {
    const mk = typeof make_xlsx_lib === 'function' ? make_xlsx_lib : (typeof globalThis !== 'undefined' && globalThis.make_xlsx_lib);
    if (!mk) return XLSX;
    const o = {}; mk(o); return o;
  }
  // Alignment copied from the accepted files. SheetJS writes no alignment into .xls, so each
  // alignment gets its own number format (all of them display like General) and the XF
  // records are patched afterwards. [horizontal, vertical]: 0 general, 1 left, 2 centre, 3 right;
  // vertical 1 centre, 2 bottom.
  const ALIGN_FMT = {
    'General': [0, 1],               // most cells: text left, numbers right, centred vertically
    '@': [1, 1],                     // left: FAL 3 Quantity, FAL 5 numbers and dates
    '0': [3, 1],                     // FAL 7 "IMDG Class" header (right-aligned in the template)
    'General;-General': [0, 2],      // FAL 7 data rows sit at the bottom
    'General;-General;0': [1, 2],    // FAL 7 Volume, left
    'General;-General;General': [2, 2] // FAL 7 EMS, centred
  };
  const FAL5_DATES = [4, 7, 11, 13];
  function cellFormat(sheet, c, cell) {
    if (sheet.startsWith('FAL 5')) return (cell.t === 'n' || FAL5_DATES.includes(c)) ? '@' : null;
    if (sheet.startsWith('FAL 3')) return (c === 1 && cell.t === 'n') ? '@' : null;
    // FAL 7 keeps plain General cells (as in the team's files) apart from Volume, which they left-align.
    if (sheet.startsWith('FAL 7')) return (c === 11 && cell.t === 'n') ? '@' : null;
    return null;
  }
  function alignXls(XLSX, data) {
    const CFB = XLSX.CFB; if (!CFB) return data;
    const cfb = CFB.read(new Uint8Array(data), { type: 'array' });
    const ent = CFB.find(cfb, 'Workbook'); if (!ent) return data;
    const b = ent.content; let p = 0, xf = 0; const fmts = { 0: 'General', 1: '0', 49: '@' };
    while (p + 4 <= b.length) {
      const type = b[p] | (b[p + 1] << 8), len = b[p + 2] | (b[p + 3] << 8), d = p + 4;
      if (type === 0x041E) { // Format record: id, then XLUnicodeString
        const id = b[d] | (b[d + 1] << 8), n = b[d + 2] | (b[d + 3] << 8), wide = b[d + 4] & 1;
        let str = ''; for (let i = 0; i < n; i++) str += String.fromCharCode(wide ? b[d + 5 + 2 * i] | (b[d + 6 + 2 * i] << 8) : b[d + 5 + i]);
        fmts[id] = str;
      }
      if (type === 0x00E0) {
        if (xf >= 16) { const a = ALIGN_FMT[fmts[b[d + 2] | (b[d + 3] << 8)]] || [0, 1]; b[d + 6] = a[0] | (a[1] << 4); }
        xf++;
      }
      if (type === 0x000A) break; // end of workbook globals
      p = d + len;
    }
    return CFB.write(cfb, { type: 'array' });
  }
  function build(result, XLSX) {
    XLSX = freshLib(XLSX);
    const wb = XLSX.utils.book_new();
    for (const s of result.sheets) {
      const ws = {};
      s.header.forEach((h, c) => { ws[XLSX.utils.encode_cell({ r: 0, c })] = { t: 's', v: h }; });
      if (s.name.startsWith('FAL 7')) ws.F1.z = '0'; // the template has this one header right-aligned
      s.rows.forEach((row, r) => row.forEach((cell, c) => {
        if (!cell) return;
        const o = { t: cell.t, v: cell.v };
        const z = cellFormat(s.name, c, cell); if (z) o.z = z;
        ws[XLSX.utils.encode_cell({ r: r + 1, c })] = o;
      }));
      ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(s.rows.length, 0), c: s.header.length - 1 } });
      const w = FAL_WIDTHS[s.name]; if (w) ws['!cols'] = w.map(width => ({ width }));
      ws['!rows'] = Array.from({ length: s.rows.length + 1 }, () => ({ hpt: 15 }));
      XLSX.utils.book_append_sheet(wb, ws, s.name);
    }
    return alignXls(XLSX, XLSX.write(wb, { bookType: 'xls', type: 'array' }));
  }

  // Apply a user's value to a flagged cell.
  function setCell(result, f, value) {
    const sh = result.sheets.find(s => s.name === f.sheet);
    const numericCols = { 'FAL 3 - Ships Store EU': [1], 'FAL 4 - Crews Effect': [4], 'FAL 7 - IMDG Cargo': [1, 3, 5, 8, 10, 11] }[f.sheet] || [];
    const v = String(value).trim();
    sh.rows[f.row][f.col] = v === '' ? null : (numericCols.includes(f.col) && isNum(v) ? N(v) : S(v));
  }

  // Immigration crew manifest ("Format Penyatuan"): one H row with voyage details, then one C row per crew member.
  // Samples: H date/time = date prepared; lastPort + date/time = previous port and ETA here; nextPort + date/time = ETD to next port; col 16 = gross tonnage or 0.
  // h = {arrDate, arrTime, vessel, agent, flag, lastPort, lastDate, lastTime, nextPort, nextDate, nextTime} (dates yyyy-mm-dd, times hh:mm)
  const ymd = v => { const m = String(v || '').match(/^(\d\d)\/(\d\d)\/(\d{4})$/) || null; if (m) return Number(m[3] + m[2] + m[1]); const i = String(v || '').match(/^(\d{4})-(\d\d)-(\d\d)$/); return i ? Number(i[1] + i[2] + i[3]) : null; };
  const hms = v => { const m = String(v || '').match(/^(\d{1,2}):(\d\d)/); return m ? Number(m[1].padStart(2, '0') + m[2] + '00') : null; };
  function penyatuanRows(result, h, iso3) {
    const crew = result.sheets.find(s => s.key === 'FAL 5' || s.name === 'FAL 5 - Crew List').rows;
    const val = (r, i) => (r[i] ? String(r[i].v) : '');
    const problems = [];
    const C = crew.map((r, i) => {
      const nat = val(r, 3).toUpperCase(), code = iso3[nat] || '';
      if (!code) problems.push(`Crew row ${i + 2}: no country code for nationality "${val(r, 3)}"`);
      const g = /^F/i.test(val(r, 6)) ? 2 : 1;
      return ['C', (result.ic && result.ic[i]) || null, (val(r, 0).trim().toUpperCase() === val(r, 1).trim().toUpperCase() ? val(r, 0) : `${val(r, 0)} ${val(r, 1)}`).replace(/\s+/g, ' ').trim().toUpperCase(), ymd(val(r, 4)), g, code, val(r, 10), code, ymd(val(r, 11)), 0];
    });
    const n = C.length;
    const H = ['H', ymd(h.arrDate), hms(h.arrTime), (h.vessel || '').toUpperCase().trim(), (h.agent || '').toUpperCase().trim(), 2,
      (h.flag || '').toUpperCase().trim(), (h.lastPort || '').toUpperCase().trim(), ymd(h.lastDate), hms(h.lastTime),
      (h.nextPort || '').toUpperCase().trim(), ymd(h.nextDate), hms(h.nextTime), n, 0, Number(h.grt) || 0, n, 0, 0, 0];
    return { rows: [H, ...C], problems };
  }
  // Layout copied from the team's Penyatuan files: Calibri 9, left aligned, no borders, fixed column widths.
  const PEN_WIDTHS = [9.14, 13, 40, 19.29, 13.29, 8.14, 15.43, 14.29, 14.57, 7, 11, 9, 7.14, 5.71, 9.14, 9.14, 9.14, 9.14, 9.14, 9.14];
  function buildPenyatuan(result, h, iso3, XLSX) {
    XLSX = freshLib(XLSX);
    const { rows } = penyatuanRows(result, h, iso3);
    const ws = {};
    const thin = { style: 'thin', color: { rgb: 'FF000000' } };
    rows.forEach((row, r) => {
      const last = r === 0 ? 20 : 10;
      for (let c = 0; c < last; c++) {
        const v = row[c];
        const cell = v === null || v === undefined || v === '' ? { t: 's', v: '' } : typeof v === 'number' ? { t: 'n', v } : { t: 's', v: String(v) };
        cell.s = { font: { name: 'Calibri', sz: 9 }, alignment: { horizontal: 'left' }};
        if (r > 0 && c === 6) cell.z = '@';
        if (c === 1) { cell.z = '0'; if (r > 0 && cell.v !== '') { cell.t = 's'; cell.v = String(cell.v); } }
        if (cell.z) cell.s.numFmt = cell.z;
        ws[XLSX.utils.encode_cell({ r, c })] = cell;
      }
    });
    ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length - 1, c: 19 } });
    ws['!cols'] = PEN_WIDTHS.map(width => ({ width, customWidth: 1 }));
    ws['!rows'] = rows.map(() => ({ hpt: 12 }));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
    return XLSX.write(wb, { bookType: 'xlsx', type: 'array', cellStyles: true });
  }

  const api = { convert, build, setCell, toDate, SHEETS, penyatuanRows, buildPenyatuan };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.FalConvert = api;
})(typeof self !== 'undefined' ? self : this);

import json
s=open('site/index.html').read()
xl=open('node_modules/xlsx-js-style/dist/xlsx.bundle.js').read().replace('{sz:12,color:{theme:1},name:"Arial",family:2,scheme:"minor"}','{sz:11,color:{theme:1},name:"Calibri",family:2,scheme:"minor"}')  # .xls default font = Calibri 11 like the accepted files
conv=open('site/convert.js').read()+'\n'+open('site/mrz.js').read()
master=json.load(open('site/master.json')); master['ports']=json.load(open('site/ports.json'))
iso=json.load(open('site/iso3.json'))
ems=json.load(open('site/ems.json'))
J=lambda o: json.dumps(o,separators=(',',':')).replace('<','\\u003c')
def rep(a,b):
    global s
    assert a in s, a[:60]; s=s.replace(a,b)
rep('<link rel="preconnect" href="https://fonts.googleapis.com">\n<link href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&display=swap" rel="stylesheet">\n','')
rep('<script src="https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js"></script>\n<script src="https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js"></script>\n<script src="convert.js"></script>\n<script src="mrz.js"></script>',
 '<script>'+xl.replace('</script','<\\/script')+'</script>\n<script>'+conv+'</script>\n<script>window.FAL_MASTER='+J(master)+';window.FAL_ISO3='+J(iso)+';window.FAL_EMS='+J(ems)+';window.FAL_PG='+J(json.load(open('site/pg.json')))+';</script>')
rep("Promise.all([fetch('master.json').then(r => r.json()), fetch('ports.json').then(r => r.json())])\n    .then(([m, p]) => { m.ports = p; master = m; $('loading').classList.add('hide'); })\n    .catch(() => { $('loading').textContent = 'Could not load the reference lists. Reload the page.'; });",
 "master = window.FAL_MASTER; $('loading').classList.add('hide');")
rep('<meta name="claude:search"','<meta name="description"')
open('/mnt/project-files/FAL-MMSW-Converter.html','w').write(s)
# DESKTOP build: same page, OCR files loaded from the app folder, no preview banner logic needed
import os
d=s.replace('<script>window.FAL_MASTER=','<script>window.FAL_LOCAL_OCR="app://fal/ocr/";</script>\n<script>window.FAL_MASTER=',1)
d=d.replace('Needs internet the first time.','Works offline.').replace(" + ' If your browser asks to allow multiple downloads, choose Allow.'",'')
os.makedirs('/tmp/desk/app',exist_ok=True)
open('/tmp/desk/app/index.html','w').write(d)

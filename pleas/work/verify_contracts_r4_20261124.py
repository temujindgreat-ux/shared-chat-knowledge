"""Verify private source fidelity and live exports; never call a signing-send API."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import hashlib, io, json, os, subprocess
from bs4 import BeautifulSoup
from PIL import Image
from pypdf import PdfReader
import requests

WORK=Path(__file__).resolve().parent
SOURCE=WORK.parent/'tmp/pdfs/contracts-r4-20261124'
DEST=SOURCE/'live-qa'
ROOT='https://pajoe.com/field-agreements/'
EXPECTED={'supplemental':('standard-2026-11-24-r4',10),'isaias':('isaias-2026-11-24-r4',10),'ale':('ale-2026-11-24-r3',10),'flood':('flood-2026-11-24-r3',11)}

def login():
    record=Path(os.environ['LOCALAPPDATA'])/'PAJOE/Field Agreements access.txt'
    password=next(l[len('Password: '):] for l in record.read_text().splitlines() if l.startswith('Password: '))
    session=requests.Session()
    r=session.post(ROOT,data={'password':password},headers={'Origin':'https://pajoe.com'},allow_redirects=False,timeout=30)
    assert r.status_code==303,'Private builder unlock failed'
    return session

def verify():
    DEST.mkdir(parents=True,exist_ok=True);assets=DEST/'app-assets';assets.mkdir(exist_ok=True)
    report={'errors':[],'source_images':0,'exports':{},'older_exports':{}}
    def check(ok,msg):
        if not ok:report['errors'].append(msg)
    def privacy(r,label):
        check('no-store' in r.headers.get('Cache-Control',''),label+' cache headers')
        check('noindex' in r.headers.get('X-Robots-Tag',''),label+' robots headers')
    auth=login();anon=requests.Session()
    page=auth.get(ROOT,timeout=30);privacy(page,'builder');soup=BeautifulSoup(page.text,'html.parser');order=[]
    for tag in soup.select('script[src]'):
        src=tag['src']
        if src.startswith('/'):continue
        r=auth.get(ROOT+src,timeout=30);check(r.status_code==200,'script '+src);privacy(r,src)
        (assets/Path(src).name).write_bytes(r.content);order.append(Path(src).name)
    (assets/'load-order.json').write_text(json.dumps(order))
    options={a:{'fields':{'Claim Type':'Emergency' if a=='isaias' else 'NonEmergency',**({'ALE Property':'Home'} if a=='ale' else {})}} for a in EXPECTED}
    (assets/'fixture-options.json').write_text(json.dumps(options))
    runner=(WORK/'latest_contract_qa_packets_20261124.cjs').read_text()
    runner=runner.replace("loadOrder.filter(f => f !== 'app.js')", "loadOrder.filter(f => f === 'fields.js' || f === 'agreement-fields.js' || f === 'model.js' || f.startsWith('templates-'))")
    runner_path=DEST/'contract-fixtures.cjs';runner_path.write_text(runner,encoding='utf-8')
    generated=subprocess.run(['node',str(runner_path),str(assets)],check=True,capture_output=True,text=True)
    fixtures=json.loads(generated.stdout);(DEST/'synthetic-requests.json').write_text(generated.stdout)
    report['roles']=fixtures['roles'];pixels={}
    for f in fixtures['packets']:
        key=f['agreement'];version,pages=EXPECTED[key]
        check(f['body']['template']==version,key+' version');check(f['pages']==pages,key+' page count')
        check(not f['modelIssues'],key+' model issues '+str(f['modelIssues']))
    def image_check(task):
        f,num=task;key=f['agreement'];name=f['directory']+f'/{num}.png';r=auth.get(ROOT+name,timeout=45)
        assert r.status_code==200,'Missing '+name
        source=SOURCE if key in ['supplemental','isaias'] else SOURCE.with_name('contracts-latest-20261124')
        with Image.open(io.BytesIO(r.content)) as live,Image.open(source/'import-package/packet-previews'/key/f'{num}.png') as original:
            a=hashlib.sha256(live.convert('RGB').tobytes()).hexdigest();b=hashlib.sha256(original.convert('RGB').tobytes()).hexdigest()
        return name,a,a==b,'no-store' in r.headers.get('Cache-Control','') and 'noindex' in r.headers.get('X-Robots-Tag','')
    tasks=[(f,i+1) for f in fixtures['packets'] for i in range(f['pages'])]
    with ThreadPoolExecutor(max_workers=4) as pool:
        for name,pixel,match,private in pool.map(image_check,tasks):
            pixels[name]=pixel;check(match,'source pixels changed '+name);check(private,'image privacy '+name)
            if match:report['source_images']+=1
    for f in fixtures['packets']:
        key=f['agreement'];denied=anon.get(ROOT+f['directory']+'/1.png',allow_redirects=False,timeout=30)
        check(denied.status_code==403,key+' anonymous image');privacy(denied,key+' denied image')
        r=auth.post(ROOT+'api/export/pdf',json=f['body'],headers={'Origin':'https://pajoe.com'},timeout=60)
        check(r.status_code==200,key+' export HTTP '+str(r.status_code));privacy(r,key+' PDF')
        if r.status_code!=200:continue
        (DEST/(key+'.pdf')).write_bytes(r.content);pdf=PdfReader(io.BytesIO(r.content))
        report['exports'][key]={'pages':len(pdf.pages),'template':f['body']['template'],'bytes':len(r.content)}
        check(len(pdf.pages)==f['pages'],key+' PDF page count')
        text=' '.join(' '.join(p.extract_text().split()) for p in pdf.pages)
        for expected in ['Jordan Example','Taylor Example',f['adjuster'],'Riley Example','$125,000','two coats of paint','QA public note for agreement.']:
            check(expected in text,key+' missing '+expected)
        check('PRIVATE_QA_OMIT' not in text,key+' private notes leaked');check('TEST DRAFT' not in text,key+' watermark')
        for expected in ['12 Sample Lane, Parkland, FL 33076',f['lossAddress']]:check(expected in ' '.join(pdf.pages[5].extract_text().split()),key+' missing address '+expected)
        for i,p in enumerate(pdf.pages):
            name=f['directory']+f'/{i+1}.png'
            check(len(p.images)==1 and hashlib.sha256(p.images[0].image.convert('RGB').tobytes()).hexdigest()==pixels[name],key+' embedded source page '+str(i+1))
        for expected in ['Example Flood Insurance','QA-POLICY-123','QA-CLAIM-456']:check(expected in ' '.join(pdf.pages[6].extract_text().split()),key+' insurance field '+expected)
    previous=json.loads((SOURCE/'previous-export-requests.json').read_text());baseline=json.loads((SOURCE/'previous-export-baseline.json').read_text())
    for f in previous['packets']:
        key=f['agreement'];r=auth.post(ROOT+'api/export/pdf',json=f['body'],headers={'Origin':'https://pajoe.com'},timeout=60)
        same=r.status_code==200 and hashlib.sha256(r.content).hexdigest()==baseline[key]
        check(same,key+' older reviewed PDF changed');report['older_exports'][key]={'http':r.status_code,'byte_identical':same}
    r=auth.post(ROOT+'api/signing/config',json={},headers={'Origin':'https://pajoe.com'},timeout=30)
    report['boldsign_configured']=r.status_code==200 and r.json().get('configured') is True
    check(report['boldsign_configured'],'BoldSign config')
    (DEST/'report.json').write_text(json.dumps(report,indent=2));return report

if __name__=='__main__':
    result=verify();print(json.dumps(result,indent=2));raise SystemExit(bool(result['errors']))

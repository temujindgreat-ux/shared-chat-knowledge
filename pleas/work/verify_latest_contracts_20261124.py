"""Read-only live checks for the two replacement PDFs. No BoldSign send calls or database writes."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess

from bs4 import BeautifulSoup
from PIL import Image
from pypdf import PdfReader
import requests

WORK = Path(__file__).resolve().parent
ROOT = 'https://pajoe.com/field-agreements/'
SOURCE = WORK.parent / 'tmp' / 'pdfs' / 'contracts-latest-20261124'
DEST = SOURCE / 'live-qa'


def verify():
    DEST.mkdir(parents=True, exist_ok=True)
    assets = DEST / 'app-assets'
    assets.mkdir(exist_ok=True)
    report = {'errors':[], 'new_images':0, 'exports':{}, 'older_exports':{}}
    errors = report['errors']
    def check(ok, msg):
        if not ok: errors.append(msg)
    def privacy(res, name):
        check('no-store' in res.headers.get('Cache-Control',''), name+' cache headers')
        check('noindex' in res.headers.get('X-Robots-Tag',''), name+' noindex header')
    record = Path(os.environ['LOCALAPPDATA']) / 'PAJOE' / 'Field Agreements access.txt'
    password = next(l[len('Password: '):] for l in record.read_text().splitlines() if l.startswith('Password: '))
    with requests.Session() as auth, requests.Session() as anonymous:
        login = auth.post(ROOT,data={'password':password},headers={'Origin':'https://pajoe.com'},allow_redirects=False,timeout=25)
        check(login.status_code==303,'unlock failed')
        if login.status_code!=303:return report
        page=auth.get(ROOT,timeout=25);privacy(page,'builder')
        soup=BeautifulSoup(page.text,'html.parser');load_order=[]
        for script in soup.select('script[src]'):
            src=script['src']
            if src.startswith('/'):continue
            res=auth.get(ROOT+src,timeout=25);privacy(res,src)
            check(res.status_code==200,'script unavailable: '+src)
            (assets/Path(src).name).write_bytes(res.content);load_order.append(Path(src).name)
        (assets/'load-order.json').write_text(json.dumps(load_order))
        options=json.loads((WORK/'latest-contract-fixture-options-20261124.json').read_text())
        (assets/'fixture-options.json').write_text(json.dumps(options))
        generated=subprocess.run(['node',str(WORK/'latest_contract_qa_packets_20261124.cjs'),str(assets)],check=True,capture_output=True,text=True)
        fixtures=json.loads(generated.stdout);(DEST/'synthetic-requests.json').write_text(generated.stdout)
        report['roles']=fixtures['roles']
        new={f['agreement']:f for f in fixtures['packets'] if f['agreement'] in ('flood','ale')}
        for doc,fixture in new.items():
            check(fixture['body']['template']==doc+'-2026-11-24-r3',doc+' not on replacement version')
            check(fixture['pages']==(11 if doc=='flood' else 10),doc+' model wrong page count')
            check(not fixture['modelIssues'],doc+' has packet issues: '+str(fixture['modelIssues']))
        expected_pixels={}
        tasks=[(doc,fixture,i+1) for doc,fixture in new.items() for i in range(fixture['pages'])]
        def image_check(task):
            doc,fixture,num=task;name=fixture['directory']+f'/{num}.png'
            res=auth.get(ROOT+name,timeout=35);problems=[]
            if res.status_code!=200:return(name,None,['missing page image: '+name])
            with Image.open(io.BytesIO(res.content)) as image, Image.open(SOURCE/'import-package'/'packet-previews'/doc/f'{num}.png') as reference:
                current=hashlib.sha256(image.convert('RGB').tobytes()).hexdigest()
                original=hashlib.sha256(reference.convert('RGB').tobytes()).hexdigest()
                if current!=original:problems.append('replacement source pixels changed: '+name)
            if 'no-store' not in res.headers.get('Cache-Control','') or 'noindex' not in res.headers.get('X-Robots-Tag',''):problems.append('private image headers: '+name)
            return(name,current,problems)
        with ThreadPoolExecutor(max_workers=4) as pool:
            for name,pixels,problems in pool.map(image_check,tasks):
                expected_pixels[name]=pixels;errors.extend(problems)
                if not problems:report['new_images']+=1
        for doc,fixture in new.items():
            denied=anonymous.get(ROOT+fixture['directory']+'/1.png',timeout=25,allow_redirects=False)
            check(denied.status_code==403,doc+' new image anonymously accessible');privacy(denied,doc+' denied image')
        for fixture in fixtures['packets']:
            doc=fixture['agreement'];res=auth.post(ROOT+'api/export/pdf',json=fixture['body'],headers={'Origin':'https://pajoe.com'},timeout=60)
            check(res.status_code==200,doc+' export failed: '+str(res.status_code));privacy(res,doc+' PDF')
            if res.status_code!=200:continue
            (DEST/f'{doc}.pdf').write_bytes(res.content);pdf=PdfReader(io.BytesIO(res.content))
            report['exports'][doc]={'pages':len(pdf.pages),'bytes':len(res.content),'template':fixture['body']['template']}
            check(len(pdf.pages)==fixture['pages'],doc+' exported page count')
            text=' '.join(' '.join(p.extract_text().split()) for p in pdf.pages)
            for expected in ['Jordan Example','Taylor Example',fixture['adjuster'],'Riley Example','$125,000','two coats of paint','QA public note for agreement.']:
                check(expected in text,doc+' missing '+expected)
            check('PRIVATE_QA_OMIT' not in text,doc+' internal notes leaked')
            check('TEST DRAFT' not in text,doc+' watermark present')
            for expected in ['12 Sample Lane, Parkland, FL 33076',fixture['lossAddress']]:
                check(expected in ' '.join(pdf.pages[5].extract_text().split()),doc+' contract address missing: '+expected)
            if doc in new:
                for i,pdfpage in enumerate(pdf.pages):
                    key=fixture['directory']+f'/{i+1}.png'
                    check(len(pdfpage.images)==1 and hashlib.sha256(pdfpage.images[0].image.convert('RGB').tobytes()).hexdigest()==expected_pixels[key],doc+f' PDF page{i+1} source image')
                insurer=' '.join(pdf.pages[6].extract_text().split())
                for expected in ['Example Flood Insurance','QA-POLICY-123','QA-CLAIM-456']:
                    check(expected in insurer,doc+' insurer section missing '+expected)
            if doc=='flood':
                last=' '.join(pdf.pages[10].extract_text().split())
                for expected in ['01/02/1970','03/04/1972','Miami, FL','Tampa, FL','Morgan Example','QA76543','Example Flood Insurance','10/05/2026',fixture['lossAddress']]:
                    check(expected in last,'NFIP letter missing '+expected)
                check('Joseph Whitefall' not in text,'old fixed adjuster leaked into new Flood')
        old_fixtures=json.loads((SOURCE/'previous-export-requests.json').read_text())
        baseline=json.loads((SOURCE/'previous-export-baseline.json').read_text())
        for fixture in old_fixtures['packets']:
            doc=fixture['agreement'];res=auth.post(ROOT+'api/export/pdf',json=fixture['body'],headers={'Origin':'https://pajoe.com'},timeout=60)
            same=res.status_code==200 and hashlib.sha256(res.content).hexdigest()==baseline[doc]
            report['older_exports'][doc]={'http':res.status_code,'byte_identical':same}
            check(same,'older reviewed export changed: '+doc)
        cfg=auth.post(ROOT+'api/signing/config',json={},headers={'Origin':'https://pajoe.com'},timeout=25)
        report['boldsign_configured']=cfg.status_code==200 and cfg.json().get('configured') is True
        check(report['boldsign_configured'],'BoldSign not configured')
    (DEST/'report.json').write_text(json.dumps(report,indent=2))
    return report


if __name__=='__main__':
    result=verify();print(json.dumps(result,indent=2));raise SystemExit(bool(result['errors']))

"""Verify published Custom fee PDFs and old versions; no signing-send calls."""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import copy,hashlib,io,json,subprocess,uuid
from bs4 import BeautifulSoup
from PIL import Image
from pypdf import PdfReader,PdfWriter
from verify_contracts_r4_20261124 import login,ROOT,WORK
SOURCE=WORK.parent/'tmp/pdfs/custom-fee-20261124'
DEST=SOURCE/'live-qa'
R4=SOURCE.with_name('contracts-r4-20261124')

def verify():
    DEST.mkdir(parents=True,exist_ok=True);assets=DEST/'app-assets';assets.mkdir(exist_ok=True)
    auth=login();anon=__import__('requests').Session();report={'errors':[],'custom_images':0,'rates':{},'invalid_exports':{},'prior_exports':{}}
    def check(ok,msg):
        if not ok:report['errors'].append(msg)
    def post(action,body):return auth.post(ROOT+action,json=body,headers={'Origin':'https://pajoe.com'},timeout=60)
    html=auth.get(ROOT,timeout=30);soup=BeautifulSoup(html.text,'html.parser');order=[]
    for tag in soup.select('script[src]'):
        src=tag['src']
        if src.startswith('/'):continue
        r=auth.get(ROOT+src,timeout=30);check(r.status_code==200,'script '+src);(assets/Path(src).name).write_bytes(r.content);order.append(Path(src).name)
    (assets/'load-order.json').write_text(json.dumps(order))
    runner=(WORK/'latest_contract_qa_packets_20261124.cjs').read_text().replace("loadOrder.filter(f => f !== 'app.js')","loadOrder.filter(f => f === 'fields.js' || f === 'agreement-fields.js' || f === 'model.js' || f.startsWith('templates-'))")
    runner_path=DEST/'fixtures.cjs';runner_path.write_text(runner,encoding='utf-8')
    def fixture(rate):
        options={a:{'fields':{'Claim Type':'Emergency' if a=='isaias' else 'NonEmergency',**({'ALE Property':'Home'} if a=='ale' else {}),**({'Fee Percent':rate} if a=='custom' else {})}} for a in ['supplemental','isaias','ale','flood','custom']}
        (assets/'fixture-options.json').write_text(json.dumps(options))
        r=subprocess.run(['node',str(runner_path),str(assets)],capture_output=True,text=True,check=True);data=json.loads(r.stdout)
        return next(p for p in data['packets'] if p['agreement']=='custom')
    current=fixture('20');check(current['body']['template']=='standard-custom-2026-11-24','new template');check(current['pages']==10,'page count');check(not current['modelIssues'],'model issues')
    def page_image(num):
        url=current['directory']+f'/{num}.png';r=auth.get(ROOT+url,timeout=40);check(r.status_code==200,'image '+str(num))
        reference=SOURCE/'custom-08.png' if num==8 else R4/'import-package/packet-previews/supplemental'/f'{num}.png'
        with Image.open(io.BytesIO(r.content)) as im,Image.open(reference) as ref:match=im.size==ref.size and im.convert('RGB').tobytes()==ref.convert('RGB').tobytes();digest=hashlib.sha256(im.convert('RGB').tobytes()).hexdigest()
        return num,match,digest
    image_digests={}
    with ThreadPoolExecutor(max_workers=4) as pool:
        for num,match,digest in pool.map(page_image,range(1,11)):
            check(match,'source pixels page '+str(num));image_digests[num]=digest
            if match:report['custom_images']+=1
    check(anon.get(ROOT+current['directory']+'/8.png',timeout=30).status_code==403,'anonymous fee image')
    visual=PdfWriter()
    for rate in ['20','15','12.5']:
        f=fixture(rate);raw=next(o for o in f['rawOverlays'] if o['key']=='Fee Percent');check(raw['lines']==[rate],'wrong reviewed rate '+rate)
        r=post('api/export/pdf',f['body']);check(r.status_code==200,'PDF rate '+rate)
        if r.status_code!=200:continue
        pdf=PdfReader(io.BytesIO(r.content));check(len(pdf.pages)==10,'export pages '+rate);text=pdf.pages[7].extract_text().strip();check(text==rate,'PDF rate text '+repr(text))
        check(len(pdf.pages[7].images)==1 and hashlib.sha256(pdf.pages[7].images[0].image.convert('RGB').tobytes()).hexdigest()==image_digests[8],'fee background '+rate)
        label=rate.replace('.','_');(DEST/('custom-'+label+'.pdf')).write_bytes(r.content);(DEST/('request-'+label+'.json')).write_text(json.dumps(f['body']));visual.add_page(pdf.pages[7])
        report['rates'][rate]={'http':r.status_code,'pages':len(pdf.pages),'fee_text':text,'fee_font':raw['size'],'fee_rect':raw['rect']}
    fee_index=next(i for i,o in enumerate(current['rawOverlays']) if o['key']=='Fee Percent')
    for name,value in [('blank',''),('zero','0'),('above_maximum','21'),('too_many_decimals','12.345')]:
        body=copy.deepcopy(current['body']);body['overlays'][fee_index]['lines']=[value];r=post('api/export/pdf',body);check(r.status_code==422,'invalid fee '+name);report['invalid_exports'][name]=r.status_code
    for name in ['missing','duplicate']:
        body=copy.deepcopy(current['body'])
        if name=='missing':body['overlays'].pop(fee_index)
        else:body['overlays'].append(copy.deepcopy(body['overlays'][fee_index]))
        r=post('api/export/pdf',body);check(r.status_code==422,'invalid fee '+name);report['invalid_exports'][name]=r.status_code
    fixtures=json.loads((SOURCE/'previous-export-requests.json').read_text());baseline=json.loads((SOURCE/'previous-export-baseline.json').read_text())
    for f in fixtures['packets']:
        r=post('api/export/pdf',f['body']);same=r.status_code==200 and hashlib.sha256(r.content).hexdigest()==baseline[f['agreement']];check(same,'prior export '+f['agreement']);report['prior_exports'][f['agreement']]=same
    uid=str(uuid.uuid4());r=post('api/drafts/create',{'id':uid,'kind':'working','agreement':'custom','title':'QA custom backend 20261124','body':'Synthetic Custom fee draft wording.'});check(r.status_code==201,'custom backend create')
    if r.status_code==201:
        other=login();r2=other.post(ROOT+'api/drafts/get',json={'id':uid},headers={'Origin':'https://pajoe.com'},timeout=30);check(r2.status_code==200 and r2.json().get('item',{}).get('agreement')=='custom','custom draft other session')
        r=post('api/drafts/delete',{'id':uid,'version':r.json()['item']['version']});check(r.status_code==200,'custom test cleanup')
    report['custom_backend_verified']=not any('custom' in e.lower() and 'backend' in e.lower() for e in report['errors'])
    cfg=post('api/signing/config',{});report['boldsign_configured']=cfg.status_code==200 and cfg.json().get('configured') is True;check(report['boldsign_configured'],'BoldSign configured')
    with (DEST/'fee-pages-visual.pdf').open('wb') as stream:visual.write(stream)
    (DEST/'report.json').write_text(json.dumps(report,indent=2));return report
if __name__=='__main__':
    result=verify();print(json.dumps(result,indent=2));raise SystemExit(bool(result['errors']))

"""Prepare the two revised complete packets without changing source legal prose."""
from pathlib import Path
import hashlib, importlib.util, json, shutil, subprocess, zipfile
import pymupdf as fitz
from pypdf import PdfReader, PdfWriter
from PIL import Image, ImageChops, ImageDraw

ROOT = Path(__file__).resolve().parent.parent / 'tmp/pdfs/contracts-r4-20261124'
PKG = ROOT / 'import-package'
BASE = Path('C:/Users/Moon/Desktop/GHL/email to chat')
spec = importlib.util.spec_from_file_location('prior_prep', Path(__file__).with_name('prepare_latest_contracts_20261124.py'))
prior = importlib.util.module_from_spec(spec); spec.loader.exec_module(prior)
SOURCES = {
 'supplemental': 'non-emergency__-_PAJoe_Public_Adjuster_Agreement_FL_-_11.24.26.pdf',
 'isaias': '1__-_Hurricane_Isaias_--_Emergency_---_Agreement_-_11.24.26.pdf',
}
def main():
    manifest = {'package_version':'2026-11-24-r4', 'dpi':150, 'sources':{}, 'packets':{}, 'notes':[
      'Both revised sources are complete ten-page packets; use all ten pages of each in supplied order.',
      'Original PDF bytes are archived unchanged. Background field AP text is cleared except Fee Percent, retaining all original blue fills, borders and printed prose.',
      'New Standard source Fee Percent is 20. Hurricane source Fee Percent is 10.',
      'Hurricane source has Date of Loss 10/09/2026 and TYPE of Loss Hurricane Isaias Damage. These are supplied source defaults, not independently verified event facts. Keep defaults editable per claim, never infer another date from the event name.',
      'Both sources have only Emergency and NonEmergency checkboxes. Do not overlay a Supplemental checkbox that does not exist. Start choices blank until explicitly selected.',
      'ALE and Flood hashes match published r3 sources exactly, so keep their versions, pages and mappings unchanged.',
      'Map every insured initials footer and inline statutory initials pair, all printed insured/PA/apprentice signature and date lines. Named roles remain separate BoldSign signers.',
      'Use actual sourceGeometry widget rectangles; no legacy page 2/3 reflow.',
      'No real signing requests or customer emails during implementation or QA.'
    ]}
    fidelity={}
    for key,name in SOURCES.items():
        for folder in ['originals','background-pdfs','source-text',f'packet-previews/{key}',f'original-previews/{key}']:
            (PKG/folder).mkdir(parents=True,exist_ok=True)
        src=BASE/name; original=PKG/'originals'/f'{key}.pdf';shutil.copyfile(src,original)
        reader=PdfReader(src); fields=reader.get_fields() or {}; assert len(reader.pages)==10
        writer=PdfWriter();writer.clone_document_from_reader(reader);prior.blank_reference_fields(writer)
        bg=PKG/'background-pdfs'/f'{key}.pdf'
        with bg.open('wb') as stream: writer.write(stream)
        checked=PdfReader(bg)
        assert all(str(v.get('/V','')).strip()=='' for k,v in checked.get_fields().items() if v.get('/FT')=='/Tx' and k!='Fee Percent')
        fee=str(fields['Fee Percent']['/V']).strip();assert fee==('10' if key=='isaias' else '20')
        for pdf,folder in [(bg,'packet-previews'),(src,'original-previews')]:
            subprocess.run([str(prior.POPPLER),'-r','150','-png',str(pdf),str(PKG/folder/key/'page')],check=True,capture_output=True)
        doc=fitz.open(src);text='\n'.join(f'--- PAGE {i+1} ---\n'+p.get_text() for i,p in enumerate(doc))
        (PKG/'source-text'/f'{key}.txt').write_text(text,encoding='utf-8')
        (PKG/f'{key}-signing-hints.json').write_text(json.dumps(prior.signing_hints(doc),indent=2),encoding='utf-8')
        info={'filename':name,'sha256':hashlib.sha256(src.read_bytes()).hexdigest(),'pages':10,'point_size':[612,792],'fee_percent_default':fee,'source_defaults':{k:str(v.get('/V','')).strip() for k,v in fields.items() if v.get('/FT')=='/Tx' and str(v.get('/V','')).strip()},'fields':[prior.page_fields(p) for p in reader.pages]}
        manifest['sources'][key]=info;entries=[];fidelity[key]=[]
        thumbs=[]
        for i in range(10):
            image=PKG/'packet-previews'/key/f'page-{i+1:02d}.png'; target=image.with_name(f'{i+1}.png');image.rename(target)
            entries.append({'packet_page':i+1,'source':key,'source_page':i+1,'preview':f'packet-previews/{key}/{i+1}.png','preview_sha256':hashlib.sha256(target.read_bytes()).hexdigest(),'fields':info['fields'][i]})
            before=Image.open(PKG/'original-previews'/key/f'page-{i+1:02d}.png').convert('RGB');after=Image.open(target).convert('RGB');diff=ImageChops.difference(before,after)
            mask=Image.new('L',after.size,0); draw=ImageDraw.Draw(mask)
            for f in info['fields'][i]:
                if f['type']=='/Tx' and f['name']!='Fee Percent':
                    x1,y1,x2,y2=f['rect'];draw.rectangle((int(x1*150/72)-3,int(y1*150/72)-3,int(x2*150/72)+3,int(y2*150/72)+3),fill=255)
            diff.paste((0,0,0),(0,0),mask)
            assert diff.getbbox() is None, (key,i+1,diff.getbbox())
            fidelity[key].append({'page':i+1,'changed_pixels_outside_editable_fields':0})
            thumb=after.copy();thumb.thumbnail((306,396));cell=Image.new('RGB',(320,424),'white');cell.paste(thumb,(7,21));ImageDraw.Draw(cell).text((7,4),f'{key} - page {i+1}',fill='black');thumbs.append(cell)
        sheet=Image.new('RGB',(320*5,424*2),'#dce2ea')
        for i,thumb in enumerate(thumbs):sheet.paste(thumb,((i%5)*320,(i//5)*424))
        sheet.save(ROOT/f'{key}-contact-sheet.jpg',quality=92)
        manifest['packets'][key]={'pages':10,'pages_manifest':entries}
        (PKG/f'{key}-packet-fields.json').write_text(json.dumps(info['fields'],indent=2),encoding='utf-8')
    (PKG/'manifest.json').write_text(json.dumps(manifest,indent=2),encoding='utf-8')
    (ROOT/'prepared-source-fidelity.json').write_text(json.dumps(fidelity,indent=2),encoding='utf-8')
    archive=ROOT/'pajoe-standard-hurricane-20261124-r4.zip'
    with zipfile.ZipFile(archive,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=6) as z:
        for file in sorted(PKG.rglob('*')):
            if file.is_file() and 'original-previews' not in file.parts:z.write(file,file.relative_to(PKG).as_posix())
    print(json.dumps({'zip':str(archive),'bytes':archive.stat().st_size,'sha256':hashlib.sha256(archive.read_bytes()).hexdigest(),'pages':{k:10 for k in SOURCES},'source_defaults':{k:v['source_defaults'] for k,v in manifest['sources'].items()},'source_fidelity':'all20 pages unchanged outside field text'},indent=2))
if __name__=='__main__':main()

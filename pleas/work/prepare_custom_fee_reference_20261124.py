"""Make a reference background for an editable fee; legal prose stays pixel-identical."""
from pathlib import Path
import hashlib,json,subprocess,zipfile
from pypdf import PdfReader,PdfWriter
from pypdf.generic import NameObject,TextStringObject,ContentStream,DecodedStreamObject
from PIL import Image,ImageChops,ImageDraw
import importlib.util
ROOT=Path(__file__).resolve().parent.parent/'tmp/pdfs/custom-fee-20261124'
SRC=ROOT.parent/'contracts-r4-20261124/import-package'
spec=importlib.util.spec_from_file_location('prep',Path(__file__).with_name('prepare_latest_contracts_20261124.py'));prep=importlib.util.module_from_spec(spec);spec.loader.exec_module(prep)
def main():
    ROOT.mkdir(parents=True,exist_ok=True)
    reader=PdfReader(SRC/'background-pdfs/supplemental.pdf');writer=PdfWriter();writer.clone_document_from_reader(reader)
    for ref in writer.root_object['/AcroForm']['/Fields']:
        f=ref.get_object()
        if f.get('/T')=='Fee Percent':
            f[NameObject('/V')]=TextStringObject('')
            if '/DV' in f:f[NameObject('/DV')]=TextStringObject('')
    page=writer.pages[7]
    for ref in page.get('/Annots',[]):
        f=ref.get_object()
        if prep.effective(f,'/T')!='Fee Percent':continue
        f[NameObject('/V')]=TextStringObject('');original=f['/AP']['/N'].get_object();parsed=ContentStream(original,writer);kept=[];inside=False
        for operands,op in parsed.operations:
            if op==b'BT':inside=True
            elif op==b'ET':inside=False
            elif not inside:kept.append((operands,op))
        parsed.operations=kept;clean=DecodedStreamObject()
        for k,v in original.items():
            if str(k) not in ['/Length','/Filter','/DecodeParms']:clean[k]=v
        clean.set_data(parsed.get_data());f['/AP'][NameObject('/N')]=writer._add_object(clean)
    bg=ROOT/'custom-fee-reference.pdf'
    with bg.open('wb') as stream:writer.write(stream)
    assert str(PdfReader(bg).get_fields()['Fee Percent'].get('/V',''))==''
    subprocess.run([str(prep.POPPLER),'-r','150','-f','8','-l','8','-png',str(bg),str(ROOT/'custom')],capture_output=True,check=True)
    png=ROOT/'custom-08.png'
    if not png.exists():png=next(ROOT.glob('custom-*.png'))
    after=Image.open(png).convert('RGB');before=Image.open(SRC/'packet-previews/supplemental/8.png').convert('RGB');diff=ImageChops.difference(before,after)
    mask=Image.new('L',after.size,0);d=ImageDraw.Draw(mask);d.rectangle([int(240*150/72)-3,int(593*150/72)-3,int(300*150/72)+3,int(617*150/72)+3],fill=255);diff.paste((0,0,0),(0,0),mask);assert diff.getbbox() is None
    manifest={'version':'custom-fee-2026-11-24','source_template':'standard-2026-11-24-r4','source_pdf_sha256':'5200353fe2494de16f1beec39cc2a8ac8456fc9836d6b1f44c6a2bc114bec4ae','pages':10,'fee_page':8,'fee_rect_top_left_pdf_points':[240,593,300,617],'default_fee_percent':'20','preview_png':png.name,'preview_sha256':hashlib.sha256(png.read_bytes()).hexdigest(),'changed_pixels_outside_fee_field':0,'notes':['Only Fee Percent appearance text was removed, preserving blue fill/borders/legal prose.','Use editable fee text overlay at this exact rectangle. Printed percent symbol stays in background.','Other nine pages alias current Standard r4 unchanged. Signer maps remain the same.','Keep original fixed Standard 20% and every historical template unchanged.']}
    (ROOT/'manifest.json').write_text(json.dumps(manifest,indent=2),encoding='utf-8')
    archive=ROOT/'pajoe-custom-fee-reference-20261124.zip'
    with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED) as z:
        for f in [bg,png,ROOT/'manifest.json']:z.write(f,f.name)
    print(json.dumps({'zip':str(archive),'bytes':archive.stat().st_size,'sha256':hashlib.sha256(archive.read_bytes()).hexdigest(),'pixels_outside_fee_unchanged':True},indent=2))
if __name__=='__main__':main()

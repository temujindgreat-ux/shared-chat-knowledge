"""Prepare the owner's replacement Flood and ALE PDFs for the private agreement builder.

Original bytes remain unchanged. Reference backgrounds blank only text-field appearances;
the supplied 20 percent fee remains. ALE keeps the shared five-page intake/disclosure prefix.
"""
from pathlib import Path
import hashlib
import json
import re
import shutil
import subprocess
import zipfile

import pymupdf as fitz
from pypdf import PdfReader, PdfWriter
from pypdf.generic import ContentStream, DecodedStreamObject, NameObject, TextStringObject, BooleanObject

BASE = Path('C:/Users/Moon/Desktop/GHL/email to chat')
ROOT = Path(__file__).resolve().parent.parent / 'tmp' / 'pdfs' / 'contracts-latest-20261124'
PKG = ROOT / 'import-package'
POPPLER = Path('C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1119-907-0_26.1119.907.0_x64__3k8sg7r9htsxt/dependencies/native/poppler/Library/bin/pdftoppm.EXE')
SOURCES = {'flood': 'Flood PAJoe Flood Agreement NFIP FL - 11.24.26.pdf', 'ale': 'ALE - PAJoe_ALE_Agreement_FL - 11.24.26.pdf'}


def effective(a, key, default=None):
    parent = a.get('/Parent')
    parent = parent.get_object() if parent else {}
    return a.get(key, parent.get(key, default))


def page_fields(page):
    result = []
    for ref in page.get('/Annots', []):
        a = ref.get_object()
        if a.get('/Subtype') != '/Widget':
            continue
        rect = [float(v) for v in a['/Rect']]
        result.append({'name': str(effective(a, '/T', '')), 'type': str(effective(a, '/FT', '')),
                       'rect': [round(rect[0], 3), round(792-rect[3], 3), round(rect[2], 3), round(792-rect[1], 3)],
                       'value': str(effective(a, '/V', '')), 'appearance_state': str(a.get('/AS', ''))})
    return result


def signing_hints(doc):
    result = []
    for index, page in enumerate(doc):
        for block in page.get_text('rawdict')['blocks']:
            for line in block.get('lines', []):
                chars = [c for span in line['spans'] for c in span['chars']]
                text = ''.join(c['c'] for c in chars).strip()
                if not any(k in text.lower() for k in ['initial', 'signature', 'date executed', 'print name']):
                    continue
                runs = []
                joined = ''.join(c['c'] for c in chars)
                for match in re.finditer(r'_{3,}', joined):
                    group = chars[match.start():match.end()]
                    runs.append([min(c['bbox'][0] for c in group), min(c['bbox'][1] for c in group),
                                 max(c['bbox'][2] for c in group), max(c['bbox'][3] for c in group)])
                result.append({'page': index+1, 'label': text, 'rect': list(line['bbox']), 'underscore_runs': runs})
    return result


def blank_reference_fields(writer):
    # Preserve the source appearance's blue field fill, borders, and resources. Only remove
    # text-object operators from non-fee text appearances; do not regenerate field styling.
    def clear_values(ref):
        field = ref.get_object()
        if field.get('/FT') == '/Tx' and field.get('/T') != 'Fee Percent':
            field[NameObject('/V')] = TextStringObject('')
            if '/DV' in field:
                field[NameObject('/DV')] = TextStringObject('')
        for kid in field.get('/Kids', []):
            clear_values(kid)
    form = writer.root_object['/AcroForm']
    for ref in form.get('/Fields', []):
        clear_values(ref)
    form[NameObject('/NeedAppearances')] = BooleanObject(False)
    for page in writer.pages:
        for ref in page.get('/Annots', []):
            a = ref.get_object()
            if effective(a, '/FT') != '/Tx' or effective(a, '/T') == 'Fee Percent':
                continue
            a[NameObject('/V')] = TextStringObject('')
            normal = a.get('/AP', {}).get('/N')
            if normal is None:
                continue
            original = normal.get_object()
            parsed = ContentStream(original, writer)
            kept, text_object = [], False
            for operands, operator in parsed.operations:
                if operator == b'BT':
                    text_object = True
                elif operator == b'ET':
                    text_object = False
                elif not text_object:
                    kept.append((operands, operator))
            parsed.operations = kept
            clean = DecodedStreamObject()
            for key, value in original.items():
                if str(key) not in ['/Length', '/Filter', '/DecodeParms']:
                    clean[key] = value
            clean.set_data(parsed.get_data())
            a['/AP'][NameObject('/N')] = writer._add_object(clean)


def main():
    for folder in ['originals', 'background-pdfs', 'source-previews', 'packet-previews', 'source-text']:
        (PKG / folder).mkdir(parents=True, exist_ok=True)
    manifest = {'package_version': '2026-11-24-r3', 'dpi': 150, 'sources': {}, 'packets': {}, 'notes': [
        'The two original PDFs are archived byte-for-byte.',
        'ALE is the generic intake/disclosures from new Flood source pages 1-5, followed by all five new ALE contract pages. The 10-page assembled packet preserves the existing printable intake/notes workflow.',
        'Flood is all 11 pages of its new source, including the NFIP letter on page 11.',
        'Only background reference text values were cleared; field backgrounds/appearances and all printed legal prose are retained. Fee Percent remains the supplied 20 on both sources.',
        'Do not apply the old intake reflow rectangles: the new intake pages already have correctly positioned estimate, notes, and last-four fields.',
        'Claim-type and ALE property-type checkboxes start unchecked in these sources. Add appropriate controls and map actual choices, without silently preselecting a choice.',
        'The new NFIP representative name/license are fields, so the prior Joseph-only restriction is not applicable to this new source.',
        'All previously authorized named signer roles remain, including an extra inline initials pair in the ALE statutory disclosure, in addition to footer initials.',
        'Never send any real signing requests or email during implementation/QA.'
    ]}
    source_readers = {}
    for key, filename in SOURCES.items():
        source = BASE / filename
        shutil.copyfile(source, PKG / 'originals' / f'{key}.pdf')
        reader = PdfReader(source)
        source_readers[key] = reader
        fields = reader.get_fields() or {}
        assert not reader.is_encrypted
        assert not any(f.get('/FT') == '/Sig' for f in fields.values())
        writer = PdfWriter()
        writer.clone_document_from_reader(reader)
        blank_reference_fields(writer)
        background = PKG / 'background-pdfs' / f'{key}.pdf'
        with background.open('wb') as stream:
            writer.write(stream)
        checked = PdfReader(background)
        assert all(str(v.get('/V', '')).strip() == '' for k,v in checked.get_fields().items() if v.get('/FT') == '/Tx' and k != 'Fee Percent')
        assert str(checked.get_fields()['Fee Percent']['/V']) == '20'
        for original_page, page in zip(reader.pages, checked.pages):
            for original_ref, ref in zip(original_page.get('/Annots', []), page.get('/Annots', [])):
                a, original = ref.get_object(), original_ref.get_object()
                if effective(a, '/FT') == '/Tx':
                    assert a.get('/AP', {}).get('/N') is not None or original.get('/AP', {}).get('/N') is None
        preview = PKG / 'source-previews' / key
        preview.mkdir(exist_ok=True)
        subprocess.run([str(POPPLER), '-r', '150', '-png', str(background), str(preview / 'page')], check=True, capture_output=True)
        doc = fitz.open(source)
        text = '\n'.join(f'--- PAGE {i+1} ---\n'+p.get_text() for i,p in enumerate(doc))
        (PKG / 'source-text' / f'{key}.txt').write_text(text, encoding='utf-8')
        (PKG / f'{key}-signing-hints.json').write_text(json.dumps(signing_hints(doc), indent=2), encoding='utf-8')
        manifest['sources'][key] = {'filename': filename, 'sha256': hashlib.sha256(source.read_bytes()).hexdigest(),
            'pages': len(reader.pages), 'point_size': [612,792], 'fee_percent_default': '20',
            'fields': [page_fields(p) for p in reader.pages]}
    plans = {'flood': [('flood', i) for i in range(11)], 'ale': [('flood', i) for i in range(5)] + [('ale', i) for i in range(5)]}
    for packet, plan in plans.items():
        folder = PKG / 'packet-previews' / packet
        folder.mkdir(exist_ok=True)
        entries = []
        for i, (source, index) in enumerate(plan):
            width = 2 if manifest['sources'][source]['pages'] >= 10 else 1
            filename = f'page-{str(index+1).zfill(width)}.png'
            src = PKG / 'source-previews' / source / filename
            target = folder / f'{i+1}.png'
            shutil.copyfile(src, target)
            entries.append({'packet_page': i+1, 'source': source, 'source_page': index+1,
                'preview': f'packet-previews/{packet}/{i+1}.png',
                'preview_sha256': hashlib.sha256(target.read_bytes()).hexdigest(),
                'fields': manifest['sources'][source]['fields'][index]})
        manifest['packets'][packet] = {'pages': len(plan), 'pages_manifest': entries}
        (PKG / f'{packet}-packet-fields.json').write_text(json.dumps([e['fields'] for e in entries], indent=2), encoding='utf-8')
    (PKG / 'manifest.json').write_text(json.dumps(manifest, indent=2), encoding='utf-8')
    archive = ROOT / 'pajoe-flood-ale-20261124-r3.zip'
    with zipfile.ZipFile(archive, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        for file in sorted(PKG.rglob('*')):
            if file.is_file():
                z.write(file, file.relative_to(PKG).as_posix())
    print(json.dumps({'zip':str(archive), 'bytes':archive.stat().st_size, 'sha256':hashlib.sha256(archive.read_bytes()).hexdigest(),
        'packets':{k:v['pages'] for k,v in manifest['packets'].items()}, 'source_hashes':{k:v['sha256'] for k,v in manifest['sources'].items()}}, indent=2))


if __name__ == '__main__':
    main()

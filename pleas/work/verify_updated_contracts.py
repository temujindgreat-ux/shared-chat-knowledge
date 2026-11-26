"""Read-only live release checks: private assets, source pixels, and synthetic PDF exports.

Does not create any BoldSign request or database row. Password is read locally and never logged.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import io
import json
import math
import os
from pathlib import Path
import subprocess
from urllib.parse import urljoin, urlsplit

from bs4 import BeautifulSoup
from PIL import Image, ImageChops, ImageDraw
from pypdf import PdfReader
import requests

WORK = Path(__file__).resolve().parent


def verify(origin, label, revision='v1'):
    root = origin.rstrip('/') + '/field-agreements/'
    dest = WORK.parent / 'tmp' / 'pdfs' / 'updated-contracts-qa-20261124' / label
    assets = dest / 'app-assets'
    assets.mkdir(parents=True, exist_ok=True)
    base_manifest = json.loads((WORK / 'updated-contracts-expected-20261124.json').read_text())
    manifest = json.loads((WORK / 'updated-contracts-expected-r2-20261124.json').read_text()) if revision == 'r2' else base_manifest
    source_previews = WORK.parent / 'tmp' / 'pdfs' / 'contract-source-review-20261124' / 'import-package' / 'previews'
    expected_pixels = {}
    report = {'origin': origin, 'label': label, 'revision': revision, 'errors': [], 'new_images': 0, 'exports': {}}
    errors = report['errors']
    def check(ok, message):
        if not ok:
            errors.append(message)
    def headers(res, what):
        check('no-store' in res.headers.get('Cache-Control', ''), what + ' cache headers')
        check('noindex' in res.headers.get('X-Robots-Tag', ''), what + ' noindex header')
    record = Path(os.environ['LOCALAPPDATA']) / 'PAJOE' / 'Field Agreements access.txt'
    password = next(l[len('Password: '):] for l in record.read_text().splitlines() if l.startswith('Password: '))
    with requests.Session() as anon, requests.Session() as auth:
        gate = anon.get(root, timeout=25)
        headers(gate, 'gate')
        check(bool(BeautifulSoup(gate.text, 'html.parser').select('input[type=password]')), 'password gate missing')
        login = auth.post(root, data={'password': password}, headers={'Origin': origin}, allow_redirects=False, timeout=25)
        check(login.status_code == 303, 'unlock failed: ' + str(login.status_code))
        if login.status_code != 303:
            return report
        page = auth.get(root, timeout=25)
        headers(page, 'builder')
        soup = BeautifulSoup(page.text, 'html.parser')
        agreements = [n.get('data-agreement') for n in soup.select('[data-agreement]')]
        report['agreements'] = agreements
        check(set(agreements) == {'supplemental', 'isaias', 'ale', 'flood'}, 'four choices not present')
        check('TEST DRAFT' not in soup.get_text(), 'draft watermark in HTML')
        load_order = []
        for script in soup.select('script[src]'):
            src = script['src']
            url = urljoin(root, src)
            check(urlsplit(url).netloc == urlsplit(root).netloc, 'external builder script')
            res = auth.get(url, timeout=25)
            if urlsplit(url).path.startswith('/field-agreements/'):
                headers(res, src)
                load_order.append(Path(urlsplit(url).path).name)
            check(res.status_code == 200, 'script unavailable: ' + src)
            (assets / Path(urlsplit(url).path).name).write_bytes(res.content)
        (assets / 'load-order.json').write_text(json.dumps(load_order))
        for private in ['templates-2026-11-24.js', 'pages/v2026-11-24/flood/10.png']:
            denied = anon.get(root + private, timeout=25, allow_redirects=False)
            headers(denied, 'anonymous ' + private)
            check(denied.status_code == 403, 'private asset accessible anonymously: ' + private)
        if revision == 'r2':
            denied = anon.get(root + 'pages/v2026-11-24-r2/flood/10.png', timeout=25, allow_redirects=False)
            headers(denied, 'anonymous revised Flood page')
            check(denied.status_code == 403, 'revised Flood page accessible anonymously')
        config = auth.post(root + 'api/signing/config', json={}, headers={'Origin': origin}, timeout=25)
        check(config.status_code == 200 and config.json().get('configured') is True, 'BoldSign not configured')
        report['signing_configured'] = config.status_code == 200 and config.json().get('configured') is True
        def image_check(item):
            name, expected = item
            res = auth.get(root + name, timeout=30)
            problems = []
            if res.status_code != 200 or hashlib.sha256(res.content).hexdigest() != expected['sha256']:
                problems.append('image hash mismatch: ' + name)
            else:
                with Image.open(io.BytesIO(res.content)) as img:
                    pixels_sha = hashlib.sha256(img.tobytes()).hexdigest()
                    expected_pixels[name] = pixels_sha
                    if revision == 'v1':
                        if pixels_sha != expected['package_pixels_sha256']:
                            problems.append('source pixels changed: ' + name)
                    elif 'alias_of' in expected:
                        if pixels_sha != base_manifest['files'][expected['alias_of']]['package_pixels_sha256']:
                            problems.append('unchanged source pixels changed: ' + name)
                    else:
                        doc = name.split('/')[-2]
                        num = int(Path(name).stem)
                        width = 2 if base_manifest['documents'][doc]['pages'] >= 10 else 1
                        with Image.open(source_previews / doc / f'page-{str(num).zfill(width)}.png') as source:
                            original, revised = source.convert('RGB'), img.convert('RGB')
                            for edit in manifest['edits'][f'page-{num}']['edits']:
                                rect = edit['rect']
                                bounds = (math.floor(rect[0]*150/72), math.floor(rect[1]*150/72), math.ceil(rect[2]*150/72), math.ceil(rect[3]*150/72))
                                ImageDraw.Draw(original).rectangle(bounds, fill=(0,0,0))
                                ImageDraw.Draw(revised).rectangle(bounds, fill=(0,0,0))
                            if ImageChops.difference(original, revised).getbbox() is not None:
                                problems.append('source pixels changed outside caption edits: ' + name)
            if 'no-store' not in res.headers.get('Cache-Control', '') or 'noindex' not in res.headers.get('X-Robots-Tag', ''):
                problems.append('image privacy headers: ' + name)
            return problems
        with ThreadPoolExecutor(max_workers=4) as pool:
            for problems in pool.map(image_check, manifest['files'].items()):
                errors.extend(problems)
                if not problems:
                    report['new_images'] += 1
        gen = subprocess.run(['node', str(WORK / 'updated_contract_qa_packets.cjs'), str(assets)], check=True, capture_output=True, text=True)
        fixtures = json.loads(gen.stdout)
        report['roles'] = fixtures['roles']
        (dest / 'synthetic-export-requests.json').write_text(gen.stdout)
        for fixture in fixtures['packets']:
            agreement = fixture['agreement']
            pdfres = auth.post(root + 'api/export/pdf', json=fixture['body'], headers={'Origin': origin}, timeout=60)
            headers(pdfres, agreement + ' PDF')
            check(pdfres.status_code == 200, agreement + ' PDF failed: ' + str(pdfres.status_code))
            if pdfres.status_code != 200:
                continue
            (dest / (agreement + '.pdf')).write_bytes(pdfres.content)
            pdf = PdfReader(io.BytesIO(pdfres.content))
            report['exports'][agreement] = {'pages': len(pdf.pages), 'bytes': len(pdfres.content)}
            check(len(pdf.pages) == fixture['pages'], agreement + ' wrong page count')
            text = ' '.join(' '.join(p.extract_text().split()) for p in pdf.pages)
            for expected in ['Jordan Example', 'Taylor Example', 'Joseph Whitefall', 'Riley Example', '$125,000', 'two coats of paint', 'QA public note for agreement.']:
                check(expected in text, agreement + ' missing ' + expected)
            check('PRIVATE_QA_OMIT' not in text, agreement + ' internal notes leaked')
            check('TEST DRAFT' not in text, agreement + ' watermark exported')
            page6 = ' '.join(pdf.pages[5].extract_text().split())
            check(fixture['lossAddress'] in page6, agreement + ' page6 missing per-claim loss address')
            check('12 Sample Lane, Parkland, FL 33076' in page6, agreement + ' page6 missing mailing address')
            if agreement != 'isaias':
                doc = 'standard' if agreement == 'supplemental' else agreement
                for i, pdfpage in enumerate(pdf.pages):
                    key = fixture['directory'] + f'/{i+1}.png'
                    expected = expected_pixels[key]
                    check(len(pdfpage.images) == 1 and hashlib.sha256(pdfpage.images[0].image.tobytes()).hexdigest() == expected, agreement + f' page {i+1} source background')
            if agreement == 'flood':
                last = ' '.join(pdf.pages[9].extract_text().split())
                for expected in ['01/02/1970', '03/04/1972', 'Miami, FL', 'Tampa, FL', 'QA-POLICY-123', 'QA-CLAIM-456', '10/05/2026', 'Example Flood Insurance']:
                    check(expected in last, 'Flood10 missing ' + expected)
        blocked = anon.post(root + 'api/export/pdf', json={}, headers={'Origin': origin}, timeout=25)
        check(blocked.status_code == 403, 'anonymous PDF API not blocked')
    (dest / 'report.json').write_text(json.dumps(report, indent=2))
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--origin', required=True)
    parser.add_argument('--label', required=True, choices=['preview', 'production'])
    parser.add_argument('--revision', default='v1', choices=['v1', 'r2'])
    args = parser.parse_args()
    report = verify(args.origin.rstrip('/'), args.label, args.revision)
    print(json.dumps(report, indent=2))
    raise SystemExit(bool(report['errors']))

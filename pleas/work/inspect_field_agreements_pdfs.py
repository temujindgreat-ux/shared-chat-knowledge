"""Inspect synthetic PDFs downloaded from the live builder and render review pages."""
from pathlib import Path
import json
import subprocess

from pypdf import PdfReader

ROOT = Path(__file__).resolve().parent / 'field-agreements-pdf-qa-20261118'
EXPECTED = {
    'standard': ['PUBLIC_STANDARD_NOTES', 'PIPE_BREAK_DESCRIPTION', '$125,000', '$0', '$35,000.50', '$2,500'],
    'hurricane': ['PUBLIC_HURRICANE_NOTES', 'HURRICANE_DESCRIPTION', '$250,000.50', '2%'],
    'ale': ['PUBLIC_ALE_NOTES', 'ALE_DESCRIPTION', '$125,000', '$2,500'],
}
report = []
for name, expected in EXPECTED.items():
    path = ROOT / (name + '.pdf')
    reader = PdfReader(path)
    text = '\n'.join(page.extract_text() for page in reader.pages)
    errors = []
    if len(reader.pages) != 9:
        errors.append('Wrong page count')
    for value in expected + ['Jordan Example', 'Taylor Example', '(321) 555-0123 ext. 12', '11/10/2026']:
        if value not in text:
            errors.append('Missing expected value: ' + value)
    if 'PRIVATE_' in text or 'TEST DRAFT' in text or b'PRIVATE_' in path.read_bytes():
        errors.append('Internal notes or a test watermark appeared in the PDF')
    if expected[0] not in reader.pages[2].extract_text():
        errors.append('Printable notes were not placed on page 3')
    for page in (1, 3):
        subprocess.run(['pdftoppm', '-f', str(page), '-l', str(page), '-r', '90', '-singlefile', '-png', str(path), str(ROOT / (name + '-page-' + str(page)))], check=True, capture_output=True)
    report.append({'agreement': name, 'pages': len(reader.pages), 'bytes': path.stat().st_size, 'errors': errors})
print(json.dumps(report, indent=2))
raise SystemExit(1 if any(row['errors'] for row in report) else 0)

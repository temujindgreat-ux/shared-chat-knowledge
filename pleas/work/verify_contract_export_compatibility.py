"""Confirm pre-revision reviewed exports remain byte-identical. No signing calls."""
import hashlib
import json
import os
from pathlib import Path
import requests

ROOT = 'https://pajoe.com/field-agreements/'
BASE = Path(__file__).resolve().parent.parent / 'tmp' / 'pdfs' / 'updated-contracts-qa-20261124' / 'production'
fixtures = json.loads((BASE / 'synthetic-export-requests-v1.json').read_text())
expected = json.loads((BASE / 'version-v1-baseline.json').read_text())
record = Path(os.environ['LOCALAPPDATA']) / 'PAJOE' / 'Field Agreements access.txt'
password = next(l[len('Password: '):] for l in record.read_text().splitlines() if l.startswith('Password: '))
checks = {}
with requests.Session() as session:
    login = session.post(ROOT, data={'password': password}, headers={'Origin':'https://pajoe.com'}, allow_redirects=False, timeout=25)
    assert login.status_code == 303
    for fixture in fixtures['packets']:
        res = session.post(ROOT + 'api/export/pdf', json=fixture['body'], headers={'Origin':'https://pajoe.com'}, timeout=60)
        agreement = fixture['agreement']
        checks[agreement] = {'http':res.status_code, 'byte_identical':res.status_code == 200 and hashlib.sha256(res.content).hexdigest() == expected[agreement]}
(BASE / 'legacy-export-compatibility.json').write_text(json.dumps(checks, indent=2))
print(json.dumps(checks, indent=2))
raise SystemExit(not all(v['byte_identical'] for v in checks.values()))

"""Prepare exact inspected assets for loopback and live-release verification."""
import hashlib
import json
from pathlib import Path
import zipfile

WORK = Path(__file__).resolve().parent
reviewed = json.loads((WORK / 'field-agreements-reviewed-assets.json').read_text(encoding='utf-8'))
with zipfile.ZipFile(WORK / 'pajoe-field-agreements-import.zip') as archive:
    original = json.loads(archive.read('manifest.json'))['files']
expected_names = {'index.html', 'style.css', 'fields.js', 'agreement-fields.js', 'model.js', 'app.js'}
assert set(reviewed['files']) == expected_names
manifest = {'commit': reviewed['commit'], 'files': {k: v for k, v in original.items() if k.endswith('.png')}}
destination = WORK / 'field-agreements-review'
destination.mkdir(exist_ok=True)
for name, source in reviewed['files'].items():
    content = source.encode('utf-8')
    manifest['files'][name] = {'sha256': hashlib.sha256(content).hexdigest(), 'bytes': len(content)}
    (destination / name).write_bytes(content)
(WORK / 'field-agreements-reviewed-manifest.json').write_text(json.dumps(manifest, indent=2), encoding='utf-8')
print(json.dumps({'commit': reviewed['commit'], 'text_assets': len(reviewed['files']), 'original_images': len(original) - 5}))

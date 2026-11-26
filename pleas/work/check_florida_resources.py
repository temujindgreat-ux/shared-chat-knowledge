import concurrent.futures
import json
from pathlib import Path
import requests
from bs4 import BeautifulSoup

root = Path(__file__).resolve().parent.parent
resources = json.loads((root / 'work/florida-county-emergency-resources-reference.json').read_text(encoding='utf-8'))

def check(item):
    code, resource = item
    try:
        r = requests.get(resource['url'], timeout=15)
        soup = BeautifulSoup(r.text, 'html.parser')
        return {'fips':code, **resource, 'status':r.status_code, 'final_url':r.url,
                'title':soup.title.get_text(' ', strip=True) if soup.title else ''}
    except Exception as e:
        return {'fips':code, **resource, 'error':str(e)}

with concurrent.futures.ThreadPoolExecutor(max_workers=6) as executor:
    result = list(executor.map(check, resources.items()))
(root / 'work/florida-county-resource-http-audit.json').write_text(json.dumps(result, indent=2), encoding='utf-8')
print(json.dumps({'checked':len(result), 'notHTTP200':[r for r in result if r.get('status') != 200]}, indent=2))

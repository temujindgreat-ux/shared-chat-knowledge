"""Read-only publication audit of the statewide service-area expansion."""
import argparse
import concurrent.futures
import json
from pathlib import Path
import xml.etree.ElementTree as ET

import requests
from bs4 import BeautifulSoup

ROOT = Path(__file__).resolve().parent.parent
BASE = 'https://pajoe.com'


def check_page(url):
    try:
        response = requests.get(url, timeout=50)
        soup = BeautifulSoup(response.text, 'html.parser')
        canonical = [e.get('href') for e in soup.select('link[rel="canonical"]')]
        og = [e.get('content') for e in soup.select('meta[property="og:url"]')]
        h1 = [e.get_text(' ', strip=True) for e in soup.find_all('h1')]
        desc = [e.get('content') for e in soup.select('meta[name="description"]')]
        robots = ' '.join(e.get('content', '') for e in soup.select('meta[name="robots"]'))
        title = soup.title.get_text(strip=True) if soup.title else ''
        issues = []
        if response.status_code != 200: issues.append(f'HTTP {response.status_code}')
        if canonical != [url]: issues.append('Canonical mismatch')
        if og != [url]: issues.append('og:url mismatch')
        if len(h1) != 1: issues.append('H1 count is not one')
        if len(desc) != 1 or not desc[0]: issues.append('Missing/duplicate description')
        if 'noindex' in robots.lower(): issues.append('Noindex')
        if 'public adjuster' not in title.lower(): issues.append('Title does not identify public adjuster service')
        links = sorted({e.get('href') for e in soup.select('main a[href]') if e.get('href', '').startswith('/service-areas/')})
        return {'url': url, 'status': response.status_code, 'canonical': canonical, 'og': og,
                'h1': h1, 'title': title, 'description': desc, 'issues': issues, 'area_links': links}
    except Exception as error:
        return {'url': url, 'issues': [str(error)]}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--workers', type=int, default=6)
    args = parser.parse_args()
    baseline = json.loads((ROOT / 'work/statewide-sitemap-before.json').read_text(encoding='utf-8'))
    response = requests.get(BASE + '/sitemap.xml', timeout=45)
    response.raise_for_status()
    all_urls = [node.text for node in ET.fromstring(response.content).findall('{http://www.sitemaps.org/schemas/sitemap/0.9}url/{http://www.sitemaps.org/schemas/sitemap/0.9}loc')]
    new = sorted(set(all_urls) - set(baseline))
    missing_old = sorted(set(baseline) - set(all_urls))
    unexpected_blog = [url for url in new if '/blog/' in url]
    targets = sorted(set(new + [BASE + '/service-areas']))
    results = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as pool:
        for n, result in enumerate(pool.map(check_page, targets), 1):
            results.append(result)
            if n % 100 == 0 or n == len(targets):
                print(json.dumps({'checked': n, 'total': len(targets), 'errors': sum(bool(r['issues']) for r in results)}), flush=True)
    parents = [r for r in results if len(r['url'].removeprefix(BASE).strip('/').split('/')) == 2]
    incoming = set(link for r in parents for link in r.get('area_links', []))
    leaves = [r for r in results if len(r['url'].removeprefix(BASE).strip('/').split('/')) == 3]
    orphan = [r['url'] for r in leaves if r['url'].removeprefix(BASE) not in incoming]
    # Existing four county pages may also be parents of newly added city pages.
    old_county_urls = [BASE + '/service-areas/' + slug for slug in ['escambia-county','santa-rosa-county','okaloosa-county','walton-county']]
    for url in old_county_urls:
        row = check_page(url)
        incoming.update(row.get('area_links', []))
        results.append(row)
    orphan = [r['url'] for r in leaves if r['url'].removeprefix(BASE) not in incoming]
    titles, descriptions = {}, {}
    for r in results:
        if r.get('title'): titles.setdefault(r['title'], []).append(r['url'])
        if r.get('description'): descriptions.setdefault(r['description'][0], []).append(r['url'])
    report = {'sitemap_total': len(all_urls), 'new_urls': len(new), 'duplicate_sitemap_urls': len(all_urls) - len(set(all_urls)),
              'missing_old_urls': missing_old, 'unexpected_blog_variants': unexpected_blog,
              'checked': len(results), 'page_errors': [r for r in results if r['issues']], 'orphan_new_places': orphan,
              'duplicate_titles': {k: v for k, v in titles.items() if len(v) > 1},
              'duplicate_descriptions': {k: v for k, v in descriptions.items() if len(v) > 1}, 'pages': results}
    (ROOT / 'outputs/pajoe-statewide-publication-audit.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps({key: value for key, value in report.items() if key != 'pages'}, indent=2))


if __name__ == '__main__':
    main()

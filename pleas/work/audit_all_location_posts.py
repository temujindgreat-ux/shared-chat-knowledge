"""Read-only checks of the published statewide article editions and sitemap index."""
import argparse
import concurrent.futures
from collections import Counter, defaultdict
import json
from pathlib import Path
import xml.etree.ElementTree as ET
from urllib.parse import urlsplit

import requests
from bs4 import BeautifulSoup

ROOT = Path(__file__).resolve().parent.parent
BASE = "https://pajoe.com"
NS = "{http://www.sitemaps.org/schemas/sitemap/0.9}"


def get(url):
    for attempt in range(2):
        try:
            response = requests.get(url, timeout=50)
            if response.status_code >= 500 and attempt == 0:
                continue
            return response
        except requests.RequestException:
            if attempt:
                raise


def page_check(task):
    url, kind, expected_slugs, area, expected_phone = task
    try:
        r = get(url)
        soup = BeautifulSoup(r.text, "html.parser")
        canonical = [e.get("href") for e in soup.select('link[rel="canonical"]')]
        og = [e.get("content") for e in soup.select('meta[property="og:url"]')]
        h1 = [e.get_text(" ", strip=True) for e in soup.select("h1")]
        description = [e.get("content") for e in soup.select('meta[name="description"]')]
        robots = " ".join(e.get("content", "") for e in soup.select('meta[name="robots"]'))
        issues = []
        if r.status_code != 200: issues.append(f"HTTP {r.status_code}")
        if r.url != url: issues.append(f"Redirected to {r.url}")
        if canonical != [url]: issues.append("Canonical mismatch/count")
        if og != [url]: issues.append("og:url mismatch/count")
        if len(h1) != 1: issues.append("H1 count")
        if len(description) != 1 or not description[0]: issues.append("Missing/duplicate description")
        if description and len(description[0]) > 160: issues.append("Description exceeds 160 characters")
        if "noindex" in robots.lower(): issues.append("Noindex")
        if len(soup.select('meta[name="google-site-verification"]')) != 1: issues.append("Google verification count")
        phones = [e.get("href") for e in soup.select('header a[href^="tel:"]')]
        if expected_phone and phones != [expected_phone]: issues.append("Wrong location header phone")
        linked = set()
        main = soup.find("main") or soup
        for link in main.select("a[href]"):
            parsed = urlsplit(link.get("href", ""))
            if parsed.netloc not in ["", "pajoe.com"]: continue
            parts = parsed.path.strip("/").split("/")
            if len(parts) == 3 and parts[0] == "blog" and parts[2] == area:
                linked.add(parts[1])
        if kind == "listing" and linked != expected_slugs:
            issues.append(f"Local article links: {len(linked)}/{len(expected_slugs)}")
        return {"url":url, "kind":kind, "status":r.status_code, "title":soup.title.get_text(strip=True) if soup.title else "",
                "h1":h1, "description":description, "article_links":len(linked), "issues":issues}
    except Exception as error:
        return {"url":url,"kind":kind,"issues":[str(error)]}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--workers", type=int, default=5)
    parser.add_argument("--listing-prefix", default="/blog/locations/")
    parser.add_argument("--expected-areas", default="work/local-posts-expected-areas.json")
    args = parser.parse_args()
    posts = json.loads((ROOT / "work/local-posts-master-manifest.json").read_text(encoding="utf-8"))
    slugs = {p["slug"] for p in posts}
    baseline = set(json.loads((ROOT / "work/local-posts-sitemap-before.json").read_text(encoding="utf-8")))
    errors, sitemap_info, all_urls = [], [], []

    response = get(BASE + "/sitemap.xml")
    response.raise_for_status()
    index = ET.fromstring(response.content)
    if index.tag != NS + "sitemapindex":
        raise RuntimeError("The root sitemap is not a sitemap index")
    children = [e.text for e in index.findall(NS+"sitemap/"+NS+"loc")]
    for child in children:
        if urlsplit(child).netloc != "pajoe.com":
            errors.append("Offsite child sitemap: " + child)
            continue
        r = get(child); r.raise_for_status()
        xml = ET.fromstring(r.content)
        urls = [e.text for e in xml.findall(NS+"url/"+NS+"loc")]
        if xml.tag != NS+"urlset": errors.append("Child is not a urlset: " + child)
        if len(urls) > 40000: errors.append("More than 40,000 URLs: " + child)
        if len(r.content) > 50_000_000: errors.append("More than 50 MB: " + child)
        sitemap_info.append({"url":child,"urls":len(urls),"bytes":len(r.content)})
        all_urls.extend(urls)
    urlset = set(all_urls)
    if len(urlset) != len(all_urls): errors.append("Duplicate sitemap URLs")
    missing_old = sorted(baseline - urlset)
    if missing_old: errors.append(f"Missing old sitemap URLs: {len(missing_old)}")
    versions = defaultdict(set)
    listings = {}
    masters = set()
    for url in all_urls:
        parsed = urlsplit(url)
        if parsed.netloc != "pajoe.com" or parsed.scheme != "https" or parsed.query or parsed.fragment:
            errors.append("Noncanonical sitemap URL: "+url)
        parts = parsed.path.strip("/").split("/")
        if len(parts) == 2 and parts[0] == "blog" and parts[1] in slugs:
            masters.add(parts[1])
        elif len(parts) == 3 and parts[0] == "blog" and parts[1] in slugs:
            versions[parts[2]].add(parts[1])
        if parsed.path.startswith(args.listing_prefix):
            area = parsed.path.removeprefix(args.listing_prefix)
            if area and "/" not in area:
                listings[area] = url
    if masters != slugs: errors.append("Original post set is incomplete")
    if len(versions) != 1047: errors.append(f"Location edition identities: {len(versions)} (expected 1047)")
    if set(listings) != set(versions): errors.append("Listing and edition area sets differ")
    incomplete = {area:sorted(slugs - found) for area,found in versions.items() if found != slugs}
    if incomplete: errors.append(f"Incomplete article sets: {len(incomplete)} areas")
    expected_path = ROOT / args.expected_areas
    expected = json.loads(expected_path.read_text(encoding="utf-8")) if expected_path.exists() else None
    if expected is not None:
        expected_ids = set(expected) if isinstance(expected,list) else set(expected.keys())
        if expected_ids != set(versions):
            errors.append(f"Area registry mismatch; missing {len(expected_ids-set(versions))}, extra {len(set(versions)-expected_ids)}")
    old_areas = {urlsplit(u).path.strip("/").split("/")[2] for u in baseline
                 if len(urlsplit(u).path.strip("/").split("/")) == 3
                 and urlsplit(u).path.strip("/").split("/")[0] == "blog"}
    if not old_areas.issubset(versions): errors.append("Legacy blog IDs missing")
    geo = json.loads((ROOT / "work/florida-geo-implemented.json").read_text(encoding="utf-8"))
    county_ids = [c["slug"] for c in geo["counties"]]
    if not set(county_ids).issubset(versions): errors.append("County blog IDs missing")
    print(json.dumps({"sitemap_urls":len(all_urls),"child_sitemaps":sitemap_info,"locations":len(versions),
                      "local_listings":len(listings),"editions":sum(map(len,versions.values())),"preflight_errors":errors}),flush=True)
    def expected_phone(area):
        if not isinstance(expected,dict): return None
        return "tel:+18508426424" if expected[area]["panhandle_phone"] else "tel:+19547382681"
    tasks = [(url,"listing",slugs,area,expected_phone(area)) for area,url in sorted(listings.items())]
    for n,post in enumerate(posts):
        area = county_ids[n % len(county_ids)]
        tasks.append((f"{BASE}/blog/{post['slug']}/{area}","edition",set(),area,expected_phone(area)))
    results = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as pool:
        for n,row in enumerate(pool.map(page_check,tasks),1):
            results.append(row)
            if n % 100 == 0 or n == len(tasks):
                print(json.dumps({"checked":n,"total":len(tasks),"page_errors":sum(bool(r["issues"]) for r in results)}),flush=True)
    titles = defaultdict(list)
    for row in results:
        if row.get("title"): titles[row["title"]].append(row["url"])
    duplicates = {title:urls for title,urls in titles.items() if len(urls)>1}
    if duplicates: errors.append(f"Duplicate checked titles: {len(duplicates)}")
    descriptions = defaultdict(list)
    for row in results:
        if row.get("description"): descriptions[row["description"][0]].append(row["url"])
    duplicate_descriptions = {d:urls for d,urls in descriptions.items() if len(urls)>1}
    if duplicate_descriptions: errors.append(f"Duplicate checked descriptions: {len(duplicate_descriptions)}")
    report = {"sitemap_total":len(all_urls),"unique_sitemap_urls":len(urlset),"new_urls":len(urlset-baseline),
              "sitemaps":sitemap_info,"location_identities":len(versions),"local_listings":len(listings),
              "local_post_editions":sum(map(len,versions.values())),"master_posts":len(masters),
              "missing_old_urls":missing_old,"incomplete_areas":incomplete,"errors":errors,
              "checked":len(results),"page_errors":[r for r in results if r["issues"]],"duplicate_titles":duplicates,"duplicate_descriptions":duplicate_descriptions,"pages":results}
    (ROOT/"outputs/pajoe-all-location-posts-audit.json").write_text(json.dumps(report,ensure_ascii=False,indent=2),encoding="utf-8")
    print(json.dumps({k:v for k,v in report.items() if k not in ["pages"]},ensure_ascii=False,indent=2))


if __name__ == "__main__":
    main()


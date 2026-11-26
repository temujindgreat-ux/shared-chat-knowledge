"""Read-only production checks for the PAJOE Google connection release."""
import concurrent.futures
from datetime import datetime, timezone
import json
from pathlib import Path
import re
import xml.etree.ElementTree as ET
from urllib.parse import urljoin

from bs4 import BeautifulSoup
from audit_seo_pass import BASE, NS, check_page, fetch, nodes, types

ROOT = Path(__file__).resolve().parent.parent
SERVICES = ["roof-damage", "water-damage", "fire-damage", "mold-damage", "boat-claims"]


def service_check(slug):
    path = "/" + slug
    response = fetch(BASE + path)
    soup = BeautifulSoup(response.text, "html.parser")
    issues = []
    graph = []
    for script in soup.select('script[type="application/ld+json"]'):
        graph.extend(nodes(json.loads(script.string or script.get_text())))
    services = [entity for entity in graph if "Service" in types(entity)]
    breadcrumbs = [entity for entity in graph if "BreadcrumbList" in types(entity)]
    if len(services) != 1:
        issues.append("Expected one Service entity")
    if not breadcrumbs:
        issues.append("Missing breadcrumb schema")
    if not soup.select('nav[aria-label*="readcrumb"]'):
        issues.append("Missing visible breadcrumbs")
    visible_images = {urljoin(BASE, image.get("src", "")) for image in soup.select("img")}
    og = [tag.get("content") for tag in soup.select('meta[property="og:image"]')]
    twitter = [tag.get("content") for tag in soup.select('meta[name="twitter:image"]')]
    if len(og) != 1 or og[0] not in visible_images:
        issues.append("Social preview is not the actual displayed service image")
    if len(twitter) != 1 or twitter != og:
        issues.append("Twitter preview differs from service preview")
    for entity in services:
        if entity.get("url") != BASE + path:
            issues.append("Service canonical URL differs")
        if entity.get("aggregateRating") or entity.get("review") or entity.get("offers"):
            issues.append("Unsupported service rating/review/offer schema")
    description = soup.select_one('meta[name="description"]')
    description = description.get("content", "") if description else ""
    if not description or len(description) > 170:
        issues.append("Missing or excessively long description")
    return {"path": path, "description": description, "og_image": og,
            "schema_types": sorted({t for entity in graph for t in types(entity)}),
            "issues": issues}


def main():
    previous = json.loads((ROOT / "outputs/pajoe-technical-seo-audit.json").read_text(encoding="utf-8"))
    tasks = [(row["path"], row["kind"]) for row in previous["pages"]]
    tasks.extend(("/" + slug, "service") for slug in SERVICES)
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        pages = list(pool.map(check_page, tasks))
        services = list(pool.map(service_check, SERVICES))
    sitemap_index = fetch(BASE + "/sitemap.xml")
    sitemap_index.raise_for_status()
    child_urls = [item.text for item in ET.fromstring(sitemap_index.content).findall(NS + "sitemap/" + NS + "loc")]
    sitemap_rows, urls = [], []
    for child in child_urls:
        response = fetch(child)
        response.raise_for_status()
        locs = [item.text for item in ET.fromstring(response.content).findall(NS + "url/" + NS + "loc")]
        urls.extend(locs)
        sitemap_rows.append({"url": child, "count": len(locs), "bytes": len(response.content)})
    issues = []
    if len(urls) != 160366 or len(set(urls)) != 160366:
        issues.append("Public sitemap count changed or duplicates exist")
    if len(child_urls) != 5:
        issues.append("Sitemap child count changed")
    if any(row["count"] > 40000 or row["bytes"] > 50 * 1024 * 1024 for row in sitemap_rows):
        issues.append("Sitemap child limit exceeded")
    home = fetch(BASE + "/")
    home_soup = BeautifulSoup(home.text, "html.parser")
    bundles = {script.get("src") for script in home_soup.select("script[src]") if script.get("src", "").startswith("/assets/")}
    bundles.update(link.get("href") for link in home_soup.select('link[rel="modulepreload"]') if link.get("href", "").endswith(".js"))
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        bundle_text = "\n".join(pool.map(lambda path: fetch(urljoin(BASE, path)).text, bundles))
    if "G-J59NTWXYVF" not in bundle_text:
        issues.append("Correct GA4 measurement ID missing from deployed client bundle")
    if home_soup.select('script[src*="googletagmanager.com"]'):
        issues.append("GA script loads in initial SSR before an analytics choice")
    privacy = BeautifulSoup(fetch(BASE + "/privacy-policy").text, "html.parser").get_text(" ", strip=True)
    if "Google Analytics" not in privacy or "Analytics settings" not in privacy:
        issues.append("Analytics disclosure/settings missing from privacy page")
    result = {"checked_at": datetime.now(timezone.utc).isoformat(),
              "site": BASE, "measurement_id": "G-J59NTWXYVF",
              "public_sitemap_urls": len(urls), "unique_sitemap_urls": len(set(urls)),
              "sitemaps": sitemap_rows, "checked_pages": len(pages),
              "release_issues": issues, "page_errors": [row for row in pages if row["issues"]],
              "service_errors": [row for row in services if row["issues"]],
              "service_pages": services, "pages": pages}
    (ROOT / "outputs/pajoe-google-connection-audit.json").write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps({key: value for key, value in result.items() if key not in {"pages", "service_pages"}}, indent=2))


if __name__ == "__main__":
    main()

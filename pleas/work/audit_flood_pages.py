"""Audit a saved PAJOE event cohort and its public HTML without changing the site."""
import argparse
import collections
import concurrent.futures
import hashlib
import json
import re
from pathlib import Path
from urllib.parse import urlsplit

import requests
from bs4 import BeautifulSoup

HUBS = [
    "/port-st-lucie-flooding-november-2026",
    "/palm-bay-flooding-november-2026",
]


def inspect_page(base, path):
    response = requests.get(base.rstrip("/") + path, timeout=45)
    soup = BeautifulSoup(response.text, "html.parser")
    canonical = [a.get("href") for a in soup.select('link[rel="canonical"]')]
    og_url = [a.get("content") for a in soup.select('meta[property="og:url"]')]
    description = [a.get("content") for a in soup.select('meta[name="description"]')]
    robots = " ".join(a.get("content", "") for a in soup.select('meta[name="robots"]'))
    article = soup.select_one("article") or soup.select_one("main") or soup
    return {
        "path": path,
        "status": response.status_code,
        "url": response.url,
        "title": soup.title.get_text(strip=True) if soup.title else "",
        "h1": [a.get_text(" ", strip=True) for a in soup.find_all("h1")],
        "canonical": canonical,
        "og_url": og_url,
        "description": description,
        "robots": robots,
        "article_words": len(article.get_text(" ", strip=True).split()),
        "links": sorted(set(a.get("href", "") for a in article.find_all("a"))),
        "issues": [
            issue for condition, issue in [
                (response.status_code != 200, "HTTP status is not 200"),
                (len(soup.find_all("h1")) != 1, "H1 count is not one"),
                (canonical != ["https://pajoe.com" + path], "Canonical mismatch"),
                (og_url != ["https://pajoe.com" + path], "og:url mismatch"),
                (len(description) != 1 or not description[0], "Missing/duplicate description"),
                ("noindex" in robots.lower(), "Page is noindex"),
            ] if condition
        ],
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("cohort", type=Path)
    parser.add_argument("--base", default="https://pajoe.com")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    rows = json.loads(args.cohort.read_text(encoding="utf-8-sig"))
    if isinstance(rows, dict):
        rows = rows["rows"]
    errors = []
    for field in ("slug", "title", "body"):
        values = [str(r.get(field, "")).strip() for r in rows]
        if len(set(values)) != len(values) or not all(values):
            errors.append(f"Missing or duplicate {field}")
    if len(rows) != 50:
        errors.append(f"Expected 50 posts, found {len(rows)}")
    counts = collections.Counter()
    content = []
    for row in rows:
        tags = row.get("area_tags") or []
        counts.update(tags)
        body = row.get("body", "")
        urls = re.findall(r"https://[^\s)\]>]+", body)
        words = len(body.split())
        findings = []
        if words < 500:
            findings.append("Article under 500 words")
        if not urls:
            findings.append("No external source links")
        if not (({"port-st-lucie", "st-lucie-county"} <= set(tags)) or
                ({"palm-bay", "brevard-county"} <= set(tags))):
            findings.append("Missing city/county tags")
        if re.search(r"\b850\D?842\D?6424\b", body):
            findings.append("Panhandle telephone in East Coast post")
        if not row.get("event_key"):
            findings.append("Missing persisted event scope")
        content.append({
            "slug": row["slug"], "title": row["title"], "words": words,
            "tags": tags, "sources": sorted(set(urls)), "issues": findings,
            "body_sha256": hashlib.sha256(body.encode()).hexdigest(),
        })
    paths = HUBS + ["/blog/" + row["slug"] for row in rows]
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        pages = list(pool.map(lambda path: inspect_page(args.base, path), paths))
    sitemap_response = requests.get(args.base.rstrip("/") + "/sitemap.xml", timeout=45)
    sitemap = BeautifulSoup(sitemap_response.text, "xml")
    locations = [loc.get_text(strip=True) for loc in sitemap.find_all("loc")]
    sitemap_counts = {}
    for path in paths:
        target = "https://pajoe.com" + path
        sitemap_counts[path] = locations.count(target)
        variants = [loc for loc in locations if loc.startswith(target + "/")]
        if locations.count(target) != 1 or variants:
            errors.append(f"Sitemap not canonical-only for {path}")
    errors.extend(f"{p['path']}: {issue}" for p in pages for issue in p["issues"])
    errors.extend(f"{p['slug']}: {issue}" for p in content for issue in p["issues"])
    result = {
        "base": args.base, "posts": len(rows), "tag_counts": counts,
        "word_min": min((p["words"] for p in content), default=0),
        "word_max": max((p["words"] for p in content), default=0),
        "sitemap_status": sitemap_response.status_code,
        "sitemap_total": len(locations), "sitemap_counts": sitemap_counts,
        "errors": errors, "content": content, "pages": pages,
    }
    args.output.write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps({key: value for key, value in result.items()
                      if key not in {"content", "pages", "sitemap_counts"}}, indent=2))


if __name__ == "__main__":
    main()

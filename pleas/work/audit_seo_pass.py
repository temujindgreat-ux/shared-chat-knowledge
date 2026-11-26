"""Read-only production verification of the focused technical SEO update."""
import concurrent.futures
from datetime import datetime
import json
from pathlib import Path
from urllib.parse import urlsplit
import xml.etree.ElementTree as ET

import requests
from bs4 import BeautifulSoup

ROOT=Path(__file__).resolve().parent.parent
BASE="https://pajoe.com"
NS="{http://www.sitemaps.org/schemas/sitemap/0.9}"


def fetch(url):
    for n in range(2):
        r=requests.get(url,timeout=50)
        if r.status_code>=500 and n==0: continue
        return r


def types(node):
    t=node.get("@type",[])
    return {t} if isinstance(t,str) else set(t)


def nodes(data):
    if isinstance(data,list):
        for item in data: yield from nodes(item)
    elif isinstance(data,dict):
        if "@type" in data: yield data
        if "@graph" in data: yield from nodes(data["@graph"])


def check_page(task):
    path,kind=task
    try:
        r=fetch(BASE+path)
        s=BeautifulSoup(r.text,"html.parser")
        issues=[]
        schemas=[]
        for tag in s.select('script[type="application/ld+json"]'):
            try: schemas.extend(nodes(json.loads(tag.string or tag.get_text())))
            except Exception as e: issues.append("Invalid JSON-LD: "+str(e))
        title=s.title.get_text() if s.title else ""
        h1=[e.get_text(" ",strip=True) for e in s.select("h1")]
        robots=" ".join([e.get("content","") for e in s.select('meta[name="robots"]')]+[r.headers.get("X-Robots-Tag","")]).lower()
        canonical=[e.get("href") for e in s.select('link[rel="canonical"]')]
        og=[e.get("content") for e in s.select('meta[property="og:url"]')]
        descriptions=[e.get("content","") for e in s.select('meta[name="description"]')]
        article_nodes=[n for n in schemas if types(n)&{"BlogPosting","Article","NewsArticle"}]
        crumbs=[n for n in schemas if "BreadcrumbList" in types(n)]
        if kind=="private":
            if "noindex" not in robots: issues.append("Private route lacks noindex")
        elif kind=="missing":
            if r.status_code!=404: issues.append("Missing page is not404")
            if article_nodes: issues.append("Missing page marked as article")
        else:
            if r.status_code!=200: issues.append("HTTP "+str(r.status_code))
            if "noindex" in robots: issues.append("Public page noindex")
            if canonical!=[BASE+path]: issues.append("Canonical mismatch/count")
            if og!=[BASE+path]: issues.append("og:url mismatch/count")
            if len(h1)!=1: issues.append("H1 count")
            if len(descriptions)!=1 or not descriptions[0]: issues.append("Description count")
            if len(s.select('meta[name="google-site-verification"]'))!=1: issues.append("Google verification count")
            if kind in {"original","edition","listing","blog"} and not crumbs: issues.append("Missing breadcrumb schema")
            if kind in {"original","edition"}:
                if not article_nodes: issues.append("Missing article schema")
                own=[n for n in article_nodes if n.get("url")==BASE+path or n.get("@id","").startswith(BASE+path+"#")]
                if len(own)!=1: issues.append("Expected one main article entity")
                for article in own:
                    if article.get("headline") not in h1: issues.append("Schema headline differs from visible H1")
                    if article.get("dateModified"): issues.append("Unsupported modification date")
                    if article.get("image"): issues.append("Unexpected article image: all151 source covers are null")
                    if not article.get("author") or not article.get("publisher"): issues.append("Article author/publisher missing")
                    if kind=="edition":
                        source=article.get("isBasedOn")
                        if not source: issues.append("Missing source article attribution")
                        if article.get("datePublished"): issues.append("Unsupported local edition publication timestamp")
                        if article.get("contentLocation") or article.get("spatialCoverage"): issues.append("Reader location must not relocate source event geography")
            if kind in {"listing","blog"} and not any(types(n)&{"Blog","CollectionPage"} for n in schemas):
                issues.append("Missing blog/collection schema")
            if kind=="home":
                for t in ["Organization","WebSite"]:
                    if not any(t in types(n) for n in schemas): issues.append("Missing "+t+" schema")
            for crumb in crumbs:
                items=crumb.get("itemListElement",[])
                if len(items)<2: issues.append("Breadcrumb has fewer than2 items")
                for pos,item in enumerate(items,1):
                    if item.get("position")!=pos: issues.append("Breadcrumb order mismatch")
                    if item.get("item") and not item["item"].startswith(BASE+"/"): issues.append("Noncanonical breadcrumb URL")
        return {"path":path,"kind":kind,"status":r.status_code,"title":title,"title_length":len(title),"h1":h1,
                "description":descriptions,"canonical":canonical,"robots":robots,"schema_types":sorted({t for n in schemas for t in types(n)}),
                "article_entities":article_nodes,"issues":issues}
    except Exception as e:
        return {"path":path,"kind":kind,"issues":[str(e)]}


def main():
    sitemap_issues=[]
    index=fetch(BASE+"/sitemap.xml");index.raise_for_status();xml=ET.fromstring(index.content)
    if xml.tag!=NS+"sitemapindex": sitemap_issues.append("Root is not sitemap index")
    children=[n.text for n in xml.findall(NS+"sitemap/"+NS+"loc")]
    urls=[];info=[];pages=[]
    for child in children:
        r=fetch(child);r.raise_for_status();doc=ET.fromstring(r.content)
        child_urls=[e.text for e in doc.findall(NS+"url/"+NS+"loc")]
        if doc.tag!=NS+"urlset": sitemap_issues.append("Child is not urlset")
        if len(child_urls)>40000 or len(r.content)>50*1024*1024: sitemap_issues.append("Child exceeds limit")
        if child.endswith("/pages.xml"): pages=child_urls
        urls.extend(child_urls);info.append({"url":child,"count":len(child_urls),"bytes":len(r.content)})
    if len(urls)!=160366 or len(set(urls))!=160366: sitemap_issues.append("Count or duplicate URLs")
    baseline=json.loads((ROOT/"work/seo-pages-sitemap-before.json").read_text(encoding="utf-8"))
    before={u+"/" if u==BASE else u for u in baseline}
    if set(pages)!=before: sitemap_issues.append("Page URLs changed beyond homepage normalization")
    if BASE in urls or BASE+"/" not in urls: sitemap_issues.append("Homepage sitemap URL differs from canonical")
    if any(urlsplit(u).query or urlsplit(u).fragment or urlsplit(u).netloc!="pajoe.com" or "/admin" in u or "/auth" in u for u in urls):
        sitemap_issues.append("Nonpublic/noncanonical sitemap URL")
    manifest=json.loads((ROOT/"work/local-posts-master-manifest.json").read_text(encoding="utf-8"))
    slugs={p["slug"] for p in manifest}
    areas=json.loads((ROOT/"work/local-posts-expected-areas.json").read_text(encoding="utf-8"))
    versions={}
    for url in urls:
        p=urlsplit(url).path.strip("/").split("/")
        if len(p)==3 and p[0]=="blog" and p[1] in slugs: versions.setdefault(p[2],set()).add(p[1])
    if set(versions)!=set(areas) or any(found!=slugs for found in versions.values()):
        sitemap_issues.append("Incomplete151x1047 editions")
    robots=fetch(BASE+"/robots.txt").text
    if "Sitemap: "+BASE+"/sitemap.xml" not in robots: sitemap_issues.append("Robots sitemap directive missing")
    ordinary="destin-fl-business-personal-property-inventory-and-equipment-valuation"
    event="palm-bay-babcock-area-neighborhood-flooding"
    tasks=[("/","home"),("/blog","blog"),("/auth","private"),("/admin/blog","private"),("/admin/blog/nonexistent-seo-check","private"),
           ("/blog/nonexistent-seo-check/miami","missing"),("/blog/locations/nonexistent-seo-check","missing"),
           ("/service-areas/miami-dade-county/miami","service"),("/service-areas/liberty-county","service"),
           ("/contact-us","page"),("/about-us","page"),("/file-a-claim","page")]
    for area in ["miami","palm-bay","port-st-lucie","florida-panhandle","liberty-county","32561","midway","midway-gadsden-county","midway-seminole-county","the-villages","plantation-mobile-home-park"]:
        tasks.append(("/blog/locations/"+area,"listing"))
    for slug in [ordinary,event,"hurricane-isaias-claim-help"]:
        tasks.append(("/blog/"+slug,"original"))
    for slug,area in [(ordinary,"miami"),(event,"miami"),(event,"palm-bay"),(event,"liberty-county"),(ordinary,"32561"),(ordinary,"midway-gadsden-county"),("hurricane-isaias-claim-help","miami")]:
        tasks.append((f"/blog/{slug}/{area}","edition"))
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool: rows=list(pool.map(check_page,tasks))
    report={"sitemap_urls":len(urls),"sitemap_unique":len(set(urls)),"sitemaps":info,"sitemap_errors":sitemap_issues,
            "local_blog_identities":len(versions),"local_article_editions":sum(map(len,versions.values())),
            "checked_pages":len(rows),"page_errors":[r for r in rows if r["issues"]],"pages":rows}
    (ROOT/"outputs/pajoe-technical-seo-audit.json").write_text(json.dumps(report,indent=2,ensure_ascii=False),encoding="utf-8")
    print(json.dumps({k:v for k,v in report.items() if k!="pages"},indent=2,ensure_ascii=False))


if __name__=="__main__":
    main()


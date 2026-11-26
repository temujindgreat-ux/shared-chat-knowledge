"""Verify a changed private builder against its reviewed manifest and original images."""
import argparse
import hashlib
from http.cookies import SimpleCookie
import io
import json
import os
from pathlib import Path
import re
from urllib.parse import urljoin
import zipfile

from bs4 import BeautifulSoup
import requests
from pypdf import PdfReader


WORK = Path(__file__).resolve().parent
ORIGIN = "https://pajoe.com"
ROOT = ORIGIN + "/field-agreements/"
COOKIE = "__Secure-pajoe-fa-session"


def verify(manifest_path):
    report = {"origin": ORIGIN, "assets": 0, "original_images": 0, "errors": []}
    errors = report["errors"]
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))["files"]
    with zipfile.ZipFile(WORK / "pajoe-field-agreements-import.zip") as archive:
        original = json.loads(archive.read("manifest.json"))["files"]
    record = Path(os.environ["LOCALAPPDATA"]) / "PAJOE" / "Field Agreements access.txt"
    password = next(line[len("Password: "):] for line in record.read_text(encoding="utf-8").splitlines()
                    if line.startswith("Password: "))

    def headers(response, label):
        if "no-store" not in response.headers.get("Cache-Control", ""):
            errors.append(label + " can be cached")
        if "noindex" not in response.headers.get("X-Robots-Tag", ""):
            errors.append(label + " lacks noindex")
        if "WWW-Authenticate" in response.headers:
            errors.append(label + " has a browser login challenge")

    def gate(response):
        headers(response, "Password gate")
        soup = BeautifulSoup(response.text, "html.parser")
        fields = soup.select("form input:not([type=hidden])")
        if response.status_code not in (200, 403) or len(fields) != 1 or fields[0].get("type") != "password":
            errors.append("Password gate is missing its single password input")
        if soup.select("[data-agreement]"):
            errors.append("Anonymous password gate includes the agreement UI")

    with requests.Session() as anonymous, requests.Session() as signed_in:
        gate(anonymous.get(ROOT, timeout=18))
        denied_paths = {"app.js", "style.css", "pages/ale/9.png", "pages/isaias/1.png"}
        denied_paths.update(path for path in manifest if path.endswith(".js"))
        for path in sorted(denied_paths):
            response = anonymous.get(ROOT + path, timeout=18, allow_redirects=False)
            headers(response, "Anonymous " + path)
            if response.status_code not in (401, 403, 404):
                errors.append("Unauthenticated asset was returned: " + path)
        for action in ("signing/config", "signing/send", "signing/status", "signing/link", "export/pdf"):
            response = anonymous.post(ROOT + "api/" + action, json={}, headers={"Origin": ORIGIN},
                                      timeout=18, allow_redirects=False)
            headers(response, "Anonymous API " + action)
            if response.status_code != 403:
                errors.append("Private API accepted a request without a session: " + action)

        wrong = ("A" if not password.startswith("A") else "B") + password[1:]
        response = anonymous.post(ROOT, data={"password": wrong}, headers={"Origin": ORIGIN},
                                  timeout=18, allow_redirects=False)
        gate(response)
        if response.status_code != 403 or "Incorrect password" not in response.text:
            errors.append("An incorrect password was accepted")
        response = anonymous.post(ROOT, data={"password": password}, headers={"Origin": "https://example.invalid"},
                                  timeout=18, allow_redirects=False)
        if response.status_code != 403 or COOKIE in response.headers.get("Set-Cookie", ""):
            errors.append("Cross-origin credential submission was accepted")

        response = signed_in.post(ROOT, data={"password": password}, headers={"Origin": ORIGIN},
                                  timeout=18, allow_redirects=False)
        headers(response, "Unlock")
        if response.status_code != 303 or urljoin(ROOT, response.headers.get("Location", "")) != ROOT:
            errors.append("The saved password did not unlock the builder")
            return report
        cookies = SimpleCookie()
        for header in response.raw.headers.getlist("Set-Cookie"):
            if header.startswith(COOKIE + "="):
                cookies.load(header)
        cookie = cookies.get(COOKIE)
        if (not cookie or not cookie["secure"] or not cookie["httponly"] or cookie["domain"]
                or cookie["path"] != "/field-agreements/" or cookie["samesite"].lower() != "strict"
                or password in cookie.value):
            errors.append("Private session cookie attributes are incorrect")

        page = signed_in.get(ROOT, timeout=18)
        headers(page, "Private HTML")
        soup = BeautifulSoup(page.text, "html.parser")
        if page.status_code != 200 or len(soup.select("[data-agreement]")) != 3:
            errors.append("Three agreement tabs were not found")
        csp = page.headers.get("Content-Security-Policy", "")
        if "default-src 'none'" not in csp or "frame-ancestors 'none'" not in csp:
            errors.append("Private page security policy is missing")
        nonce = re.search(r"script-src 'nonce-([^']+)'(?:;|$)", csp)
        allowed_scripts = {name for name in manifest if name.endswith(".js")}
        permitted_scripts = {script["src"] for script in soup.select("script[src][nonce]")
                             if nonce and script.get("nonce") == nonce[1]}
        if nonce is None or permitted_scripts != allowed_scripts:
            errors.append("The reviewed scripts are not the only scripts permitted by the nonce policy")

        config = signed_in.post(ROOT + "api/signing/config", json={}, headers={"Origin": ORIGIN}, timeout=18)
        headers(config, "Signing configuration")
        if config.status_code != 200 or config.json() != {"configured": False, "region": "us"}:
            errors.append("Signature sending is not in the expected pending-setup state")
        exported = signed_in.post(ROOT + "api/export/pdf", json={"agreement": "ale", "overlays": []},
                                  headers={"Origin": ORIGIN}, timeout=25)
        headers(exported, "Partial-draft PDF")
        if exported.status_code != 200 or "application/pdf" not in exported.headers.get("Content-Type", ""):
            errors.append("A partial PDF could not be exported without signing credentials")
        else:
            pdf = PdfReader(io.BytesIO(exported.content))
            report["partial_pdf_pages"] = len(pdf.pages)
            if len(pdf.pages) != 9:
                errors.append("A partial agreement PDF has the wrong page count")
        blocked_pdf = signed_in.post(ROOT + "api/export/pdf", json={"agreement": "ale", "overlays": []},
                                     headers={"Origin": "https://example.invalid"}, timeout=18, allow_redirects=False)
        if blocked_pdf.status_code != 403:
            errors.append("Cross-origin PDF export was accepted")

        for path, expected in manifest.items():
            if path == "index.html":
                continue
            response = signed_in.get(ROOT + path, timeout=18, allow_redirects=False)
            headers(response, path)
            checksum = hashlib.sha256(response.content).hexdigest()
            if response.status_code != 200 or checksum != expected["sha256"]:
                errors.append("Asset differs from the reviewed release: " + path)
                continue
            report["assets"] += 1
            if path.endswith(".png") and path in original:
                if checksum != original[path]["sha256"]:
                    errors.append("An original template or brand image changed: " + path)
                else:
                    report["original_images"] += 1
        gate(anonymous.get(ROOT, timeout=18))
        if anonymous.get(ROOT + "app.js", timeout=18).status_code != 403:
            errors.append("Private script became available through shared cache")
        if anonymous.get(ORIGIN, timeout=18).status_code != 200:
            errors.append("The public homepage is unavailable")
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--manifest", type=Path, required=True)
    args = parser.parse_args()
    result = verify(args.manifest)
    print(json.dumps(result, indent=2))
    raise SystemExit(1 if result["errors"] else 0)

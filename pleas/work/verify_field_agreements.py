"""Read-only checks of the protected agreement release. Never prints the password."""
import argparse
import hashlib
from http.cookies import SimpleCookie
import json
import os
from pathlib import Path
import re
from urllib.parse import urljoin, urlsplit
import zipfile

import requests
from bs4 import BeautifulSoup


WORK = Path(__file__).resolve().parent
BASE_PATH = "/field-agreements/"
EXPECT_TITLE = "PAJOE Field Agreements"
CREDS = Path(os.environ["LOCALAPPDATA"]) / "PAJOE" / "Field Agreements access.txt"


def verify(origin, anonymous_only=False):
    errors = []
    with zipfile.ZipFile(WORK / "pajoe-field-agreements-import.zip") as bundle:
        manifest = json.loads(bundle.read("manifest.json"))["files"]
    origin = origin.rstrip("/")
    protected_url = origin + BASE_PATH

    def check_headers(res, label):
        if "no-store" not in res.headers.get("Cache-Control", ""):
            errors.append(f"{label}: response can be cached")
        if "noindex" not in res.headers.get("X-Robots-Tag", ""):
            errors.append(f"{label}: response lacks noindex")
        if "WWW-Authenticate" in res.headers:
            errors.append(f"{label}: browser authentication challenge is still present")

    def denied(res, what):
        check_headers(res, what)
        if res.status_code not in {401, 403, 404}:
            errors.append(f"{what}: expected the server to block the file, got HTTP {res.status_code}")
        if "Build an agreement" in res.text or "const insuredContacts" in res.text or res.content.startswith(b"\x89PNG"):
            errors.append(f"{what}: private content was returned")

    def gate(res, what):
        check_headers(res, what)
        if res.status_code not in {200, 400, 401, 403}:
            errors.append(f"{what}: password form returned HTTP {res.status_code}")
        soup = BeautifulSoup(res.text, "html.parser")
        inputs = soup.select("form input:not([type=hidden])")
        if len(inputs) != 1 or inputs[0].get("type") != "password" or not inputs[0].get("name"):
            errors.append(f"{what}: expected one named password field")
            return None
        form = inputs[0].find_parent("form")
        action = urljoin(res.url, form.get("action", ""))
        if form.get("method", "").lower() != "post" or action not in {protected_url, protected_url + "unlock"}:
            errors.append(f"{what}: form must post to the private route on the same origin")
            return None
        if soup.select("[data-agreement]") or "Build an agreement" in res.text:
            errors.append(f"{what}: agreement markup was returned")
        return action, inputs[0]["name"]

    with requests.Session() as anonymous, requests.Session() as browser:
        def get(session, suffix=""):
            return session.get(protected_url + suffix, timeout=18, allow_redirects=False)

        redirect = anonymous.get(protected_url[:-1], allow_redirects=False, timeout=18)
        if redirect.status_code not in {301, 302, 307, 308} or urljoin(redirect.url, redirect.headers.get("Location", "")) != protected_url:
            errors.append("The no-slash URL did not redirect to the protected folder")
        unlock = gate(get(anonymous), "Password page")
        index = get(anonymous, "index.html")
        if index.status_code not in {302, 303, 307, 308} or urljoin(index.url, index.headers.get("Location", "")) != protected_url:
            gate(index, "Direct index URL")
        for suffix in ("app.js", "style.css", "pages/ale/9.png", "pages/isaias/1.png"):
            denied(get(anonymous, suffix), f"Anonymous {suffix}")
        if anonymous_only or unlock is None:
            return {"origin": origin, "password_form": unlock is not None, "errors": errors}
        if origin != "https://pajoe.com":
            errors.append("Use --anonymous-only for a host other than https://pajoe.com")
            return {"origin": origin, "errors": errors}

        password = next(
            line.removeprefix("Password: ")
            for line in CREDS.read_text(encoding="utf-8").splitlines()
            if line.startswith("Password: ")
        )
        action, field = unlock

        def post(session, value, request_origin=origin):
            return session.post(action, data={field: value}, headers={"Origin": request_origin},
                                timeout=18, allow_redirects=False)

        wrong = ("A" if not password.startswith("A") else "B") + password[1:]
        failed = post(anonymous, wrong)
        gate(failed, "Incorrect password")
        if failed.headers.get("Set-Cookie") or "try again" not in failed.text.lower():
            errors.append("Wrong password did not produce a fresh form with an error and no cookie")
        cross_origin = post(anonymous, password, "https://example.invalid")
        if cross_origin.status_code < 400 or cross_origin.headers.get("Set-Cookie"):
            errors.append("Cross-origin password submission was accepted")

        accepted = post(browser, password)
        check_headers(accepted, "Successful password submission")
        if accepted.status_code != 303 or urljoin(accepted.url, accepted.headers.get("Location", "")) != protected_url:
            errors.append(f"Correct password did not redirect to the agreement page, HTTP {accepted.status_code}")
            return {"origin": origin, "errors": errors}
        cookie_name = "__Secure-pajoe-fa-session"
        cookies = SimpleCookie()
        for header in accepted.raw.headers.getlist("Set-Cookie"):
            if header.startswith(cookie_name + "="):
                cookies.load(header)
        session_cookie = cookies.get(cookie_name)
        if (session_cookie is None or not session_cookie["httponly"] or not session_cookie["secure"]
                or session_cookie["path"] != BASE_PATH or session_cookie["domain"]
                or session_cookie["samesite"].lower() not in {"strict", "lax"}
                or session_cookie["max-age"] != "28800"
                or password in session_cookie.value or password in accepted.text):
            errors.append("Session cookie flags, path or credential isolation are incorrect")
        if session_cookie:
            with requests.Session() as tampered:
                payload, separator, signature = session_cookie.value.rpartition(".")
                forged = payload + separator + ("A" if not signature.startswith("A") else "B") + signature[1:]
                tampered.cookies.set(session_cookie.key, forged, domain=urlsplit(origin).hostname, path=BASE_PATH)
                denied(get(tampered, "app.js"), "Tampered cookie")
        private = get(browser)
        if private.status_code != 200:
            errors.append(f"Unlocked page returned HTTP {private.status_code}")
            return {"origin": origin, "errors": errors}
        check_headers(private, "Authenticated HTML")
        soup = BeautifulSoup(private.text, "html.parser")
        if not soup.title or soup.title.get_text(strip=True) != EXPECT_TITLE:
            errors.append("Missing original app title")
        if len(soup.select("[data-agreement]")) != 3:
            errors.append("Expected exactly three agreement tabs")
        csp = private.headers.get("Content-Security-Policy", "")
        nonce = re.search(r"script-src 'nonce-([^']+)'", csp)
        permitted_scripts = {s.get("src") for s in soup.select("script[nonce]") if nonce and s.get("nonce") == nonce[1]}
        if (permitted_scripts != {"fields.js", "agreement-fields.js", "app.js"}
                or "connect-src 'none'" not in csp or "form-action 'none'" not in csp):
            errors.append("The private page does not restrict scripts or outbound data as expected")
        if any(s.get("nonce") and s.get("src") not in permitted_scripts for s in soup.select("script[nonce]")):
            errors.append("Unexpected script with a nonce")
        checked_assets = 0
        for path, expected in manifest.items():
            if path == "index.html":
                continue
            res = get(browser, path)
            check_headers(res, path)
            if res.status_code != 200 or hashlib.sha256(res.content).hexdigest() != expected["sha256"]:
                errors.append(f"{path}: HTTP {res.status_code} or byte mismatch")
            else:
                checked_assets += 1
        gate(get(anonymous), "Fresh session after unlock")
        for extension in ("app.js", "pages/ale/9.png"):
            denied(get(anonymous, extension), "No shared cache after unlock " + extension)
        for bad in ("missing.js", "constructor", "__proto__"):
            if get(browser, bad).status_code != 404:
                errors.append(f"Unexpected valid path: {bad}")
        if anonymous.get(origin, timeout=18).status_code != 200:
            errors.append("The public homepage is unavailable")
    return {"origin": origin, "checked_apps": 3, "exact_files": checked_assets, "expected_files": len(manifest) - 1, "errors": errors}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--origin", default="https://pajoe.com")
    parser.add_argument("--anonymous-only", action="store_true")
    args = parser.parse_args()
    report = verify(args.origin, args.anonymous_only)
    print(json.dumps(report, indent=2))
    raise SystemExit(1 if report["errors"] else 0)

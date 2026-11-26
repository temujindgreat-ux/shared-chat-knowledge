"""Prepare the exact Sites release for a server-only import into PAJOE's website."""
import base64
import hashlib
import json
import os
from pathlib import Path
import secrets
import zipfile


WORK = Path(__file__).resolve().parent
SOURCE = WORK / "field-agreements-source" / ".sites-checkout" / "dist"
RELEASE = "13c70d6b359e4d0bfa10aad8bbf69533a11c01f7"
BASE_PATH = "https://pajoe.com/field-agreements/"
USERS_DIR = Path(os.environ["LOCALAPPDATA"]) / "PAJOE"
PASSWORD_FILE = USERS_DIR / "Field Agreements access.txt"
OUTPUT = WORK / "pajoe-field-agreements-import.zip"


def password_verifier():
    USERS_DIR.mkdir(exist_ok=True)
    if not PASSWORD_FILE.exists():
        with PASSWORD_FILE.open("x", encoding="utf-8") as out:
            out.write(f"PAJOE Field Agreements\n{BASE_PATH}\n\nUsername: pajoe\nPassword: {secrets.token_urlsafe(24)}\n")
    password = next(line.removeprefix("Password: ") for line in PASSWORD_FILE.read_text(encoding="utf-8").splitlines() if line.startswith("Password: "))
    if len(password) != 32:
        raise ValueError("Expected the generated 192-bit page password")
    return hashlib.sha256(f"pajoe-field-agreements/v1:{password}".encode()).hexdigest()


def make_bundle():
    paths = ["index.html", "style.css", "fields.js", "agreement-fields.js", "app.js", "pajoe-logo.png"]
    paths.extend(f"{directory}/{page}.png" for directory in ("pages", "pages/isaias", "pages/ale") for page in range(1, 10))
    unique = {}
    index = {}
    manifest = {}
    for path in paths:
        contents = (SOURCE / path).read_bytes()
        checksum = hashlib.sha256(contents).hexdigest()
        if checksum not in unique:
            unique[checksum] = (len(unique), base64.b64encode(contents).decode("ascii"))
        index[path] = unique[checksum][0]
        manifest[path] = {"sha256": checksum, "bytes": len(contents)}
    data_mod = (
        f"// Server-only. Exact asset bytes from PAJOE Field Agreements, Sites version 22 ({RELEASE}).\n"
        "// The same image bytes are reused for identical pages in different agreements.\n"
        "export const agreementFileIndex: Readonly<Record<string, number>> = " + json.dumps(index, indent=2) + ";\n"
        "export const agreementFiles: readonly string[] = " + json.dumps([v[1] for v in unique.values()], indent=2) + ";\n"
    )
    with zipfile.ZipFile(OUTPUT, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        archive.writestr("src/lib/field-agreements-files.server.ts", data_mod)
        archive.writestr("manifest.json", json.dumps({"release": RELEASE, "files": manifest}, indent=2) + "\n")
        archive.write(WORK / "field-agreements.server.ts", "src/lib/field-agreements.server.ts")
    report = {"bundle": str(OUTPUT), "bytes": OUTPUT.stat().st_size, "assets": len(index), "unique_assets": len(unique), "sha256": hashlib.sha256(OUTPUT.read_bytes()).hexdigest(), "password_verifier": password_verifier()}
    print(json.dumps(report))


if __name__ == "__main__":
    make_bundle()

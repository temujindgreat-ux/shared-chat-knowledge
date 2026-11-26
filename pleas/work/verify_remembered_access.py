"""Read-only/auth-only live checks for PAJOE's remembered agreement access."""
import json
import os
import time
from http.cookies import SimpleCookie
from pathlib import Path

import requests
from bs4 import BeautifulSoup

ORIGIN = 'https://pajoe.com'
ROOT = ORIGIN + '/field-agreements/'
COOKIE = '__Secure-pajoe-fa-session'
record = Path(os.environ['LOCALAPPDATA']) / 'PAJOE' / 'Field Agreements access.txt'
password = next(line[len('Password: '):] for line in record.read_text(encoding='utf-8').splitlines() if line.startswith('Password: '))
report = {}

def private(response):
    assert 'no-store' in response.headers.get('Cache-Control', '')
    assert 'noindex' in response.headers.get('X-Robots-Tag', '')
    assert 'WWW-Authenticate' not in response.headers

def gate(response):
    private(response)
    soup = BeautifulSoup(response.text, 'html.parser')
    assert soup.select_one('input[type=password][name=password]')
    checkbox = soup.select_one('input[type=checkbox][name=remember]')
    assert checkbox and not checkbox.has_attr('checked')
    assert not soup.select('[data-agreement]')

def auth_cookie(response, seconds, kind):
    private(response)
    assert response.status_code == 303
    parsed = SimpleCookie()
    for header in response.raw.headers.getlist('Set-Cookie'):
        if header.startswith(COOKIE + '='):
            parsed.load(header)
    cookie = parsed[COOKIE]
    assert int(cookie['max-age']) == seconds
    assert cookie['secure'] and cookie['httponly']
    assert cookie['samesite'].lower() == 'strict'
    assert cookie['path'] == '/field-agreements/' and not cookie['domain']
    parts = cookie.value.split('.')
    assert parts[0] == kind and abs(int(parts[1]) - time.time() - seconds) < 8
    assert password not in cookie.value
    return cookie.value

def builder(response):
    private(response)
    soup = BeautifulSoup(response.text, 'html.parser')
    assert response.status_code == 200
    assert len(soup.select('[data-agreement]')) == 3
    assert soup.select_one('#lockAgreements')
    assert password not in response.text

with requests.Session() as anonymous, requests.Session() as short, requests.Session() as remembered:
    gate(anonymous.get(ROOT, timeout=20))
    report['unchecked_remember_option_present'] = True
    denied = anonymous.get(ROOT + 'app.js', timeout=20)
    assert denied.status_code == 403
    report['anonymous_assets_blocked'] = True

    short_token = auth_cookie(short.post(ROOT, data={'password': password}, headers={'Origin': ORIGIN}, allow_redirects=False, timeout=20), 28800, 'v1')
    builder(short.get(ROOT, timeout=20))
    report['ordinary_session_hours'] = 8
    long_token = auth_cookie(remembered.post(ROOT, data={'password': password, 'remember': 'on'}, headers={'Origin': ORIGIN}, allow_redirects=False, timeout=20), 2592000, 'r1')
    builder(remembered.get(ROOT, timeout=20))
    report['remembered_session_days'] = 30

    with requests.Session() as reopened:
        reopened.cookies.set(COOKIE, long_token, domain='pajoe.com', path='/field-agreements/', secure=True)
        builder(reopened.get(ROOT, timeout=20))
    report['remembered_cookie_reopens_builder'] = True

    wrong = anonymous.post(ROOT, data={'password': 'deliberately-incorrect-qa-password', 'remember': 'on'}, headers={'Origin': ORIGIN}, allow_redirects=False, timeout=20)
    assert wrong.status_code == 403 and 'Set-Cookie' not in wrong.headers
    report['wrong_password_rejected'] = True
    for data in ([('password', password), ('remember', 'on'), ('remember', 'on')], [('password', password), ('remember', 'on'), ('extra', 'value')], [('password', password), ('remember', '365days')]):
        invalid = anonymous.post(ROOT, data=data, headers={'Origin': ORIGIN}, allow_redirects=False, timeout=20)
        assert invalid.status_code == 400 and 'Set-Cookie' not in invalid.headers
    report['malformed_remember_fields_rejected'] = True
    cross = anonymous.post(ROOT, data={'password': password, 'remember': 'on'}, headers={'Origin': 'https://example.invalid'}, allow_redirects=False, timeout=20)
    assert cross.status_code == 403 and 'Set-Cookie' not in cross.headers
    report['cross_origin_unlock_rejected'] = True

    parts = long_token.split('.')
    parts[-1] = ('A' if parts[-1][0] != 'A' else 'B') + parts[-1][1:]
    for token in ('.'.join(parts), 'r1.' + short_token.split('.', 1)[1]):
        with requests.Session() as tampered:
            tampered.cookies.set(COOKIE, token, domain='pajoe.com', path='/field-agreements/', secure=True)
            gate(tampered.get(ROOT, timeout=20))
    report['cookie_tampering_and_kind_relabelling_rejected'] = True

    cross = remembered.post(ROOT + 'api/session/lock', json={}, headers={'Origin': 'https://example.invalid'}, timeout=20)
    assert cross.status_code == 403 and 'Set-Cookie' not in cross.headers
    builder(remembered.get(ROOT, timeout=20))
    locked = remembered.post(ROOT + 'api/session/lock', json={}, headers={'Origin': ORIGIN}, timeout=20)
    assert locked.status_code == 200
    parsed = SimpleCookie()
    for header in locked.raw.headers.getlist('Set-Cookie'):
        if header.startswith(COOKIE + '='):
            parsed.load(header)
    assert parsed[COOKIE]['max-age'] == '0'
    gate(remembered.get(ROOT, timeout=20))
    config = remembered.post(ROOT + 'api/signing/config', json={}, headers={'Origin': ORIGIN}, timeout=20)
    assert config.status_code == 403
    assert remembered.get(ROOT + 'api/session/lock', timeout=20).status_code == 405
    report['lock_clears_remembered_access_and_blocks_private_api'] = True
    report['cross_origin_lock_rejected'] = True

Path('work/remembered-access-qa-20261124.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
print(json.dumps(report))

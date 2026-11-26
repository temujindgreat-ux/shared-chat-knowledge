import { hasTemplateImage, templateImage } from "./field-agreements-templates.server";
import { FIELD_AGREEMENTS_ROOT } from "./field-agreements-path";
import { builderFiles, builderScripts } from "./field-agreements-app.server";
import { defaultDraftStore, handleDraftsApi, MAX_DRAFT_BYTES, type DraftStore } from "./field-agreements-drafts.server";
import { handleExportPdf, handleSigningApi, MAX_SEND_BYTES, MAX_SMALL_BYTES, type SendStore, type SigningEnv } from "./field-agreements-signing.server";

const AGREEMENTS_ROOT = FIELD_AGREEMENTS_ROOT;
const FILE_PREFIX = AGREEMENTS_ROOT + "/";
// Password verifier context — must stay byte-for-byte so the issued password keeps working.
const PASSWORD_CONTEXT = "pajoe-field-agreements/v1:";
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

// Session: host-only cookie scoped to this folder, HMAC-signed with a key derived
// (HKDF-SHA-256) from the server-only signing secret, bound to this page and verifier.
export const SESSION_COOKIE = "__Secure-pajoe-fa-session";
export const SESSION_SECONDS = 8 * 60 * 60;
// "Remember me for 30 days": a separate token kind whose signed message uses its own
// context, so a short session can never be relabelled (or its expiry stretched) into a long one.
export const REMEMBER_SECONDS = 30 * 24 * 60 * 60;
const SESSION_MESSAGE_CONTEXT = "pajoe-field-agreements/session/v1|";
const REMEMBER_MESSAGE_CONTEXT = "pajoe-field-agreements/session/remember/v1|";
const TOKEN_KINDS = {
  v1: { context: SESSION_MESSAGE_CONTEXT, seconds: SESSION_SECONDS },
  r1: { context: REMEMBER_MESSAGE_CONTEXT, seconds: REMEMBER_SECONDS },
} as const;
const HKDF_SALT = "pajoe.com/field-agreements/session-key-salt/v1";
const HKDF_INFO_CONTEXT = "pajoe-field-agreements/session-hmac/v1:";
const MAX_FORM_BYTES = 512;
const API_PREFIX = FILE_PREFIX + "api/";
const API_ACTIONS: Readonly<Record<string, number>> = {
  "signing/config": MAX_SMALL_BYTES, "signing/send": MAX_SEND_BYTES, "signing/status": MAX_SMALL_BYTES,
  "signing/link": MAX_SMALL_BYTES, "export/pdf": MAX_SEND_BYTES, "session/lock": MAX_SMALL_BYTES,
  "drafts/list": MAX_SMALL_BYTES, "drafts/get": MAX_SMALL_BYTES, "drafts/create": MAX_DRAFT_BYTES,
  "drafts/update": MAX_DRAFT_BYTES, "drafts/delete": MAX_SMALL_BYTES,
};
const MAX_COOKIE_HEADER = 4096;
const INCORRECT_MESSAGE = "Incorrect password. Try again.";
const MALFORMED_MESSAGE = "That request could not be processed. Enter the password and try again.";

const contentTypes: Readonly<Record<string, string>> = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  png: "image/png",
};

function headers(referrerPolicy: "no-referrer" | "same-origin" = "no-referrer") {
  return new Headers({
    "Cache-Control": "private, no-store, max-age=0",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "Referrer-Policy": referrerPolicy,
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Frame-Options": "DENY",
    Vary: "Cookie",
  });
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64url(value: string): Uint8Array<ArrayBuffer> {
  const b64 = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
  return Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
}

async function passwordMatches(password: string, verifier: string): Promise<boolean> {
  if (!/^[a-f0-9]{64}$/.test(verifier)) return false;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(PASSWORD_CONTEXT + password)));
  let difference = 0;
  for (let i = 0; i < digest.length; i++) {
    difference |= digest[i]! ^ Number.parseInt(verifier.slice(i * 2, i * 2 + 2), 16);
  }
  return difference === 0;
}

async function sessionKey(signingSecret: string, verifier: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", encoder.encode(signingSecret), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: encoder.encode(HKDF_SALT), info: encoder.encode(HKDF_INFO_CONTEXT + verifier) },
    base,
    { name: "HMAC", hash: "SHA-256", length: 256 },
    false,
    ["sign", "verify"],
  );
}

/** Short (8-hour, "v1") session by default; remember = 30-day "r1" session. */
export async function createSessionToken(
  signingSecret: string,
  verifier: string,
  nowMs = Date.now(),
  remember = false,
): Promise<string> {
  const kind = remember ? "r1" : "v1";
  const exp = Math.floor(nowMs / 1000) + TOKEN_KINDS[kind].seconds;
  const id = base64url(crypto.getRandomValues(new Uint8Array(16)));
  const key = await sessionKey(signingSecret, verifier);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(`${TOKEN_KINDS[kind].context}${exp}|${id}`)));
  return `${kind}.${exp}.${id}.${base64url(signature)}`;
}

async function validSessionToken(token: string, signingSecret: string, verifier: string): Promise<boolean> {
  const match = /^(v1|r1)\.(\d{10})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match) return false;
  const kind = TOKEN_KINDS[match[1] as keyof typeof TOKEN_KINDS];
  const exp = Number(match[2]);
  const now = Math.floor(Date.now() / 1000);
  // Expiry is inside the signed message; the per-kind ceiling also refuses any token
  // claiming more life than its kind could ever be issued with.
  if (!(exp > now) || exp > now + kind.seconds + 60) return false;
  const key = await sessionKey(signingSecret, verifier);
  return crypto.subtle.verify("HMAC", key, fromBase64url(match[4]!), encoder.encode(`${kind.context}${exp}|${match[3]}`));
}

function sessionCookie(token: string, maxAge: number): string {
  return `${SESSION_COOKIE}=${token}; Max-Age=${maxAge}; Path=${FILE_PREFIX}; Secure; HttpOnly; SameSite=Strict`;
}

async function hasValidSession(request: Request, signingSecret: string, verifier: string): Promise<boolean> {
  const header = request.headers.get("Cookie");
  if (!header || header.length > MAX_COOKIE_HEADER) return false;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0 || part.slice(0, eq).trim() !== SESSION_COOKIE) continue;
    if (await validSessionToken(part.slice(eq + 1).trim(), signingSecret, verifier)) return true;
  }
  return false;
}

// Same-origin form POSTs only: reject any cross-site signal, and require a positive
// same-origin signal (matching Origin, or the browser's Sec-Fetch-Site).
function sameOriginPost(request: Request): boolean {
  const origin = request.headers.get("Origin");
  const site = request.headers.get("Sec-Fetch-Site");
  const expected = new URL(request.url).origin;
  if (site !== null && site !== "same-origin") return false;
  if (origin !== null && origin !== "null" && origin !== expected) return false;
  return origin === expected || site === "same-origin";
}

async function readBoundedForm(request: Request): Promise<string | null> {
  return readBoundedBody(request, "application/x-www-form-urlencoded", MAX_FORM_BYTES);
}

async function readBoundedBody(request: Request, expectedType: string, maxBytes: number): Promise<string | null> {
  const type = (request.headers.get("Content-Type") ?? "").split(";")[0]!.trim().toLowerCase();
  if (type !== expectedType) return null;
  const length = request.headers.get("Content-Length");
  if (length !== null && (!/^\d{1,7}$/.test(length) || Number(length) > maxBytes)) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return decoder.decode(bytes);
  } catch {
    return null;
  }
}

// Exactly one "password" and at most one "remember" (only the browser's checkbox value "on"); any
// duplicate or unknown field makes the whole request malformed.
function parseUnlockForm(body: string): { password: string; remember: boolean } | null {
  const params = new URLSearchParams(body);
  const keys = [...params.keys()];
  if (new Set(keys).size !== keys.length) return null;
  if (!keys.includes("password") || keys.some((key) => key !== "password" && key !== "remember")) return null;
  const password = params.get("password");
  const remember = params.get("remember");
  if (remember !== null && remember !== "on") return null;
  return password && password.length <= 128 ? { password, remember: remember === "on" } : null;
}

function unlockPage(responseHeaders: Headers, status: number, head: boolean, message?: string, remembered = false): Response {
  const nonce = base64url(crypto.getRandomValues(new Uint8Array(18)));
  responseHeaders.set("Content-Type", "text/html; charset=utf-8");
  responseHeaders.set("Content-Security-Policy", [
    "default-src 'none'", "script-src 'none'", `style-src 'nonce-${nonce}'`, "img-src 'none'", "connect-src 'none'",
    "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
  ].join("; "));
  if (head) return new Response(null, { status, headers: responseHeaders });
  const error = message
    ? `<p class="error" id="password-error" role="alert">${message}</p>`
    : "";
  const described = message ? ` aria-invalid="true" aria-describedby="password-error"` : "";
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex, nofollow, noarchive">
<title>PAJOE Field Agreements</title>
<style nonce="${nonce}">
*{box-sizing:border-box}
html,body{margin:0;min-height:100%}
body{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px 16px;background:#13294b;font-family:system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;color:#13294b}
main{width:100%;max-width:400px;background:#fff;border-radius:14px;border-top:6px solid #d21f2b;box-shadow:0 18px 48px rgba(0,0,0,.35);padding:32px 28px 28px}
.mark{display:flex;flex-direction:column;align-items:center;margin-bottom:22px;line-height:1}
.word{font-weight:900;font-style:italic;font-size:44px;letter-spacing:-1px}
.pa{color:#234c9f}.joe{color:#d21f2b}.com{color:#d21f2b;font-size:22px;letter-spacing:0}
.sub{margin-top:6px;font-size:11px;font-weight:800;letter-spacing:.28em;color:#13294b}
.lock{display:flex;align-items:center;justify-content:center;gap:8px;margin:0 0 6px;font-size:13px;font-weight:600;color:#5b6b82}
.lock svg{width:16px;height:16px;fill:currentColor}
h1{margin:0 0 6px;text-align:center;font-size:22px;line-height:1.25}
.intro{margin:0 0 22px;text-align:center;font-size:15px;color:#5b6b82}
button,input{font-family:inherit}
label{display:block;margin-bottom:6px;font-size:15px;font-weight:700}
#password{display:block;width:100%;min-height:48px;padding:10px 14px;border:1px solid #8fa3bf;border-radius:8px;font-size:17px;color:#13294b;background:#fff}
#password:focus{outline:3px solid #f2b705;outline-offset:1px;border-color:#234c9f}
#password[aria-invalid=true]{border-color:#b3141f}
.remember{display:flex;align-items:center;gap:10px;margin:16px 0 0;font-size:15px;font-weight:600;cursor:pointer}
.remember input{flex:none;width:22px;height:22px;margin:0;accent-color:#234c9f;cursor:pointer}
.remember input:focus-visible{outline:3px solid #f2b705;outline-offset:2px}
.remember-hint{margin:4px 0 0 32px;font-size:13px;color:#5b6b82}
.error{margin:10px 0 0;padding:10px 12px;border-radius:8px;background:#fdecee;color:#8f101a;font-size:15px;font-weight:600}
button{display:block;width:100%;min-height:48px;margin-top:18px;border:0;border-radius:8px;background:#234c9f;color:#fff;font-size:17px;font-weight:700;cursor:pointer}
button:hover{background:#1b3c80}
button:focus-visible{outline:3px solid #f2b705;outline-offset:2px}
</style>
</head>
<body>
<main>
<div class="mark" aria-hidden="true"><span class="word"><span class="pa">PA</span><span class="joe">JOE</span><span class="com">.com</span></span><span class="sub">PUBLIC ADJUSTERS</span></div>
<p class="lock"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 1a5 5 0 0 0-5 5v4H5a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V11a1 1 0 0 0-1-1h-2V6a5 5 0 0 0-5-5Zm-3 9V6a3 3 0 0 1 6 0v4H9Z"/></svg>Protected document</p>
<h1>PAJOE Field Agreements</h1>
<p class="intro">Enter the password to open the agreements.</p>
<form method="post" action="${FILE_PREFIX}">
<label for="password">Password</label>
<input id="password" name="password" type="password" autocomplete="current-password" autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="128" required autofocus${described}>
${error}
<label class="remember" for="remember"><input id="remember" name="remember" type="checkbox" aria-describedby="remember-hint"${remembered ? " checked" : ""}>Remember me for 30 days</label>
<p class="remember-hint" id="remember-hint">Keeps this browser unlocked. Use only on a device you trust.</p>
<button type="submit">Unlock</button>
</form>
</main>
</body>
</html>
`;
  return new Response(html, { status, headers: responseHeaders });
}

// "Lock agreements": a same-origin JSON POST of {} that expires the session cookie
// (short or remembered). Needs no valid session, so an expired browser can still lock.
async function lockSession(request: Request, responseHeaders: Headers): Promise<Response> {
  if (!sameOriginPost(request)) return new Response('{"error":"forbidden"}', { status: 403, headers: responseHeaders });
  const text = await readBoundedBody(request, "application/json", MAX_SMALL_BYTES);
  let body: unknown;
  try {
    body = text === null ? undefined : JSON.parse(text);
  } catch {
    body = undefined;
  }
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 0) {
    return new Response('{"error":"invalid_request"}', { status: 400, headers: responseHeaders });
  }
  responseHeaders.append("Set-Cookie", sessionCookie("", 0));
  return new Response('{"ok":true}', { status: 200, headers: responseHeaders });
}

function unavailable(responseHeaders: Headers, head: boolean): Response {
  responseHeaders.set("Content-Type", "text/plain; charset=utf-8");
  return new Response(head ? null : "PAJOE Field Agreements is temporarily unavailable.", { status: 503, headers: responseHeaders });
}

export async function serveFieldAgreements(
  request: Request,
  verifier: string,
  signingSecret: string | undefined,
  env: SigningEnv = () => undefined,
  fetchImpl?: typeof fetch,
  store?: SendStore,
  draftStore?: DraftStore,
): Promise<Response> {
  const path = new URL(request.url).pathname;
  const method = request.method;
  const head = method === "HEAD";
  const isGate = path === FILE_PREFIX || path === FILE_PREFIX + "index.html";

  if (path === AGREEMENTS_ROOT) {
    const responseHeaders = headers();
    if (!head && method !== "GET") {
      responseHeaders.set("Allow", "GET, HEAD");
      return new Response(null, { status: 405, headers: responseHeaders });
    }
    responseHeaders.set("Location", FILE_PREFIX);
    return new Response(null, { status: 307, headers: responseHeaders });
  }

  if (method === "POST" && path === FILE_PREFIX) {
    const responseHeaders = headers("same-origin");
    if (!signingSecret || signingSecret.length < 32 || !/^[a-f0-9]{64}$/.test(verifier)) return unavailable(responseHeaders, false);
    if (!sameOriginPost(request)) {
      responseHeaders.set("Content-Type", "text/plain; charset=utf-8");
      return new Response("Forbidden.", { status: 403, headers: responseHeaders });
    }
    const body = await readBoundedForm(request);
    const form = body === null ? null : parseUnlockForm(body);
    if (form === null) return unlockPage(responseHeaders, 400, false, MALFORMED_MESSAGE);
    if (!(await passwordMatches(form.password, verifier))) {
      return unlockPage(responseHeaders, 403, false, INCORRECT_MESSAGE, form.remember);
    }
    const token = await createSessionToken(signingSecret, verifier, Date.now(), form.remember);
    responseHeaders.append("Set-Cookie", sessionCookie(token, form.remember ? REMEMBER_SECONDS : SESSION_SECONDS));
    responseHeaders.set("Location", FILE_PREFIX);
    return new Response(null, { status: 303, headers: responseHeaders });
  }

  if (path.startsWith(API_PREFIX)) {
    const responseHeaders = headers("same-origin");
    responseHeaders.set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
    const action = path.slice(API_PREFIX.length);
    if (!Object.hasOwn(API_ACTIONS, action)) return new Response(null, { status: 404, headers: responseHeaders });
    if (method !== "POST") {
      responseHeaders.set("Allow", "POST");
      return new Response(null, { status: 405, headers: responseHeaders });
    }
    responseHeaders.set("Content-Type", "application/json; charset=utf-8");
    if (action === "session/lock") return lockSession(request, responseHeaders);
    if (!signingSecret || signingSecret.length < 32) return new Response('{"error":"unavailable"}', { status: 503, headers: responseHeaders });
    if (!sameOriginPost(request)) return new Response('{"error":"forbidden"}', { status: 403, headers: responseHeaders });
    if (!(await hasValidSession(request, signingSecret, verifier))) return new Response('{"error":"forbidden"}', { status: 403, headers: responseHeaders });
    const text = await readBoundedBody(request, "application/json", API_ACTIONS[action]!);
    let body: unknown;
    try {
      body = text === null ? undefined : JSON.parse(text);
    } catch {
      body = undefined;
    }
    if (body === undefined) return new Response('{"error":"invalid_request"}', { status: 400, headers: responseHeaders });
    if (action === "export/pdf") return handleExportPdf(body, responseHeaders);
    // Rough-estimate wording library: its own store, never the signing reservation table.
    if (action.startsWith("drafts/")) return handleDraftsApi(action.slice("drafts/".length), body, draftStore ?? defaultDraftStore, responseHeaders);
    return handleSigningApi(action.slice("signing/".length), body, { env, fetch: fetchImpl, origin: new URL(request.url).origin, store }, responseHeaders);
  }

  if (!head && method !== "GET") {
    const responseHeaders = headers();
    responseHeaders.set("Allow", path === FILE_PREFIX ? "GET, HEAD, POST" : "GET, HEAD");
    return new Response(null, { status: 405, headers: responseHeaders });
  }

  // Fail closed: without the server-only signing secret no session can be checked.
  if (!signingSecret || signingSecret.length < 32) return unavailable(headers(), head);

  if (!(await hasValidSession(request, signingSecret, verifier))) {
    if (isGate) return unlockPage(headers("same-origin"), 200, head);
    const responseHeaders = headers();
    responseHeaders.set("Content-Type", "text/plain; charset=utf-8");
    return new Response(head ? null : "Forbidden.", { status: 403, headers: responseHeaders });
  }

  const responseHeaders = headers();
  const name = path.slice(FILE_PREFIX.length) || "index.html";
  const extension = name.slice(name.lastIndexOf(".") + 1);
  // Builder text files come from the maintained private source; template images stay
  // the exact original bytes from the embedded asset module.
  const text = Object.hasOwn(builderFiles, name) ? builderFiles[name]! : null;
  if (text === null && (extension !== "png" || !hasTemplateImage(name))) {
    return new Response(null, { status: 404, headers: responseHeaders });
  }
  responseHeaders.set("Content-Type", contentTypes[extension]!);
  if (head) return new Response(null, { headers: responseHeaders });
  if (text === null) {
    const bytes = templateImage(name)! as Uint8Array<ArrayBuffer>;
    return new Response(bytes, { headers: responseHeaders });
  }
  if (name !== "index.html") return new Response(text, { headers: responseHeaders });

  // Nonce only the builder's own scripts. The form holds claim details, so the page must
  // not run injected analytics; its only permitted connections are its own private API (signing, PDF export, rough drafts, lock).
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24))));
  responseHeaders.set("Content-Security-Policy", [
    "default-src 'none'", `script-src 'nonce-${nonce}'`, "style-src 'self' 'unsafe-inline'",
    "img-src 'self'", `connect-src ${new URL(request.url).origin}${API_PREFIX}`, "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
  ].join("; "));
  const allowed = new Set<string>(builderScripts);
  const document = text.replace(/<script defer src="([a-z0-9-]+\.js)">/g,
    (match, src: string) => (allowed.has(src) ? `<script defer nonce="${nonce}" src="${src}">` : match));
  return new Response(document, { headers: responseHeaders });
}


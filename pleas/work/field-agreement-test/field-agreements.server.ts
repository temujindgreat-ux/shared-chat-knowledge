import { agreementFileIndex, agreementFiles } from "./field-agreements-files.server.ts";

const AGREEMENTS_ROOT = "/field-agreements";
const FILE_PREFIX = AGREEMENTS_ROOT + "/";
const AUTHENTICATION_REALM = 'Basic realm="PAJOE Field Agreements", charset="UTF-8"';
const PASSWORD_CONTEXT = "pajoe-field-agreements/v1:";
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

const contentTypes: Readonly<Record<string, string>> = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  png: "image/png",
};

function headers() {
  return new Headers({
    "Cache-Control": "private, no-store, max-age=0",
    "X-Robots-Tag": "noindex, nofollow, noarchive",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
    "X-Frame-Options": "DENY",
    Vary: "Authorization",
  });
}

export function isFieldAgreementsPath(path: string): boolean {
  return path === AGREEMENTS_ROOT || path.startsWith(FILE_PREFIX);
}

async function authorized(header: string | null, verifier: string): Promise<boolean> {
  if (!header || header.length > 200 || !/^[a-f0-9]{64}$/.test(verifier)) return false;
  const encoded = /^Basic ([A-Za-z0-9+/]+={0,2})$/i.exec(header)?.[1];
  if (!encoded) return false;
  let credentials: string;
  try {
    credentials = atob(encoded);
  } catch {
    return false;
  }
  if (!/^pajoe:[A-Za-z0-9_-]{32}$/.test(credentials)) return false;
  const password = credentials.slice("pajoe:".length);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(PASSWORD_CONTEXT + password)));
  let difference = 0;
  for (let i = 0; i < digest.length; i++) {
    difference |= digest[i] ^ Number.parseInt(verifier.slice(i * 2, i * 2 + 2), 16);
  }
  return difference === 0;
}

export async function serveFieldAgreements(request: Request, verifier: string): Promise<Response> {
  const path = new URL(request.url).pathname;
  const responseHeaders = headers();
  const head = request.method === "HEAD";
  if (!head && request.method !== "GET") {
    responseHeaders.set("Allow", "GET, HEAD");
    return new Response(null, { status: 405, headers: responseHeaders });
  }
  // Challenge on the slash URL so browsers scope Basic credentials to this folder.
  if (path === AGREEMENTS_ROOT) {
    responseHeaders.set("Location", FILE_PREFIX);
    return new Response(null, { status: 307, headers: responseHeaders });
  }
  if (!(await authorized(request.headers.get("Authorization"), verifier))) {
    responseHeaders.set("WWW-Authenticate", AUTHENTICATION_REALM);
    responseHeaders.set("Content-Type", "text/plain; charset=utf-8");
    return new Response(head ? null : "PAJOE Field Agreements requires a password.", {
      status: 401,
      headers: responseHeaders,
    });
  }

  const name = path.slice(FILE_PREFIX.length) || "index.html";
  if (!Object.hasOwn(agreementFileIndex, name)) {
    return new Response(null, { status: 404, headers: responseHeaders });
  }
  const file = agreementFiles[agreementFileIndex[name]];
  const extension = name.slice(name.lastIndexOf(".") + 1);
  responseHeaders.set("Content-Type", contentTypes[extension]);
  if (head) return new Response(null, { headers: responseHeaders });
  const bytes = Uint8Array.from(atob(file), (ch) => ch.charCodeAt(0));
  if (name !== "index.html") return new Response(bytes, { headers: responseHeaders });

  // Use a nonce on the three original scripts only. The form holds claim details,
  // so the page must not run injected analytics or send browser data to a service.
  const nonce = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24))));
  responseHeaders.set("Content-Security-Policy", [
    "default-src 'none'", `script-src 'nonce-${nonce}'`, "style-src 'self' 'unsafe-inline'",
    "img-src 'self'", "connect-src 'none'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
  ].join("; "));
  const document = decoder.decode(bytes).replace(/<script defer src="(fields\.js|agreement-fields\.js|app\.js)">/g,
    (_match, src: string) => `<script defer nonce="${nonce}" src="${src}">`);
  return new Response(document, { headers: responseHeaders });
}

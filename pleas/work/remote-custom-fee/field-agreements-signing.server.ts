// Server-only BoldSign integration and PDF export for the private Field Agreements builder.
// Called only from field-agreements.server.ts after the session and same-origin checks.
// Credentials come from server env (BOLDSIGN_API_KEY, optional BOLDSIGN_REGION); without a
// key, signing answers "not_configured" while PDF export keeps working.
//
// Every send is reserved first in the private field_agreement_signing_requests table, keyed
// by agreement + draft + version, so concurrent workers can never send one version twice.
// Ambiguous provider outcomes are kept "uncertain" and reconciled through the request's
// BoldSign label — never by sending again.
import { CURRENT_TEMPLATES, LEGACY_EXPORT_TEMPLATES, SIGNER_ROLES, TEMPLATE_VERSIONS, templatePages, validFeePercent, type SignerRole } from "./field-agreements-templates.server";

// Templates with an editable fee must carry exactly one valid reviewed fee in their own box,
// so a missing or malformed rate can never print, export or reach a provider reservation.
export function checkFee(templateId: string | undefined, overlays: PdfLine[]): boolean {
  const fee = templateId ? TEMPLATE_VERSIONS[templateId]?.fee : undefined;
  if (!fee) return true;
  const boxes = overlays.filter((o) => o.page === fee.page && o.rect.every((v, i) => v === fee.rect[i]));
  if (boxes.length !== 1) return false;
  const lines = boxes[0]!.lines;
  return lines.length === 1 && validFeePercent(lines[0], fee.max);
}
import { buildAgreementPdf, validateOverlays, winAnsiBytes, type PdfLine } from "./field-agreements-pdf.server";

export type SigningEnv = (name: string) => string | undefined;
export type SendState = "reserved" | "accepted" | "sent" | "uncertain" | "rejected";
export type StoredSnapshot = {
  agreement: string;
  draftId: string;
  version: number;
  mode: "email" | "onsite";
  // Template version the reviewed overlays were laid out on. Absent only on rows reserved
  // before template versions existed (legacy: insured-only signers, no roles).
  template?: string;
  signers: { name: string; email: string; role?: SignerRole }[];
  overlays: PdfLine[];
};
export type SendRow = {
  id: string;
  agreement: string;
  draft_id: string;
  version: number;
  mode: "email" | "onsite";
  snapshot_hash: string;
  snapshot: StoredSnapshot;
  label: string;
  state: SendState;
  document_id: string | null;
  provider_status: string | null;
  last_error: string | null;
  attempts: number;
  updated_at: string;
};
export type NewSendRow = Pick<SendRow, "agreement" | "draft_id" | "version" | "mode" | "snapshot_hash" | "snapshot" | "label">;
export type SendKey = { agreement: string; draft_id: string; version: number };
export type SendPatch = Partial<Pick<SendRow, "state" | "document_id" | "provider_status" | "last_error" | "attempts">>;

// Persistence for send reservations. reserve() must be atomic on the unique version key;
// transition() is a compare-and-set on the current state (and updated_at when given).
export interface SendStore {
  reserve(row: NewSendRow): Promise<{ inserted: boolean; row: SendRow }>;
  get(key: SendKey): Promise<SendRow | null>;
  transition(id: string, from: SendState, patch: SendPatch, updatedAt?: string): Promise<SendRow | null>;
}
export type SigningDeps = { env: SigningEnv; fetch?: typeof fetch | undefined; origin: string; store?: SendStore | undefined; now?: () => number };

const REGIONS: Readonly<Record<string, string>> = {
  us: "https://api.boldsign.com",
  eu: "https://api-eu.boldsign.com",
  ca: "https://api-ca.boldsign.com",
  au: "https://api-au.boldsign.com",
};
const AGREEMENTS: Readonly<Record<string, { name: string; directory: string; file: string }>> = {
  supplemental: { name: "Standard 20%", directory: "pages", file: "Standard-20" },
  isaias: { name: "Hurricane Isaias Emergency 10%", directory: "pages/isaias", file: "Hurricane-Isaias-Emergency-10" },
  ale: { name: "ALE (Additional Living Expense)", directory: "pages/ale", file: "ALE" },
  flood: { name: "Flood 20%", directory: "pages/v2026-11-24/flood", file: "Flood-20" },
  custom: { name: "Custom fee", directory: "pages/vstandard-custom-2026-11-24", file: "Custom-Fee" },
};
export const MAX_SEND_BYTES = 96 * 1024;
export const MAX_SMALL_BYTES = 1024;
const ID_RE = /^[A-Za-z0-9-]{8,64}$/;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,63}$/;
const STALE_RESERVATION_MS = 2 * 60 * 1000;
// Provider statuses that prove BoldSign actually sent the document.
const SENT_STATUSES = new Set(["InProgress", "WaitingForOthers", "NeedsAttention", "Completed", "Declined", "Expired", "Revoked"]);

// Signer boxes are role-based and per template version (field-agreements-templates.server.ts),
// measured in PDF points (612 x 792, top-left origin). BoldSign bounds are pixels at 96 DPI,
// so they are scaled by 96/72 when sent.
export const PX_PER_PT = 96 / 72;
const px = (pt: number) => Math.round(pt * PX_PER_PT * 100) / 100;

export function signingConfig(env: SigningEnv): { configured: boolean; region: string; base?: string; key?: string } {
  const key = env("BOLDSIGN_API_KEY")?.trim();
  const region = env("BOLDSIGN_REGION")?.trim().toLowerCase() || "us";
  const base = REGIONS[region];
  if (!key || key.length < 16 || !base) return { configured: false, region: base ? region : "invalid" };
  return { configured: true, region, base, key };
}

function json(status: number, body: unknown, headers: Headers): Response {
  headers.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(body), { status, headers });
}
function fail(status: number, error: string, headers: Headers, extra: Record<string, unknown> = {}): Response {
  return json(status, { error, ...extra }, headers);
}
// Fixed codes only — never names, emails, document contents, keys or provider bodies.
function logFailure(stage: string, code: string | number) {
  console.warn(`[field-agreements-signing] ${stage} failed code=${code}`);
}

export function canonicalSnapshot(s: StoredSnapshot): string {
  if (s.template !== undefined) {
    return JSON.stringify({
      agreement: s.agreement, draftId: s.draftId, version: s.version, mode: s.mode, template: s.template,
      signers: s.signers.map((x) => ({ role: x.role, name: x.name, email: x.email })),
      overlays: s.overlays.map((o) => ({ page: o.page, rect: o.rect, lines: o.lines, size: o.size, lh: o.lh, align: o.align })),
    });
  }
  // Legacy rows (no template version) keep their original canonical form and hash.
  return JSON.stringify({
    agreement: s.agreement, draftId: s.draftId, version: s.version, mode: s.mode,
    signers: s.signers.map((x) => ({ name: x.name, email: x.email })),
    overlays: s.overlays.map((o) => ({ page: o.page, rect: o.rect, lines: o.lines, size: o.size, lh: o.lh, align: o.align })),
  });
}

async function sha256Hex(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const isNum = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;

// stale: the request names no template (legacy builder) or not the agreement's current
// version. Such requests may only look up an existing reservation; they are never sent.
type Validated = StoredSnapshot & { snapshotHash: string; stale: boolean };
export function validateSnapshot(input: unknown): Validated | { error: string } {
  if (!input || typeof input !== "object") return { error: "invalid_request" };
  const s = input as { [key: string]: unknown; agreement?: unknown; draftId?: unknown; version?: unknown; mode?: unknown; snapshotHash?: unknown; signers?: unknown; overlays?: unknown; template?: unknown };
  const allowed = new Set(["agreement", "draftId", "version", "mode", "signers", "overlays", "snapshotHash", "template"]);
  if (Object.keys(s).some((k) => !allowed.has(k))) return { error: "invalid_request" };
  if (typeof s.agreement !== "string" || !Object.hasOwn(AGREEMENTS, s.agreement)) return { error: "invalid_request" };
  if (typeof s.draftId !== "string" || !ID_RE.test(s.draftId)) return { error: "invalid_request" };
  if (!Number.isInteger(s.version) || !isNum(s.version, 1, 999)) return { error: "invalid_request" };
  if (s.mode !== "email" && s.mode !== "onsite") return { error: "invalid_request" };
  if (typeof s.snapshotHash !== "string" || !/^[a-f0-9]{64}$/.test(s.snapshotHash)) return { error: "invalid_request" };
  const legacy = s.template === undefined;
  let template: string | undefined;
  if (!legacy) {
    if (typeof s.template !== "string" || !Object.hasOwn(TEMPLATE_VERSIONS, s.template)) return { error: "template_outdated" };
    if (TEMPLATE_VERSIONS[s.template]!.agreement !== s.agreement) return { error: "invalid_request" };
    template = s.template;
  }
  const stale = legacy || template !== CURRENT_TEMPLATES[s.agreement];
  const maxSigners = legacy ? 2 : 4;
  if (!Array.isArray(s.signers) || s.signers.length < 1 || s.signers.length > maxSigners) return { error: "invalid_request" };
  const signers: { name: string; email: string; role?: SignerRole }[] = [];
  let lastRole = -1;
  const emails = new Set<string>();
  for (const raw of s.signers as unknown[]) {
    const signer = raw as { name?: unknown; email?: unknown; role?: unknown };
    if (!signer || typeof signer.name !== "string" || typeof signer.email !== "string") return { error: "invalid_request" };
    if (Object.keys(signer).some((k) => !["name", "email", ...(legacy ? [] : ["role"])].includes(k))) return { error: "invalid_request" };
    const name = signer.name.trim();
    const email = signer.email.trim();
    if (!name || name.length > 120 || !EMAIL_RE.test(email) || email.length > 254) return { error: "invalid_request" };
    if (!winAnsiBytes(name)) return { error: "unsupported_characters" };
    if (legacy) { signers.push({ name, email }); continue; }
    // Roles appear once each, in packet order: first insured, second insured, adjuster, apprentice.
    const roleIndex = SIGNER_ROLES.indexOf(signer.role as SignerRole);
    if (roleIndex <= lastRole) return { error: "invalid_request" };
    lastRole = roleIndex;
    if (emails.has(email.toLowerCase())) return { error: "duplicate_signer_email" };
    emails.add(email.toLowerCase());
    signers.push({ role: SIGNER_ROLES[roleIndex]!, name, email });
  }
  if (!legacy) {
    const roles = signers.map((x) => x.role);
    if (roles[0] !== "insured1" || !roles.includes("adjuster")) return { error: "invalid_request" };
  }
  const pages = template ? TEMPLATE_VERSIONS[template]!.pages : 9;
  const overlays = validateOverlays(s.overlays, pages, template ? TEMPLATE_VERSIONS[template]!.fee : undefined);
  if (!Array.isArray(overlays)) return overlays;
  if (!checkFee(template, overlays)) return { error: "invalid_fee" };
  return {
    agreement: s.agreement, draftId: s.draftId, version: s.version as number, mode: s.mode,
    ...(template !== undefined ? { template } : {}), signers, overlays, snapshotHash: s.snapshotHash, stale,
  };
}

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function idempotencyLabel(s: { agreement: string; draftId: string; version: number }): Promise<string> {
  return sha256Hex(`pajoe-field-agreements/sign/v2|${s.agreement}|${s.draftId}|${s.version}`).then((h) => "pajoe-fa-" + h.slice(0, 40));
}

export function boldSignSendBody(s: StoredSnapshot, label: string, pdf: Uint8Array) {
  const name = AGREEMENTS[s.agreement]!.name;
  const onsite = s.mode === "onsite";
  const template = s.template ? TEMPLATE_VERSIONS[s.template] : undefined;
  if (!template || !template.signerFields) throw new Error("template_outdated");
  const fields = template.signerFields;
  return {
    Title: `PAJOE ${name} agreement v${s.version}`,
    Message: "Please review and sign your PAJOE Public Adjusters agreement.",
    Signers: s.signers.map((signer, index) => {
      const role = signer.role!;
      const count: Record<string, number> = {};
      return {
        Name: signer.name,
        EmailAddress: signer.email,
        SignerType: "Signer",
        SignerOrder: index + 1,
        // Each signer gets only the boxes of their own role.
        FormFields: fields[role].map((box) => {
          const kind = box.type === "Signature" ? "sign" : box.type === "Initial" ? "initial" : "date";
          const key = `${kind}_p${box.page}`;
          count[key] = (count[key] ?? 0) + 1;
          return {
            Id: `${role}_${key}${count[key]! > 1 ? "_" + count[key] : ""}`,
            FieldType: box.type,
            PageNumber: box.page,
            Bounds: { X: px(box.x), Y: px(box.y), Width: px(box.w), Height: px(box.h) },
            IsRequired: box.type !== "DateSigned",
            ...(box.type === "DateSigned" ? { DateFormat: "MM/dd/yyyy" } : {}),
          };
        }),
      };
    }),
    Files: [`data:application/pdf;base64,${base64(pdf)}`],
    EnableEmbeddedSigning: onsite,
    DisableEmails: onsite,
    EnableSigningOrder: false,
    Labels: [label],
    MetaData: { agreement: s.agreement, version: String(s.version), template: s.template! },
  };
}

type Conn = { base: string; key: string };
async function provider(deps: SigningDeps, cfg: Conn, path: string, init: RequestInit = {}) {
  const doFetch = deps.fetch ?? fetch;
  return doFetch(cfg.base + path, {
    ...init,
    headers: { "X-API-KEY": cfg.key, Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}) },
    signal: AbortSignal.timeout(25_000),
  });
}

// Definite rejections: the provider refused the request, so nothing was created.
// 408, 5xx, network errors and 2xx bodies without a document ID are ambiguous.
const definitelyRejected = (status: number) => status >= 400 && status < 500 && status !== 408;

async function sendToProvider(deps: SigningDeps, cfg: Conn, row: SendRow, store: SendStore): Promise<SendRow> {
  let patch: SendPatch;
  try {
    const pdf = buildAgreementPdf(templatePages(row.snapshot.template!), row.snapshot.overlays);
    const response = await provider(deps, cfg, "/v1/document/send", { method: "POST", body: JSON.stringify(boldSignSendBody(row.snapshot, row.label, pdf)) });
    if (response.ok) {
      const body = (await response.json().catch(() => ({}))) as { documentId?: unknown };
      if (typeof body.documentId === "string" && ID_RE.test(body.documentId)) patch = { state: "accepted", document_id: body.documentId, last_error: null };
      else {
        logFailure("send", "no_document_id");
        patch = { state: "uncertain", last_error: "no_document_id" };
      }
    } else if (definitelyRejected(response.status)) {
      logFailure("send", response.status);
      patch = { state: "rejected", last_error: `provider_${response.status}` };
    } else {
      logFailure("send", response.status);
      patch = { state: "uncertain", last_error: `provider_${response.status}` };
    }
  } catch {
    logFailure("send", "unreachable");
    patch = { state: "uncertain", last_error: "unreachable" };
  }
  // If this write fails the row stays "reserved"; once stale it becomes uncertain and is
  // reconciled by label, so an accepted document is never sent again.
  const saved = await store.transition(row.id, "reserved", patch).catch(() => null);
  return saved ?? { ...row, ...patch };
}

// Look the request up by its unique BoldSign label. Only a found document changes state;
// a lookup failure or an empty result never authorises another send.
async function reconcile(deps: SigningDeps, cfg: Conn, row: SendRow, store: SendStore): Promise<SendRow> {
  try {
    const response = await provider(deps, cfg, `/v1/document/list?Page=1&PageSize=5&Labels=${encodeURIComponent(row.label)}`);
    if (!response.ok) {
      logFailure("reconcile", response.status);
      return row;
    }
    const body = (await response.json().catch(() => ({}))) as { result?: { documentId?: unknown; labels?: unknown }[] };
    const found = (body.result ?? []).find((d) => typeof d.documentId === "string" && ID_RE.test(d.documentId)
      && (!Array.isArray(d.labels) || d.labels.includes(row.label)));
    if (!found) return row;
    const saved = await store.transition(row.id, "uncertain", { state: "accepted", document_id: found.documentId as string, last_error: null }).catch(() => null);
    return saved ?? (await store.get(row).catch(() => null)) ?? row;
  } catch {
    logFailure("reconcile", "unreachable");
    return row;
  }
}

async function expireStaleReservation(row: SendRow, store: SendStore, now: number): Promise<SendRow> {
  if (row.state !== "reserved" || now - Date.parse(row.updated_at) < STALE_RESERVATION_MS) return row;
  const moved = await store.transition(row.id, "reserved", { state: "uncertain", last_error: "stale_reservation" }, row.updated_at).catch(() => null);
  return moved ?? (await store.get(row).catch(() => null)) ?? row;
}

async function refreshStatus(deps: SigningDeps, cfg: Conn, row: SendRow, store: SendStore): Promise<{ row: SendRow; pending: boolean }> {
  if (!row.document_id || (row.state !== "accepted" && row.state !== "sent")) return { row, pending: false };
  try {
    const response = await provider(deps, cfg, `/v1/document/properties?documentId=${encodeURIComponent(row.document_id)}`);
    if (!response.ok) {
      logFailure("status", response.status);
      // BoldSign answers 400/403 for a few seconds while it is still processing a new document.
      return { row, pending: true };
    }
    const data = (await response.json().catch(() => ({}))) as { status?: unknown; labels?: unknown };
    if (typeof data.status !== "string") return { row, pending: true };
    if (Array.isArray(data.labels) && !data.labels.includes(row.label)) {
      logFailure("status", "label_mismatch");
      return { row, pending: true };
    }
    const status = data.status.slice(0, 40);
    let patch: SendPatch = { provider_status: status };
    if (SENT_STATUSES.has(status)) patch = { ...patch, state: "sent" };
    else if (status === "SendFailed") patch = { ...patch, state: "rejected", last_error: "provider_send_failed" };
    const saved = await store.transition(row.id, row.state, patch).catch(() => null);
    return { row: saved ?? { ...row, ...patch }, pending: false };
  } catch {
    logFailure("status", "unreachable");
    return { row, pending: true };
  }
}

async function embeddedLink(deps: SigningDeps, cfg: Conn, row: SendRow, signerIndex: number) {
  const signer = row.snapshot.signers[signerIndex];
  if (!signer || !row.document_id) return { error: "link_not_ready" };
  const query = new URLSearchParams({ documentId: row.document_id, signerEmail: signer.email, redirectUrl: `${deps.origin}/field-agreements/` });
  try {
    const response = await provider(deps, cfg, `/v1/document/getEmbeddedSignLink?${query}`);
    if (!response.ok) {
      logFailure("link", response.status);
      return { error: "link_not_ready" };
    }
    const body = (await response.json().catch(() => ({}))) as { signLink?: unknown };
    if (typeof body.signLink !== "string" || !/^https:\/\/[a-z0-9.-]+\.boldsign\.com\//i.test(body.signLink)) return { error: "link_not_ready" };
    return { signLink: body.signLink };
  } catch {
    logFailure("link", "unreachable");
    return { error: "link_not_ready" };
  }
}

function describe(row: SendRow, extra: Record<string, unknown> = {}) {
  return {
    state: row.state, agreement: row.agreement, draftId: row.draft_id, version: row.version, mode: row.mode,
    template: row.snapshot.template ?? "", signers: row.snapshot.signers.length,
    documentId: row.document_id ?? "", providerStatus: row.provider_status ?? "",
    retryable: row.state === "rejected", ...extra,
  };
}

function readKey(body: unknown): (SendKey & { signer: number }) | null {
  if (!body || typeof body !== "object") return null;
  const b = body as { agreement?: unknown; draftId?: unknown; version?: unknown; signer?: unknown };
  if (Object.keys(b).some((k) => !["agreement", "draftId", "version", "signer"].includes(k))) return null;
  if (typeof b.agreement !== "string" || !Object.hasOwn(AGREEMENTS, b.agreement)) return null;
  if (typeof b.draftId !== "string" || !ID_RE.test(b.draftId)) return null;
  if (!Number.isInteger(b.version) || !isNum(b.version, 1, 999)) return null;
  const signer = b.signer === undefined ? 0 : b.signer;
  if (!Number.isInteger(signer) || !isNum(signer, 0, 3)) return null;
  return { agreement: b.agreement, draft_id: b.draftId, version: b.version as number, signer: signer as number };
}

let defaultStore: SendStore | undefined;
async function storeFor(deps: SigningDeps): Promise<SendStore> {
  if (deps.store) return deps.store;
  if (!defaultStore) defaultStore = await supabaseSendStore();
  return defaultStore;
}

export async function handleSigningApi(action: string, body: unknown, deps: SigningDeps, headers: Headers): Promise<Response> {
  const cfg = signingConfig(deps.env);
  if (action === "config") return json(200, { configured: cfg.configured, region: cfg.region }, headers);
  if (!cfg.configured) return fail(503, "not_configured", headers);
  const conn = { base: cfg.base!, key: cfg.key! };
  const now = deps.now ?? Date.now;
  let store: SendStore;
  try {
    store = await storeFor(deps);
  } catch {
    logFailure("store", "unavailable");
    return fail(503, "store_unavailable", headers);
  }

  if (action === "send") {
    const snapshot = validateSnapshot(body);
    if ("error" in snapshot) {
      const status = snapshot.error === "invalid_request" ? 400 : snapshot.error === "template_outdated" ? 409 : 422;
      return fail(status, snapshot.error, headers);
    }
    const { snapshotHash, stale, ...frozen } = snapshot;
    if ((await sha256Hex(canonicalSnapshot(frozen))) !== snapshotHash) return fail(400, "invalid_request", headers);
    if (stale) {
      // Outdated template (or a builder tab from before versions existed): never sent. An
      // identical, already reserved request is still reported, reconciled only by label.
      let existing: SendRow | null;
      try {
        existing = await store.get({ agreement: frozen.agreement, draft_id: frozen.draftId, version: frozen.version });
      } catch {
        logFailure("lookup", "store_error");
        return fail(503, "store_unavailable", headers);
      }
      if (!existing || existing.snapshot_hash !== snapshotHash || existing.mode !== frozen.mode || existing.state === "rejected") {
        return fail(409, "template_outdated", headers, { current: CURRENT_TEMPLATES[frozen.agreement] });
      }
      let row = await expireStaleReservation(existing, store, now());
      if (row.state === "uncertain") row = await reconcile(deps, conn, row, store);
      return json(row.state === "accepted" || row.state === "sent" ? 200 : 202, describe(row, { duplicate: true }), headers);
    }
    const label = await idempotencyLabel(frozen);
    let reservation: { inserted: boolean; row: SendRow };
    try {
      reservation = await store.reserve({
        agreement: frozen.agreement, draft_id: frozen.draftId, version: frozen.version, mode: frozen.mode,
        snapshot_hash: snapshotHash, snapshot: frozen, label,
      });
    } catch {
      logFailure("reserve", "store_error");
      return fail(503, "store_unavailable", headers);
    }
    let row = reservation.row;
    if (!reservation.inserted) {
      if (row.snapshot_hash !== snapshotHash || row.mode !== frozen.mode) return fail(409, "version_conflict", headers, describe(row));
      if (row.state === "rejected") {
        // Definite rejection: exactly one caller may take the retry.
        const won = await store.transition(row.id, "rejected", { state: "reserved", attempts: row.attempts + 1, last_error: null }).catch(() => null);
        if (!won) return json(202, describe((await store.get(row).catch(() => null)) ?? row), headers);
        row = won;
      } else {
        row = await expireStaleReservation(row, store, now());
        if (row.state === "uncertain") row = await reconcile(deps, conn, row, store);
        return json(row.state === "accepted" || row.state === "sent" ? 200 : 202, describe(row, { duplicate: true }), headers);
      }
    }
    row = await sendToProvider(deps, conn, row, store);
    if (row.state === "rejected") return fail(502, "provider_rejected", headers, describe(row));
    if (row.state !== "accepted") return json(202, describe(row), headers);
    let signLink = "";
    if (row.mode === "onsite") {
      const link = await embeddedLink(deps, conn, row, 0);
      if ("signLink" in link) signLink = link.signLink!;
    }
    return json(200, describe(row, { signLink }), headers);
  }

  const key = readKey(body);
  if (!key) return fail(400, "invalid_request", headers);
  let row: SendRow | null;
  try {
    row = await store.get(key);
  } catch {
    logFailure("lookup", "store_error");
    return fail(503, "store_unavailable", headers);
  }
  // Only requests this builder reserved can be inspected or opened.
  if (!row) return fail(404, "not_found", headers);

  if (action === "status") {
    row = await expireStaleReservation(row, store, now());
    if (row.state === "uncertain") row = await reconcile(deps, conn, row, store);
    const refreshed = await refreshStatus(deps, conn, row, store);
    return json(200, describe(refreshed.row, { pending: refreshed.pending }), headers);
  }
  if (action === "link") {
    if (row.mode !== "onsite") return fail(400, "invalid_request", headers);
    if (!row.document_id || (row.state !== "accepted" && row.state !== "sent")) return json(202, describe(row, { error: "link_not_ready" }), headers);
    const link = await embeddedLink(deps, conn, row, key.signer);
    if ("signLink" in link) return json(200, describe(row, { signLink: link.signLink }), headers);
    return json(202, describe(row, { error: "link_not_ready", retryable: true }), headers);
  }
  return fail(404, "not_found", headers);
}

// Clean reviewed copy of one agreement on the template version it was laid out on. Builder
// tabs opened before template versions existed send no template and get their legacy pages.
export async function handleExportPdf(body: unknown, headers: Headers): Promise<Response> {
  if (!body || typeof body !== "object") return fail(400, "invalid_request", headers);
  const b = body as { agreement?: unknown; overlays?: unknown; template?: unknown };
  if (Object.keys(b).some((k) => k !== "agreement" && k !== "overlays" && k !== "template")) return fail(400, "invalid_request", headers);
  if (typeof b.agreement !== "string" || !Object.hasOwn(AGREEMENTS, b.agreement)) return fail(400, "invalid_request", headers);
  const templateId = b.template === undefined ? LEGACY_EXPORT_TEMPLATES[b.agreement] : b.template;
  if (typeof templateId !== "string" || !Object.hasOwn(TEMPLATE_VERSIONS, templateId) || TEMPLATE_VERSIONS[templateId]!.agreement !== b.agreement) {
    return fail(400, "invalid_request", headers);
  }
  const overlays = validateOverlays(b.overlays, TEMPLATE_VERSIONS[templateId]!.pages, TEMPLATE_VERSIONS[templateId]!.fee);
  if (!Array.isArray(overlays)) return fail(overlays.error === "invalid_request" ? 400 : 422, overlays.error, headers);
  if (!checkFee(templateId, overlays)) return fail(422, "invalid_fee", headers);
  const pdf = buildAgreementPdf(templatePages(templateId), overlays);
  headers.set("Content-Type", "application/pdf");
  headers.set("Content-Disposition", `attachment; filename="PAJOE-${AGREEMENTS[b.agreement]!.file}-agreement.pdf"`);
  return new Response(pdf as Uint8Array<ArrayBuffer>, { status: 200, headers });
}

// ---------- database-backed store (server-only admin client, table denies public access) ----------
const TABLE = "field_agreement_signing_requests";
const COLUMNS = "id,agreement,draft_id,version,mode,snapshot_hash,snapshot,label,state,document_id,provider_status,last_error,attempts,updated_at";

export async function supabaseSendStore(): Promise<SendStore> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db = supabaseAdmin as unknown as import("@supabase/supabase-js").SupabaseClient;
  const get = async (key: SendKey): Promise<SendRow | null> => {
    const { data, error } = await db.from(TABLE).select(COLUMNS).eq("agreement", key.agreement).eq("draft_id", key.draft_id).eq("version", key.version).maybeSingle();
    if (error) throw new Error("store_error");
    return (data as SendRow | null) ?? null;
  };
  return {
    async reserve(row) {
      const { data, error } = await db.from(TABLE).insert(row).select(COLUMNS).single();
      if (!error && data) return { inserted: true, row: data as SendRow };
      if (error?.code !== "23505") throw new Error("store_error");
      const existing = await get(row);
      if (!existing) throw new Error("store_error");
      return { inserted: false, row: existing };
    },
    get,
    async transition(id, from, patch, updatedAt) {
      let query = db.from(TABLE).update(patch).eq("id", id).eq("state", from);
      if (updatedAt) query = query.eq("updated_at", updatedAt);
      const { data, error } = await query.select(COLUMNS).maybeSingle();
      if (error) throw new Error("store_error");
      return (data as SendRow | null) ?? null;
    },
  };
}


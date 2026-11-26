// Private "Rough estimate textbox draft" library for the Field Agreements builder.
// Session-checked same-origin JSON endpoints (routed by field-agreements.server.ts) over the
// service-role-only table field_agreement_rough_drafts. Records hold only a title, wording,
// kind (per-agreement working draft or shared template), version and timestamps — never client
// intake data. Writes use optimistic versions; deletes leave a tombstone so a late save from any
// device cannot recreate the entry. Kept separate from the signing reservation store.
export const MAX_DRAFT_BYTES = 16 * 1024;
export const MAX_TITLE = 120;
export const MAX_BODY = 3000;
const MAX_LIST = 200;
const AGREEMENTS = ["supplemental", "isaias", "ale", "flood"] as const;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// Printable text plus tab/newline/carriage return.
const CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const TABLE = "field_agreement_rough_drafts";
const COLUMNS = "id, kind, agreement, title, body, version, created_at, updated_at";

export type DraftKind = "working" | "template";
export type DraftRow = { id: string; kind: DraftKind; agreement: string | null; title: string; body: string; version: number; created_at: string; updated_at: string };
export type DraftSummary = Omit<DraftRow, "body">;
export interface DraftStore {
  list(): Promise<DraftSummary[]>;
  // Live (not deleted) row or null.
  get(id: string): Promise<DraftRow | null>;
  // "exists" when the id was ever used (live or deleted).
  insert(row: { id: string; kind: DraftKind; agreement: string | null; title: string; body: string }): Promise<DraftRow | "exists">;
  // Compare-and-set on version; null when missing, deleted or a newer version exists.
  update(id: string, version: number, patch: { title: string; body: string }): Promise<DraftRow | null>;
  remove(id: string, version: number): Promise<boolean>;
}

function json(status: number, body: unknown, headers: Headers): Response {
  headers.set("Content-Type", "application/json; charset=utf-8");
  return new Response(JSON.stringify(body), { status, headers });
}
const fail = (status: number, error: string, headers: Headers, extra: Record<string, unknown> = {}) => json(status, { error, ...extra }, headers);
function logFailure(stage: string, code: string) {
  console.warn(`[field-agreements-drafts] ${stage} failed code=${code}`);
}

function record(value: unknown, keys: readonly string[], optional: readonly string[] = []): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  for (const k of Object.keys(v)) if (!keys.includes(k) && !optional.includes(k)) return null;
  for (const k of keys) if (!Object.hasOwn(v, k)) return null;
  return v;
}
const isId = (v: unknown): v is string => typeof v === "string" && UUID_RE.test(v);
const isVersion = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 1_000_000;
const isText = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max && !CONTROL_RE.test(v);
const out = (r: DraftRow) => ({ id: r.id, kind: r.kind, agreement: r.agreement, title: r.title, body: r.body, version: r.version, updatedAt: r.updated_at });
const outSummary = (r: DraftSummary) => ({ id: r.id, kind: r.kind, agreement: r.agreement, title: r.title, version: r.version, updatedAt: r.updated_at });

export async function handleDraftsApi(action: string, body: unknown, store: DraftStore | (() => Promise<DraftStore>), headers: Headers): Promise<Response> {
  let s: DraftStore;
  try {
    s = typeof store === "function" ? await store() : store;
  } catch {
    logFailure("store", "unavailable");
    return fail(503, "store_unavailable", headers);
  }
  try {
    if (action === "list") {
      if (!record(body, [])) return fail(400, "invalid_request", headers);
      const rows = await s.list();
      return json(200, { items: rows.slice(0, MAX_LIST).map(outSummary) }, headers);
    }
    if (action === "get") {
      const v = record(body, ["id"]);
      if (!v || !isId(v["id"])) return fail(400, "invalid_request", headers);
      const row = await s.get(v["id"]);
      return row ? json(200, { item: out(row) }, headers) : fail(404, "not_found", headers);
    }
    if (action === "create") {
      const v = record(body, ["id", "kind", "title", "body"], ["agreement"]);
      if (!v || !isId(v["id"]) || !isText(v["title"], MAX_TITLE) || !isText(v["body"], MAX_BODY)) return fail(400, "invalid_request", headers);
      const kind = v["kind"];
      const agreement = v["agreement"];
      if (kind === "working") {
        if (typeof agreement !== "string" || !(AGREEMENTS as readonly string[]).includes(agreement)) return fail(400, "invalid_request", headers);
      } else if (kind !== "template" || agreement !== undefined) return fail(400, "invalid_request", headers);
      const row = await s.insert({ id: v["id"], kind, agreement: kind === "working" ? (agreement as string) : null, title: v["title"], body: v["body"] });
      return row === "exists" ? fail(409, "exists", headers) : json(201, { item: out(row) }, headers);
    }
    if (action === "update") {
      const v = record(body, ["id", "version", "title", "body"]);
      if (!v || !isId(v["id"]) || !isVersion(v["version"]) || !isText(v["title"], MAX_TITLE) || !isText(v["body"], MAX_BODY)) return fail(400, "invalid_request", headers);
      const row = await s.update(v["id"], v["version"], { title: v["title"], body: v["body"] });
      if (row) return json(200, { item: out(row) }, headers);
      const current = await s.get(v["id"]);
      return current ? fail(409, "conflict", headers, { current: out(current) }) : fail(404, "not_found", headers);
    }
    if (action === "delete") {
      const v = record(body, ["id", "version"]);
      if (!v || !isId(v["id"]) || !isVersion(v["version"])) return fail(400, "invalid_request", headers);
      if (await s.remove(v["id"], v["version"])) return json(200, { deleted: true }, headers);
      const current = await s.get(v["id"]);
      return current ? fail(409, "conflict", headers, { current: out(current) }) : fail(404, "not_found", headers);
    }
    return fail(404, "not_found", headers);
  } catch {
    logFailure(action, "store_error");
    return fail(503, "store_unavailable", headers);
  }
}

let defaultStore: DraftStore | null = null;
export async function defaultDraftStore(): Promise<DraftStore> {
  if (!defaultStore) defaultStore = await supabaseDraftStore();
  return defaultStore;
}
export async function supabaseDraftStore(): Promise<DraftStore> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const db = supabaseAdmin as unknown as import("@supabase/supabase-js").SupabaseClient;
  const get = async (id: string): Promise<DraftRow | null> => {
    const { data, error } = await db.from(TABLE).select(COLUMNS).eq("id", id).is("deleted_at", null).maybeSingle();
    if (error) throw new Error("store_error");
    return (data as DraftRow | null) ?? null;
  };
  return {
    async list() {
      const { data, error } = await db.from(TABLE).select("id, kind, agreement, title, version, created_at, updated_at").is("deleted_at", null).order("updated_at", { ascending: false }).limit(MAX_LIST);
      if (error) throw new Error("store_error");
      return (data ?? []) as DraftSummary[];
    },
    get,
    async insert(row) {
      const { data, error } = await db.from(TABLE).insert(row).select(COLUMNS).single();
      if (!error && data) return data as DraftRow;
      if (error?.code === "23505") return "exists";
      throw new Error("store_error");
    },
    async update(id, version, patch) {
      const { data, error } = await db.from(TABLE).update({ ...patch, version: version + 1 }).eq("id", id).eq("version", version).is("deleted_at", null).select(COLUMNS).maybeSingle();
      if (error) throw new Error("store_error");
      return (data as DraftRow | null) ?? null;
    },
    async remove(id, version) {
      const { data, error } = await db.from(TABLE).update({ deleted_at: new Date().toISOString(), title: "", body: "", version: version + 1 }).eq("id", id).eq("version", version).is("deleted_at", null).select("id").maybeSingle();
      if (error) throw new Error("store_error");
      return Boolean(data);
    },
  };
}


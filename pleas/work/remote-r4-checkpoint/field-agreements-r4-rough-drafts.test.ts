// r4 Standard/Hurricane templates and the private "Rough estimate textbox draft" library.
// Database, BoldSign and network are always mocked — no real requests, emails or rows.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { serveFieldAgreements } from "@/lib/field-agreements.server";
import { handleDraftsApi } from "@/lib/field-agreements-drafts.server";
import { CURRENT_TEMPLATES, TEMPLATE_VERSIONS, templatePages, type SignerRole } from "@/lib/field-agreements-templates.server";
import { templateR4Index } from "@/lib/field-agreements-templates-2026-11-24-r4.server";
import { boldSignSendBody, canonicalSnapshot, handleExportPdf, type StoredSnapshot } from "@/lib/field-agreements-signing.server";
import manifest from "../../editorial/field-agreements-2026-11-24-r4-manifest.json";
import modelSource from "@/lib/field-agreements-app/model.js?raw";
import fieldsSource from "@/lib/field-agreements-app/fields.js?raw";
import agreementFieldsSource from "@/lib/field-agreements-app/agreement-fields.js?raw";
import templateFieldsSource from "@/lib/field-agreements-app/templates-2026-11-24.js?raw";
import templateFieldsR2Source from "@/lib/field-agreements-app/templates-2026-11-24-r2.js?raw";
import templateFieldsR3Source from "@/lib/field-agreements-app/templates-2026-11-24-r3.js?raw";
import templateFieldsR4Source from "@/lib/field-agreements-app/templates-2026-11-24-r4.js?raw";
import roughDraftsSource from "@/lib/field-agreements-app/rough-drafts.js?raw";
import appSource from "@/lib/field-agreements-app/app.js?raw";
import indexHtml from "@/lib/field-agreements-app/index.html?raw";
import { memoryDraftStore } from "./helpers/memory-draft-store";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const sandbox: Record<string, Any> = {};
new Function("window", modelSource)(sandbox);
new Function("window", "globalThis", roughDraftsSource)(sandbox, sandbox);
const M: Any = sandbox["PajoeFieldAgreements"];
const R: Any = sandbox["PajoeRoughDrafts"];
const geo = new Function(`${templateFieldsR3Source};\n${templateFieldsR4Source};\nreturn {r3: templateFields20261124r3, r4: templateFields20261124r4};`)() as Any;
const STD = "standard-2026-11-24-r4";
const HUR = "isaias-2026-11-24-r4";
const sets: Record<string, Any> = { [STD]: geo.r4.supplemental, [HUR]: geo.r4.isaias };
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
let n = 0;
const newId = () => `draft-${String(++n).padStart(8, "0")}`;
const files = manifest.files as Record<string, { sha256: string; alias_of?: string; source: string; source_page: number }>;

describe("r4 Standard and Hurricane templates", () => {
  it("records both original sources, fees and supplied defaults", () => {
    expect(manifest.sources).toMatchObject({
      supplemental: { sha256: "5200353fe2494de16f1beec39cc2a8ac8456fc9836d6b1f44c6a2bc114bec4ae", pages: 10, fee_percent: "20", claim_defaults: {} },
      isaias: { sha256: "f55c81e2ab7368723e5ad629e23f5fc247221f99faf5c46f67dd2cfd13591e44", pages: 10, fee_percent: "10",
        claim_defaults: { "Date of Loss": "10/09/2026", "TYPE of Loss": "Hurricane Isaias Damage" } },
    });
  });
  it("serves all ten pages of each in order, byte-identical, aliasing only identical r3 pages", () => {
    for (const [id, dir] of [[STD, "standard"], [HUR, "isaias"]] as const) {
      const pages = templatePages(id);
      expect(pages).toHaveLength(10);
      pages.forEach((bytes, i) => {
        const meta = files[`pages/v2026-11-24-r4/${dir}/${i + 1}.png`]!;
        expect(sha(bytes)).toBe(meta.sha256);
        expect(meta.source_page).toBe(i + 1);
        const ref = templateR4Index[`pages/v2026-11-24-r4/${dir}/${i + 1}.png`];
        if (typeof ref === "string") expect(meta.alias_of).toBe(ref);
      });
    }
    // Contract pages 6-8 carry the different fee text, so they are never aliased across agreements.
    expect(files["pages/v2026-11-24-r4/standard/8.png"]!.sha256).not.toBe(files["pages/v2026-11-24-r4/isaias/8.png"]!.sha256);
  });
  it("makes r4 current while every earlier version stays readable", () => {
    expect(CURRENT_TEMPLATES).toEqual({ supplemental: STD, isaias: HUR, ale: "ale-2026-11-24-r3", flood: "flood-2026-11-24-r3" });
    expect(M.AGREEMENTS.supplemental.template).toBe(STD);
    expect(M.AGREEMENTS.isaias.template).toBe(HUR);
    for (const id of ["standard-v22", "isaias-v22", "standard-2026-11-24", "standard-2026-11-24-r2", "ale-2026-11-24-r3", "flood-2026-11-24-r3"])
      expect(templatePages(id)).toHaveLength(TEMPLATE_VERSIONS[id]!.pages);
    expect(M.TEMPLATES[STD]).toMatchObject({ pages: 10, sourceGeometry: true, choices: ["claimTypeTwo"] });
    expect(M.TEMPLATES["ale-2026-11-24-r3"].choices).toEqual(["claimType", "aleProperty"]);
  });
  it("aliases source names to builder keys and maps no execution date or fee", () => {
    const keys = new Set([...geo.r4.supplemental, ...geo.r4.isaias].flat().map((e: Any) => e[0]));
    for (const k of ["License No", "Apprentice Lic #", "last4", "Phone", "Year", "Roof Tarped", "Insurance Company", "Date of Loss", "Claim Address", "Mailing Address"]) expect(keys.has(k), k).toBe(true);
    for (const k of ["PA License", "Apprentice License", "Last 4 SSN", "Referral Phone", "Roof Age", "Date", "Contract Date", "PA Sign Date", "Apprentice Sign Date", "Fee Percent", "Claim Type Supplemental"]) expect(keys.has(k), k).toBe(false);
  });
  it("starts Hurricane with its supplied loss date and type, Standard blank, both editable", () => {
    const state = M.createState();
    const hur = M.ensureDraft(state, "isaias", newId);
    const std = M.ensureDraft(state, "supplemental", newId);
    expect(hur.fields).toEqual({ "Date of Loss": "2026-10-09", "TYPE of Loss": "Hurricane Isaias Damage" });
    expect(std.fields).toEqual({});
    const values = M.packetValues(state, "isaias");
    expect(values["Date of Loss"]).toBe("10/09/2026");
    hur.fields["Date of Loss"] = "2026-10-11";
    expect(M.packetValues(state, "isaias")["Date of Loss"]).toBe("10/11/2026");
    expect(M.ensureDraft(M.createState(), "isaias", newId).fields["Date of Loss"]).toBe("2026-10-09");
  });
  it("offers exactly the two printed claim-type boxes, blank until chosen and required only to send", () => {
    const state = M.createState();
    for (const agreement of ["supplemental", "isaias"]) {
      const d = M.ensureDraft(state, agreement, newId);
      const [choice] = M.choicesFor(agreement);
      expect(choice.options.map((o: Any) => o.field)).toEqual(["Claim Type Emergency", "Claim Type NonEmergency"]);
      expect(M.choiceErrors(state, agreement).map((e: Any) => e.key)).toEqual(["Claim Type"]);
      const checks = () => M.buildOverlays(M.packetValues(state, agreement), sets[M.AGREEMENTS[agreement].template]).filter((o: Any) => /^Claim Type /.test(o.key)).map((o: Any) => [o.page + 1, o.key]);
      expect(checks()).toEqual([]);
      d.fields["Claim Type"] = "NonEmergency";
      expect(checks()).toEqual([[6, "Claim Type NonEmergency"]]);
      expect(M.choiceErrors(state, agreement)).toEqual([]);
      d.fields["Claim Type"] = "Supplemental"; // not a box on these sources
      expect(checks()).toEqual([]);
      expect(M.choiceErrors(state, agreement)).toHaveLength(1);
    }
  });

  const people = {
    insured1: { role: "insured1" as const, name: "Jordan Example", email: "jordan@example.com" },
    insured2: { role: "insured2" as const, name: "Casey Example", email: "casey@example.com" },
    adjuster: { role: "adjuster" as const, name: "Pat Adjuster", email: "adjuster@example.com" },
    apprentice: { role: "apprentice" as const, name: "Riley Apprentice", email: "apprentice@example.com" },
  };
  it("maps insured initials on every footer, all signature/date lines and the execution rows", () => {
    for (const id of [STD, HUR]) {
      const f = TEMPLATE_VERSIONS[id]!.signerFields!;
      const pages = (role: SignerRole, type: string) => f[role].filter((b) => b.type === type).map((b) => b.page);
      expect(pages("insured1", "Initial")).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
      expect(pages("insured2", "Initial")).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
      expect(pages("insured1", "Signature")).toEqual([1, 4, 5, 10]);
      expect(pages("insured1", "DateSigned")).toEqual([1, 4, 5, 10]);
      expect(pages("insured2", "Signature")).toEqual([1, 4, 5, 10]);
      expect(pages("insured2", "DateSigned")).toEqual([1, 4, 10]);
      // Execution rows sit on the source "Contract Date"/"PA Sign Date"/"Apprentice Sign Date" widgets (y 122/176/230/284).
      expect(f.adjuster).toEqual([{ page: 10, x: 40, y: 229.5, w: 224, h: 18, type: "Signature" }, { page: 10, x: 490, y: 230, w: 82, h: 17, type: "DateSigned" }]);
      expect(f.apprentice.map((b) => [b.type, b.y])).toEqual([["Signature", 283.5], ["DateSigned", 284]]);
      // Footer initials sit on the printed underscore runs (x 120-155.8 / 163.8-199.6, y 749.2).
      const p7 = f.insured1.find((b) => b.page === 7 && b.type === "Initial")!;
      expect(p7.x).toBe(120);
      expect(f.insured2.find((b) => b.page === 7 && b.type === "Initial")!.x).toBe(163.8);
      for (const role of Object.keys(f) as SignerRole[]) for (const b of f[role]) {
        expect(b.x + b.w).toBeLessThanOrEqual(612);
        expect(b.y + b.h).toBeLessThanOrEqual(792);
      }
    }
  });
  for (const combo of [["insured1", "adjuster"], ["insured1", "insured2", "adjuster", "apprentice"]] as SignerRole[][]) {
    it(`gives ${combo.join(" + ")} unique, scaled fields on r4`, () => {
      const snap: StoredSnapshot = { agreement: "isaias", draftId: "draft-r4combo1", version: 1, mode: "email", template: HUR, signers: combo.map((r) => people[r]), overlays: [] };
      const body = boldSignSendBody(snap, "pajoe-fa-x", new Uint8Array());
      const ids = body.Signers.flatMap((s) => s.FormFields.map((f) => f.Id));
      expect(new Set(ids).size).toBe(ids.length);
      body.Signers.forEach((s, i) => {
        const boxes = TEMPLATE_VERSIONS[HUR]!.signerFields![combo[i]!];
        s.FormFields.forEach((f, j) => {
          expect(f.Bounds.Y).toBeCloseTo((boxes[j]!.y * 96) / 72, 2);
          expect(f.Bounds.Width).toBeCloseTo((boxes[j]!.w * 96) / 72, 2);
          if (f.FieldType === "DateSigned") expect(f).toMatchObject({ DateFormat: "MM/dd/yyyy" });
          expect(f).not.toHaveProperty("Value");
        });
      });
    });
  }
  it("exports ten pages for r4 and keeps historical page counts", async () => {
    for (const [template, pages] of [[STD, 10], [HUR, 10], ["standard-2026-11-24-r2", 9], ["isaias-v22", 9], ["flood-2026-11-24-r3", 11]] as const) {
      const agreement = TEMPLATE_VERSIONS[template]!.agreement;
      const res = await handleExportPdf({ agreement, template, overlays: [] }, new Headers());
      expect(res.status, template).toBe(200);
      const pdf = Buffer.from(await res.arrayBuffer()).toString("latin1");
      expect((pdf.match(/\/Type \/Page\b/g) ?? []).length, template).toBe(pages);
    }
  });
});

// ---------- rough draft API ----------
const FIXTURE_PASSWORD = "Fixture_only-rough-pw_24680";
const VERIFIER = createHash("sha256").update("pajoe-field-agreements/v1:" + FIXTURE_PASSWORD).digest("hex");
const SECRET = "synthetic-signing-secret-for-tests-only-0123456789";
const ORIGIN = "https://pajoe.com";
const API = ORIGIN + "/field-agreements/api/";
async function login() {
  const res = await serveFieldAgreements(new Request(ORIGIN + "/field-agreements/", {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Origin: ORIGIN },
    body: new URLSearchParams({ password: FIXTURE_PASSWORD }).toString(),
  }), VERIFIER, SECRET);
  return (res.headers.get("set-cookie") ?? "").split(";")[0]!;
}
function call(store: Any, action: string, body: unknown, opts: { cookie?: string; origin?: string } = {}) {
  const headers: Record<string, string> = { "Content-Type": "application/json", Origin: opts.origin ?? ORIGIN };
  if (opts.cookie) headers["Cookie"] = opts.cookie;
  return serveFieldAgreements(new Request(API + "drafts/" + action, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) }),
    VERIFIER, SECRET, () => undefined, undefined, undefined, store);
}
const UID = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;

describe("rough draft API", () => {
  it("requires the unlocked session and a same-origin JSON POST", async () => {
    const store = memoryDraftStore();
    const cookie = await login();
    expect((await call(store, "list", {})).status).toBe(403);
    expect((await call(store, "list", {}, { cookie: "__Secure-pajoe-fa-session=v1.tampered" })).status).toBe(403);
    expect((await call(store, "list", {}, { cookie, origin: "https://evil.example" })).status).toBe(403);
    const get = await serveFieldAgreements(new Request(API + "drafts/list", { headers: { Cookie: cookie } }), VERIFIER, SECRET, () => undefined, undefined, undefined, store);
    expect(get.status).toBe(405);
    const ok = await call(store, "list", {}, { cookie });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toContain("no-store");
    expect(ok.headers.get("x-robots-tag")).toContain("noindex");
    expect(store.calls).toEqual(["list"]); // rejected requests never reached the store
  });
  it("validates ids, kinds, sizes, control characters and unknown fields", async () => {
    const store = memoryDraftStore();
    const cookie = await login();
    const bad = [
      { id: "not-a-uuid", kind: "working", agreement: "isaias", title: "", body: "" },
      { id: UID(1), kind: "working", title: "", body: "" },
      { id: UID(1), kind: "template", agreement: "isaias", title: "", body: "" },
      { id: UID(1), kind: "working", agreement: "unknown", title: "", body: "" },
      { id: UID(1), kind: "working", agreement: "isaias", title: "x".repeat(121), body: "" },
      { id: UID(1), kind: "working", agreement: "isaias", title: "", body: "x".repeat(3001) },
      { id: UID(1), kind: "working", agreement: "isaias", title: "a\u0000b", body: "" },
      { id: UID(1), kind: "working", agreement: "isaias", title: "", body: "", name: "Jordan" },
      { id: UID(1), kind: "working", agreement: "isaias", title: 5, body: "" },
    ];
    for (const b of bad) expect((await call(store, "create", b, { cookie })).status, JSON.stringify(b).slice(0, 80)).toBe(400);
    expect((await call(store, "create", "{bad json", { cookie })).status).toBe(400);
    expect(store.rows.size).toBe(0);
    const ok = await call(store, "create", { id: UID(1), kind: "working", agreement: "isaias", title: "Roof", body: "Line 1\nLine 2\t<b>x</b>" }, { cookie });
    expect(ok.status).toBe(201);
    expect((await ok.json()).item).toMatchObject({ id: UID(1), kind: "working", agreement: "isaias", version: 1, body: "Line 1\nLine 2\t<b>x</b>" });
    expect(Object.keys([...store.rows.values()][0]!).sort()).toEqual(["agreement", "body", "created_at", "deleted", "id", "kind", "title", "updated_at", "version"]);
  });
  it("rejects stale versions with the current text, and never resurrects a deleted entry", async () => {
    const store = memoryDraftStore();
    const cookie = await login();
    await call(store, "create", { id: UID(2), kind: "template", title: "Roof wording", body: "A" }, { cookie });
    const v2 = await (await call(store, "update", { id: UID(2), version: 1, title: "Roof wording", body: "B" }, { cookie })).json();
    expect(v2.item.version).toBe(2);
    const stale = await call(store, "update", { id: UID(2), version: 1, title: "Roof wording", body: "C" }, { cookie });
    expect(stale.status).toBe(409);
    expect((await stale.json()).current).toMatchObject({ version: 2, body: "B" });
    expect((await call(store, "delete", { id: UID(2), version: 1 }, { cookie })).status).toBe(409);
    expect((await call(store, "delete", { id: UID(2), version: 2 }, { cookie })).status).toBe(200);
    expect((await call(store, "update", { id: UID(2), version: 3, title: "x", body: "late save" }, { cookie })).status).toBe(404);
    expect((await call(store, "create", { id: UID(2), kind: "template", title: "x", body: "late create" }, { cookie })).status).toBe(409);
    expect((await call(store, "get", { id: UID(2) }, { cookie })).status).toBe(404);
    expect((await (await call(store, "list", {}, { cookie })).json()).items).toEqual([]);
    expect(store.rows.get(UID(2))).toMatchObject({ deleted: true, body: "" });
  });
  it("reports store failures without details and keeps signing routes separate", async () => {
    const res = await handleDraftsApi("list", {}, async () => { throw new Error("db down secret"); }, new Headers());
    expect(res.status).toBe(503);
    expect(await res.text()).toBe('{"error":"store_unavailable"}');
    const src = readFileSync("src/lib/field-agreements-drafts.server.ts", "utf8");
    expect(src).not.toContain("field_agreement_signing_requests");
  });
  it("keeps the table service-role only with RLS and no browser grants", () => {
    const sql = readFileSync("drizzle/migrations/0007_field_agreement_rough_drafts.sql", "utf8");
    expect(sql).toContain("REVOKE ALL ON public.field_agreement_rough_drafts FROM anon, authenticated;");
    expect(sql).toContain("ENABLE ROW LEVEL SECURITY");
    expect(sql).not.toMatch(/GRANT [^;]* TO (anon|authenticated)/);
    expect(sql).not.toMatch(/CREATE POLICY/);
    const builder = [appSource, roughDraftsSource, modelSource, indexHtml].join("\n");
    expect(builder).not.toMatch(/supabase|SERVICE_ROLE|field_agreement_rough_drafts/i);
  });
});

// ---------- rough draft controller ----------
function harness(store = memoryDraftStore(), storage: Any = new Map()) {
  const timers = new Map<number, () => void>();
  let t = 0;
  const gate: { hold: boolean; queue: (() => void)[] } = { hold: false, queue: [] };
  const request = async (name: string, body: unknown) => {
    if (gate.hold) await new Promise<void>((r) => gate.queue.push(r));
    const res = await handleDraftsApi(name, JSON.parse(JSON.stringify(body)), store, new Headers());
    return { ok: res.ok, status: res.status, data: await res.json() };
  };
  let uid = 100;
  const ls = { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => storage.set(k, v) };
  const c = R.createController({ request, agreements: ["supplemental", "isaias", "ale", "flood"], newId: () => UID(++uid), storage: ls,
    timers: { set: (fn: () => void) => { timers.set(++t, fn); return t; }, clear: (id: number) => timers.delete(id) } });
  const fire = async () => { const fns = [...timers.values()]; timers.clear(); for (const fn of fns) fn(); await flush(); };
  return { c, store, storage, timers, fire, gate };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("rough draft autosave", () => {
  it("debounces, shows Saving/Saved honestly and keeps each agreement separate", async () => {
    const { c, store, fire, storage } = harness();
    c.edit("isaias", { title: "Hurricane roof", body: "Replace roof" });
    c.edit("supplemental", { body: "Standard wording" });
    expect(c.working("isaias").status).toBe("pending");
    expect(store.rows.size).toBe(0);
    await fire();
    await flush();
    expect(c.working("isaias")).toMatchObject({ status: "saved", version: 1, body: "Replace roof" });
    expect(R.statusText(c.working("isaias"))).toMatch(/^Saved on PAJOE at /);
    expect(c.working("supplemental").body).toBe("Standard wording");
    expect(c.working("supplemental").id).not.toBe(c.working("isaias").id);
    const ids = JSON.parse(storage.get(R.STORAGE_KEY));
    expect(Object.keys(ids).sort()).toEqual(["isaias", "supplemental"]);
    expect(JSON.stringify([...storage.values()])).not.toContain("Replace roof"); // ids only
  });
  it("never claims Saved after a failed request and keeps the typed text for retry", async () => {
    const store = memoryDraftStore();
    const failing = { ...store, insert: async () => { throw new Error("down"); } };
    const { c } = harness(failing as Any);
    c.edit("ale", { body: "Keep me" });
    await c.save("ale");
    expect(c.working("ale")).toMatchObject({ status: "error", body: "Keep me", dirty: true });
    expect(R.statusText(c.working("ale"))).toMatch(/Not saved/);
    failing.insert = store.insert;
    await c.retry("ale");
    expect(c.working("ale")).toMatchObject({ status: "saved", body: "Keep me" });
  });
  it("surfaces a conflict from another device instead of overwriting newer text", async () => {
    const { c, store } = harness();
    c.edit("flood", { body: "Device A" });
    await c.save("flood");
    const id = c.working("flood").id;
    await store.update(id, 1, { title: "", body: "Device B newer" });
    c.edit("flood", { body: "Device A edit" });
    await c.save("flood");
    expect(c.working("flood").status).toBe("conflict");
    expect(c.working("flood").body).toBe("Device A edit");
    expect((await store.get(id))!.body).toBe("Device B newer");
    c.useSaved("flood");
    expect(c.working("flood")).toMatchObject({ body: "Device B newer", status: "saved", version: 2 });
  });
  it("ignores a response that arrives after switching to a new draft, and a deleted draft is not recreated", async () => {
    const { c, store, gate } = harness();
    c.edit("isaias", { body: "First" });
    await c.save("isaias");
    const id = c.working("isaias").id;
    gate.hold = true;
    c.edit("isaias", { body: "First edited" });
    const pending = c.save("isaias");
    await flush();
    c.newDraft("isaias");
    gate.hold = false;
    gate.queue.splice(0).forEach((r) => r());
    await pending;
    expect(c.working("isaias")).toMatchObject({ id: null, body: "", status: "idle" });
    // Delete on another device, then a late local save must not bring it back.
    c.edit("supplemental", { body: "Std" });
    await c.save("supplemental");
    const sid = c.working("supplemental").id;
    await store.remove(sid, 1);
    c.edit("supplemental", { body: "Std late" });
    await c.save("supplemental");
    expect(c.working("supplemental")).toMatchObject({ status: "missing", body: "Std late" });
    expect(await store.get(sid)).toBeNull();
    await c.save("supplemental");
    expect(store.rows.get(sid)!.deleted).toBe(true);
    expect((await store.get(id))!.body).toBe("First edited"); // the earlier draft kept its own text
  });
  it("copies a template into an independent working draft and updates a template only explicitly", async () => {
    const { c, store } = harness();
    await c.saveAsTemplate("ale", "Roof template");
    expect(await c.saveAsTemplate("ale", "   ")).toMatchObject({ ok: false });
    await c.refreshLibrary();
    const tpl = c.library().items.find((i: Any) => i.kind === "template");
    await store.update(tpl.id, 1, { title: "Roof template", body: "Tear off and replace roof." });
    await c.load("isaias", tpl.id);
    const w = c.working("isaias");
    expect(w).toMatchObject({ body: "Tear off and replace roof.", fromTemplate: { id: tpl.id } });
    expect(w.id).not.toBe(tpl.id);
    c.edit("isaias", { body: "Tear off and replace roof. Add drip edge." });
    await c.save("isaias");
    expect((await store.get(tpl.id))!.body).toBe("Tear off and replace roof.");
    await c.updateTemplate("isaias", tpl.id);
    expect((await store.get(tpl.id))!.body).toBe("Tear off and replace roof. Add drip edge.");
    expect(c.choices("flood").map((i: Any) => i.id)).toEqual([tpl.id]); // other agreements see templates, not isaias drafts
    await c.rename(tpl.id, "Roof replacement");
    expect((await store.get(tpl.id))!.title).toBe("Roof replacement");
    await c.remove(tpl.id);
    expect(await store.get(tpl.id)).toBeNull();
  });
  it("restores each agreement's working draft after a refresh from opaque ids", async () => {
    const shared = memoryDraftStore();
    const storage = new Map();
    const first = harness(shared, storage);
    first.c.edit("isaias", { title: "Hurr", body: "Hurricane text" });
    first.c.edit("ale", { body: "ALE text" });
    await first.c.flushAll();
    const second = harness(shared, storage);
    await second.c.restore();
    expect(second.c.working("isaias")).toMatchObject({ title: "Hurr", body: "Hurricane text", status: "saved" });
    expect(second.c.working("ale").body).toBe("ALE text");
    expect(second.c.working("supplemental").body).toBe("");
    // Another device without the ids recovers through the saved-draft picker.
    const other = harness(shared, new Map());
    await other.c.refreshLibrary();
    expect(other.c.choices("isaias").map((i: Any) => i.title)).toContain("Hurr");
  });
  it("asks before replacing different non-empty repair text", () => {
    expect(R.needsReplaceConfirm("", "new")).toBe(false);
    expect(R.needsReplaceConfirm("same", " same ")).toBe(false);
    expect(R.needsReplaceConfirm("Manual repair", "new")).toBe(true);
  });
});

// ---------- builder UI ----------
describe("rough draft card in the builder", () => {
  afterEach(() => vi.unstubAllGlobals());
  async function load(store: Any, storage: Map<string, string>) {
    document.documentElement.innerHTML = indexHtml.replace(/<!doctype html>/i, "");
    window.scrollTo = () => {};
    const ls = { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v), removeItem: (k: string) => void storage.delete(k) };
    Object.defineProperty(window, "localStorage", { value: ls, configurable: true });
    vi.stubGlobal("fetch", async (url: string, init?: Any) => {
      if (url.startsWith("api/drafts/")) return handleDraftsApi(url.slice("api/drafts/".length), JSON.parse(init.body), store, new Headers());
      if (url === "api/export/pdf") return handleExportPdf(JSON.parse(init.body), new Headers());
      return new Response(JSON.stringify({ configured: false, region: "us" }), { status: 200 });
    });
    new Function("window", modelSource)(window);
    new Function(`${fieldsSource};\n${agreementFieldsSource};\n${templateFieldsSource};\n${templateFieldsR2Source};\n${templateFieldsR3Source};\n${templateFieldsR4Source};\n${roughDraftsSource};\n${appSource}`)();
    await vi.waitFor(() => expect((window as Any).PajoeRoughDrafts).toBeTruthy());
    await flush();
  }
  const $ = <T extends Element = HTMLElement>(s: string) => document.querySelector(s) as unknown as T;
  const go = (label: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === label && !b.closest("[hidden]"))!.click();
  const type = (el: HTMLInputElement | HTMLTextAreaElement, v: string) => { el.value = v; el.dispatchEvent(new Event("input")); };

  it("autosaves, survives navigation/agreement switching/refresh and only changes the repair scope on Use", async () => {
    const store = memoryDraftStore();
    const storage = new Map<string, string>();
    await load(store, storage);
    go("Damage scope");
    const repair = $<HTMLTextAreaElement>("#repairScope");
    type(repair, "Manual repair wording.");
    type($<HTMLTextAreaElement>("#publicNotes"), "Public note.");
    type($<HTMLTextAreaElement>("#roughDraftBody"), "Remove and replace roof covering.");
    type($<HTMLInputElement>("#roughDraftTitle"), "Roof");
    $<HTMLTextAreaElement>("#roughDraftBody").dispatchEvent(new Event("blur"));
    await vi.waitFor(() => expect($("#roughDraftStatus").textContent).toMatch(/^Saved on PAJOE/));
    expect(repair.value).toBe("Manual repair wording."); // draft alone never changes the agreement
    go("Review agreement →"); go("Edit Client Info"); go("Continue to damage scope →");
    expect($<HTMLTextAreaElement>("#roughDraftBody").value).toBe("Remove and replace roof covering.");
    $<HTMLButtonElement>('[data-agreement="isaias"]').click();
    expect($<HTMLTextAreaElement>("#roughDraftBody").value).toBe("");
    $<HTMLButtonElement>('[data-agreement="supplemental"]').click();
    expect($<HTMLTextAreaElement>("#roughDraftBody").value).toBe("Remove and replace roof covering.");

    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    window.confirm = confirm;
    $<HTMLButtonElement>("#roughDraftUse").click();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(repair.value).toBe("Manual repair wording.");
    confirm.mockReturnValue(true);
    $<HTMLButtonElement>("#roughDraftUse").click();
    expect(repair.value).toBe("Remove and replace roof covering.");
    expect($<HTMLTextAreaElement>("#publicNotes").value).toBe("Public note.");
    $<HTMLButtonElement>('[data-agreement="isaias"]').click();
    expect($<HTMLTextAreaElement>("#repairScope").value).toBe(""); // other claims untouched

    // Refresh: a new page restores the saved draft from the backend by id.
    await load(store, storage);
    go("Damage scope");
    await vi.waitFor(() => expect($<HTMLTextAreaElement>("#roughDraftBody").value).toBe("Remove and replace roof covering."));
    expect($<HTMLInputElement>("#roughDraftTitle").value).toBe("Roof");
    expect([...store.rows.values()].every((r) => Object.keys(r).length === 9)).toBe(true);
  });
});


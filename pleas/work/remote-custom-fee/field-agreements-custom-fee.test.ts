// Custom fee agreement (standard-custom-2026-11-24): editable fee on Standard r4 page 8.
// Database, BoldSign and network are always mocked — no real requests, emails or rows.
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { CURRENT_TEMPLATES, CUSTOM_FEE, TEMPLATE_VERSIONS, templatePages } from "@/lib/field-agreements-templates.server";
import { boldSignSendBody, canonicalSnapshot, handleExportPdf, handleSigningApi, validateSnapshot, type StoredSnapshot } from "@/lib/field-agreements-signing.server";
import { handleDraftsApi } from "@/lib/field-agreements-drafts.server";
import manifest from "../../editorial/field-agreements-custom-fee-2026-11-24-manifest.json";
import r4manifest from "../../editorial/field-agreements-2026-11-24-r4-manifest.json";
import modelSource from "@/lib/field-agreements-app/model.js?raw";
import r4Source from "@/lib/field-agreements-app/templates-2026-11-24-r4.js?raw";
import customSource from "@/lib/field-agreements-app/templates-custom-2026-11-24.js?raw";
import indexHtml from "@/lib/field-agreements-app/index.html?raw";
import { memoryDraftStore } from "./helpers/memory-draft-store";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const sandbox: Record<string, Any> = {};
new Function("window", modelSource)(sandbox);
const M: Any = sandbox["PajoeFieldAgreements"];
const geo = new Function(`${r4Source};\n${customSource};\nreturn {r4: templateFields20261124r4, custom: templateFieldsCustom20261124};`)() as Any;
const CUS = "standard-custom-2026-11-24";
const STD = "standard-2026-11-24-r4";
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
let n = 0;
const newId = () => `draft-${String(++n).padStart(8, "0")}`;
const people = { insured1: { role: "insured1", name: "Jordan Example", email: "jordan@example.com" }, adjuster: { role: "adjuster", name: "Joseph Whitefall", email: "adjuster@example.com" } } as const;

function customState(fee?: string) {
  const state = M.createState();
  state.agreement = "custom";
  const d = M.ensureDraft(state, "custom", newId);
  if (fee !== undefined) d.fields["Fee Percent"] = fee;
  return state;
}
function feeOverlays(state: Any) {
  return M.buildOverlays(M.packetValues(state, "custom"), geo.custom, undefined, CUS)
    .map((o: Any) => ({ page: o.page, rect: o.rect, lines: o.lines, size: o.size, lh: o.lh, align: o.align }));
}
function snap(overlays: Any[], over: Partial<StoredSnapshot> = {}): StoredSnapshot {
  return { agreement: "custom", draftId: "draft-custom01", version: 1, mode: "email", template: CUS, signers: [people.insured1, people.adjuster], overlays, ...over } as StoredSnapshot;
}

describe("Custom fee template", () => {
  it("is a new current version; Standard r4 stays fixed at 20%", () => {
    expect(CURRENT_TEMPLATES["custom"]).toBe(CUS);
    expect(CURRENT_TEMPLATES["supplemental"]).toBe(STD);
    expect(M.AGREEMENTS.supplemental.template).toBe(STD);
    expect(M.CLAIM_DEFAULTS.supplemental).toBeUndefined();
    expect(manifest).toMatchObject({ package_sha256: "6e3b59405daea8bd0ac921912128bdb3da496369a0e35c9e2eccba9a60ea53b5",
      source_pdf_sha256: "5200353fe2494de16f1beec39cc2a8ac8456fc9836d6b1f44c6a2bc114bec4ae", fee_rect_pt: [240, 593, 300, 617] });
  });
  it("serves ten pages: page 8 is the prepared image, the other nine are Standard r4 byte-for-byte", () => {
    const custom = templatePages(CUS), std = templatePages(STD);
    expect(custom).toHaveLength(10);
    custom.forEach((bytes, i) => {
      if (i === 7) {
        expect(sha(bytes)).toBe("901a263714c98f339d8de298d734133a9903dc2d3596a6774dd94d8f790b74d5");
        expect(sha(std[7]!)).toBe((r4manifest.files as Any)["pages/v2026-11-24-r4/standard/8.png"].sha256);
      } else expect(sha(bytes)).toBe(sha(std[i]!));
    });
  });
  it("uses the Standard r4 field map plus only the page 8 Fee Percent box, and the same signer boxes", () => {
    geo.custom.forEach((page: Any[], i: number) => {
      expect(page.filter((e) => e[0] !== "Fee Percent")).toEqual(geo.r4.supplemental[i]);
    });
    expect(geo.custom[7].filter((e: Any) => e[0] === "Fee Percent")).toEqual([["Fee Percent", 240, 593, 300, 617]]);
    expect(TEMPLATE_VERSIONS[CUS]!.signerFields).toEqual(TEMPLATE_VERSIONS[STD]!.signerFields);
    expect(M.choicesFor("custom").map((c: Any) => c.options.length)).toEqual([2]);
  });
  it("puts the fee control at the top, before the ALE link and workflow steps", () => {
    const tabs = indexHtml.indexOf('data-agreement="custom"'), fee = indexHtml.indexOf('id="feeControl"');
    expect(tabs).toBeGreaterThan(0);
    expect(fee).toBeGreaterThan(tabs);
    expect(fee).toBeLessThan(indexHtml.indexOf('id="aleLink"'));
    expect(fee).toBeLessThan(indexHtml.indexOf('aria-label="Agreement steps"'));
    expect(indexHtml).toContain("Fee percentage (%)");
  });
});

describe("Custom fee value", () => {
  it("starts at 20 for a genuinely new Custom claim", () => {
    const state = customState();
    expect(state.drafts.custom.fields["Fee Percent"]).toBe("20");
    expect(feeOverlays(state).filter((o: Any) => o.page === 7 && o.size === 17.4)).toEqual([
      { page: 7, rect: [242.4, 593, 300, 617], lines: ["20"], size: 17.4, lh: 1.1, align: "center" }]);
  });
  for (const [input, printed] of [["15", "15"], ["12.5", "12.5"], ["12.50", "12.5"], ["0.25", "0.25"], ["20", "20"], ["15%", "15"]]) {
    it(`accepts ${input} and prints ${printed}`, () => {
      const o = feeOverlays(customState(input)).filter((x: Any) => x.page === 7 && x.size === CUSTOM_FEE.size);
      expect(o.map((x: Any) => x.lines)).toEqual([[printed]]);
      expect(M.feeErrors(customState(input), "custom")).toEqual([]);
    });
  }
  for (const bad of ["", "  ", "0", "0.00", "20.01", "21", "-5", "abc", "12.345", "1e1", "15,5"]) {
    it(`rejects ${JSON.stringify(bad)} without substituting 20`, () => {
      const state = customState(bad);
      expect(M.feeErrors(state, "custom")).toHaveLength(1);
      expect(M.packetIssues(state, "custom").length).toBeGreaterThan(0);
      expect(feeOverlays(state).some((o: Any) => o.page === 7 && o.size === CUSTOM_FEE.size)).toBe(false);
      expect(state.drafts.custom.fields["Fee Percent"]).toBe(bad);
    });
  }
  it("keeps the rate on the Custom draft only, never in other agreements, ALE copies or the client profile", () => {
    const state = customState("15");
    for (const a of ["supplemental", "isaias", "ale", "flood"]) {
      const d = M.ensureDraft(state, a, newId);
      expect(d.fields["Fee Percent"]).toBeUndefined();
      expect(M.packetValues(state, a)["Fee Percent"]).toBeUndefined();
      expect(M.feeErrors(state, a)).toEqual([]);
    }
    expect(M.isClientKey("Fee Percent")).toBe(false);
    const all = M.COPY_CHOICES.map((c: Any) => c.id);
    M.applyCopy(state.drafts.ale, M.planCopy(state.drafts.custom, state.drafts.ale, all));
    expect(state.drafts.ale.fields["Fee Percent"]).toBeUndefined();
    expect(state.drafts.custom.fields["Fee Percent"]).toBe("15");
    expect(state.sends.custom).toEqual([]);
  });
  it("changing the rate changes the content hash, while an already frozen snapshot stays as sent", () => {
    const state = customState("15");
    const first = M.deepFreeze({ ...M.signingContent("custom", state.drafts.custom.id, CUS, [people.insured1, people.adjuster], feeOverlays(state)), version: 1, mode: "email" });
    const frozen = M.canonicalSnapshot(first);
    state.drafts.custom.fields["Fee Percent"] = "12.5";
    const second = M.signingContent("custom", state.drafts.custom.id, CUS, [people.insured1, people.adjuster], feeOverlays(state));
    expect(M.canonicalContent(second)).not.toBe(M.canonicalContent(first));
    expect(M.canonicalSnapshot(first)).toBe(frozen);
    expect(frozen).toContain('"lines":["15"]');
  });
});

describe("Custom fee server checks", () => {
  it("exports the chosen fee at the printed size with no ghost 20", async () => {
    for (const fee of ["20", "15", "12.5"]) {
      const res = await handleExportPdf({ agreement: "custom", template: CUS, overlays: feeOverlays(customState(fee)) }, new Headers());
      expect(res.status, fee).toBe(200);
      const pdf = Buffer.from(await res.arrayBuffer()).toString("latin1");
      expect((pdf.match(/\/Type \/Page\b/g) ?? []).length).toBe(10);
      expect(pdf).toContain(`/F1 17.4 Tf 1 0 0 1 242.4 `);
      expect(pdf).toContain(`(${fee}) Tj`);
      expect(pdf.match(/\/F1 17\.4 Tf/g)).toHaveLength(1);
    }
  });
  it("rejects missing, duplicated or malformed fees in exports", async () => {
    const good = feeOverlays(customState("15"));
    const feeBox = good.find((o: Any) => o.size === 17.4);
    const others = good.filter((o: Any) => o !== feeBox);
    for (const overlays of [others, [...good, feeBox], [...others, { ...feeBox, lines: ["25"] }], [...others, { ...feeBox, lines: ["12.345"] }],
      [...others, { ...feeBox, lines: ["0"] }], [...others, { ...feeBox, lines: ["15", "x"] }]]) {
      const res = await handleExportPdf({ agreement: "custom", template: CUS, overlays }, new Headers());
      expect(res.status).toBe(422);
    }
    // The large fee size is only allowed inside the template's own fee box.
    const big = { ...feeBox, rect: [100, 100, 160, 124] };
    expect((await handleExportPdf({ agreement: "custom", template: CUS, overlays: [...good, big] }, new Headers())).status).toBe(400);
    expect((await handleExportPdf({ agreement: "supplemental", template: STD, overlays: [feeBox] }, new Headers())).status).toBe(400);
  });
  it("rejects an invalid fee before any reservation or provider request", async () => {
    const reserve = vi.fn();
    const fetchSpy = vi.fn();
    const store: Any = { reserve, get: vi.fn(async () => null), transition: vi.fn() };
    const env = (k: string) => (k === "BOLDSIGN_API_KEY" ? "synthetic-key-0123456789abcdef" : undefined);
    const others = feeOverlays(customState("15")).filter((o: Any) => o.size !== 17.4);
    for (const overlays of [others, [...others, { page: 7, rect: [242.4, 593, 300, 617], lines: ["30"], size: 17.4, lh: 1.1, align: "center" }]]) {
      const s = snap(overlays);
      const body = { ...s, snapshotHash: createHash("sha256").update(canonicalSnapshot(s)).digest("hex") };
      const res = await handleSigningApi("send", body, { env, fetch: fetchSpy as Any, store, origin: "https://pajoe.com" } as Any, new Headers());
      expect(res.status).toBe(422);
      expect(await res.json()).toMatchObject({ error: "invalid_fee" });
    }
    expect(reserve).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it("accepts a valid fee snapshot and maps all named signers to the Standard r4 boxes", () => {
    const s = snap(feeOverlays(customState("12.5")));
    const v = validateSnapshot({ ...s, snapshotHash: "a".repeat(64) });
    expect("error" in v).toBe(false);
    const body = boldSignSendBody(s, "pajoe-fa-x", new Uint8Array());
    const std = boldSignSendBody({ ...s, agreement: "supplemental", template: STD }, "pajoe-fa-x", new Uint8Array());
    expect(body.Signers.map((x) => x.FormFields.length)).toEqual(std.Signers.map((x) => x.FormFields.length));
  });
  it("keeps legacy and fixed-fee exports working", async () => {
    for (const [agreement, template] of [["supplemental", STD], ["isaias", "isaias-2026-11-24-r4"], ["supplemental", undefined]] as const) {
      const res = await handleExportPdf({ agreement, ...(template ? { template } : {}), overlays: [] }, new Headers());
      expect(res.status).toBe(200);
    }
  });
  it("lets the backend wording draft store a Custom working draft", async () => {
    const store = memoryDraftStore();
    const id = "00000000-0000-4000-8000-000000000501";
    const res = await handleDraftsApi("create", { id, kind: "working", agreement: "custom", title: "", body: "Custom wording" }, store as Any, new Headers());
    expect(res.status).toBe(201);
    const got = await handleDraftsApi("get", { id }, store as Any, new Headers());
    expect(await got.json()).toMatchObject({ item: { agreement: "custom", body: "Custom wording" } });
  });
});


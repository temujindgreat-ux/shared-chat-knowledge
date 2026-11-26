// Server-only registry of every Field Agreements template version: page images, page
// counts and the role-based BoldSign signer field map of each version. New exports and
// signing snapshots name their template version; legacy versions stay readable for
// historical rows and old browser drafts, but only CURRENT_TEMPLATES may be newly sent.
import { agreementFileIndex, agreementFiles } from "./field-agreements-files.server";
import { templateFileIndex, templateFiles } from "./field-agreements-templates-2026-11-24.server";
import { templateR2Files, templateR2Index } from "./field-agreements-templates-2026-11-24-r2.server";
import { templateR3Files, templateR3Index } from "./field-agreements-templates-2026-11-24-r3.server";
import { templateR4Files, templateR4Index } from "./field-agreements-templates-2026-11-24-r4.server";
import { templateCustomFiles, templateCustomIndex } from "./field-agreements-templates-custom-2026-11-24.server";

export type SignerRole = "insured1" | "insured2" | "adjuster" | "apprentice";
export const SIGNER_ROLES: readonly SignerRole[] = ["insured1", "insured2", "adjuster", "apprentice"];
export type SignerBox = { page: number; x: number; y: number; w: number; h: number; type: "Signature" | "Initial" | "DateSigned" };
export type TemplateVersion = {
  id: string;
  agreement: string;
  pages: number;
  directory: string;
  source: "legacy" | "2026-11-24" | "2026-11-24-r2" | "2026-11-24-r3" | "2026-11-24-r4" | "custom-2026-11-24";
  // Role -> boxes in PDF points (612 x 792, top-left origin, 1-based pages). Null for legacy
  // insured-only rows, which were measured before roles existed (see LEGACY_INSURED_FIELDS).
  signerFields: Readonly<Record<SignerRole, readonly SignerBox[]>> | null;
  // Editable fee printed on the page (Custom fee agreement only): exactly one overlay must sit here.
  fee?: FeeSpec;
};
// The fee is drawn left-aligned in the source widget at the printed "20" size (Helvetica-Bold ~17.4pt).
export type FeeSpec = { page: number; rect: readonly [number, number, number, number]; size: number; max: number };
export const CUSTOM_FEE: FeeSpec = { page: 7, rect: [242.4, 593, 300, 617], size: 17.4, max: 20 };
// Positive percentage, at most two decimals, no more than the printed Standard maximum.
export function validFeePercent(text: unknown, max = CUSTOM_FEE.max): text is string {
  if (typeof text !== "string" || !/^(?:0|[1-9]\d?)(?:\.\d{1,2})?$/.test(text)) return false;
  const v = Number(text);
  return v > 0 && v <= max;
}

const S = (page: number, x: number, y: number, w: number, h: number): SignerBox => ({ page, x, y, w, h, type: "Signature" });
const D = (page: number, x: number, y: number, w: number, h: number): SignerBox => ({ page, x, y, w, h, type: "DateSigned" });
const I = (page: number, x: number, y: number, w = 34, h = 14): SignerBox => ({ page, x, y, w, h, type: "Initial" });

// "Policyholders (____/____) acknowledge receipt" initials: first blank = first insured,
// second blank = second insured. Positions measured on the source pages.
type InitialLine = { page: number; first: number; second: number; y: number; w: number };
function packetFields(opts: { initials: InitialLine[]; rights: number; dfs: number; fema?: boolean }): Record<SignerRole, SignerBox[]> {
  const { rights, dfs } = opts;
  // Both disclosure pages carry their own "Policyholders (____/____)" footer as well.
  const initials = [...opts.initials,
    { page: rights, first: 154, second: 193.4, y: 756, w: 36 },
    { page: dfs, first: 171.7, second: 215, y: 761, w: 40 },
  ].sort((x, y) => x.page - y.page);
  const insured1: SignerBox[] = [
    S(1, 310, 602, 147, 18), D(1, 489, 603, 57, 18),
    S(rights, 162, 661, 213, 18), D(rights, 407, 664, 127, 18),
    S(dfs, 213, 627, 155, 18), D(dfs, 156, 659, 78, 17),
    S(9, 126, 576, 180, 18), D(9, 52, 578, 50, 17),
    ...initials.map((l) => I(l.page, l.first, l.y, l.w)),
  ];
  const insured2: SignerBox[] = [
    S(1, 310, 627, 147, 18), D(1, 489, 628, 57, 18),
    S(rights, 162, 709, 213, 18), D(rights, 407, 710, 127, 18),
    S(dfs, 372, 627, 158, 18),
    S(9, 126, 610, 180, 18), D(9, 52, 612, 50, 17),
    ...initials.map((l) => I(l.page, l.second, l.y, l.w)),
  ];
  if (opts.fema) {
    insured1.push(S(10, 85, 565, 228, 17), D(10, 389, 565, 85, 17));
    insured2.push(S(10, 85, 614, 228, 17), D(10, 389, 614, 85, 17));
  }
  return {
    insured1, insured2,
    adjuster: [S(9, 126, 643, 180, 17), D(9, 52, 645, 50, 16)],
    apprentice: [S(9, 126, 676, 180, 17), D(9, 52, 678, 50, 16)],
  };
}
const intakeInitials = (page6Y: number, page6First = 105): InitialLine[] => [
  { page: 1, first: 126, second: 163, y: 724, w: 33 },
  { page: 2, first: 122, second: 159, y: 746, w: 32 },
  { page: 3, first: 124, second: 158, y: 728, w: 31 },
  { page: 6, first: page6First, second: 141, y: page6Y, w: 32 },
  { page: 7, first: 217, second: 259, y: 731, w: 37 },
  { page: 8, first: 217, second: 259, y: 731, w: 37 },
  { page: 9, first: 217, second: 259, y: 732, w: 37 },
];

// ---------- r3 (2026-11-24-r3 Flood / ALE packages) ----------
// Measured on the r3 packet pages (editorial/field-agreements-2026-11-24-r3-manifest.json):
// signature lines from the printed rules, dates from the source date widgets, initials from the
// underscore runs of every printed "Policyholder initials" footer.
type Pair = { page: number; first: number; second: number; y: number; w: number };
const INTAKE_FOOTER = (page: number): Pair => ({ page, first: 129, second: 177.5, y: 745.5, w: 39.5 });
const RIGHTS_FOOTER = (page: number): Pair => ({ page, first: 154, second: 193.4, y: 756, w: 35.5 });
const DFS_FOOTER = (page: number): Pair => ({ page, first: 171.8, second: 215, y: 759, w: 39.9 });
const CONTRACT_FOOTER = (page: number): Pair => ({ page, first: 120, second: 163.8, y: 744.5, w: 35.8 });
// Four-role execution block (Signature of Policyholder x2 / Public Adjuster / Apprentice); y = row top.
function executionBlock(page: number, rows: [number, number, number, number]) {
  const row = (y: number) => [S(page, 40, y, 224, 18), D(page, 490, y + 0.5, 82, 17)];
  return { insured1: row(rows[0]), insured2: row(rows[1]), adjuster: row(rows[2]), apprentice: row(rows[3]) };
}
function r3Fields(opts: { pages: number; execution: ReturnType<typeof executionBlock>; inline?: Pair[]; nfip?: number }): Record<SignerRole, SignerBox[]> {
  const pairs: Pair[] = [INTAKE_FOOTER(1), INTAKE_FOOTER(2), INTAKE_FOOTER(3), RIGHTS_FOOTER(4), DFS_FOOTER(5)];
  for (let p = 6; p <= opts.pages; p++) pairs.push(CONTRACT_FOOTER(p));
  pairs.push(...(opts.inline ?? []));
  pairs.sort((a, b) => a.page - b.page || a.y - b.y);
  const insured1: SignerBox[] = [
    S(1, 309, 533.5, 138, 16), D(1, 487.6, 535.5, 72.4, 14.5),
    S(4, 162, 662, 213, 18), D(4, 407.2, 663.1, 127.7, 19.7),
    S(5, 213, 630, 155, 18), D(5, 156, 659, 76, 16),
    ...opts.execution.insured1,
  ];
  const insured2: SignerBox[] = [
    S(1, 309, 555.5, 138, 16), D(1, 487.6, 557.5, 72.4, 14.5),
    S(4, 162, 708, 213, 18), D(4, 406.7, 709.1, 127.7, 19.7),
    S(5, 372, 630, 156, 18),
    ...opts.execution.insured2,
  ];
  if (opts.nfip) {
    insured1.push(S(opts.nfip, 40, 630, 329, 18), D(opts.nfip, 400, 631, 172, 17));
    insured2.push(S(opts.nfip, 40, 678, 329, 18), D(opts.nfip, 400, 679, 172, 17));
  }
  insured1.push(...pairs.map((l) => I(l.page, l.first, l.y, l.w)));
  insured2.push(...pairs.map((l) => I(l.page, l.second, l.y, l.w)));
  return { insured1, insured2, adjuster: opts.execution.adjuster, apprentice: opts.execution.apprentice };
}

export const TEMPLATE_VERSIONS: Readonly<Record<string, TemplateVersion>> = {
  "standard-v22": { id: "standard-v22", agreement: "supplemental", pages: 9, directory: "pages", source: "legacy", signerFields: null },
  "ale-v22": { id: "ale-v22", agreement: "ale", pages: 9, directory: "pages/ale", source: "legacy", signerFields: null },
  "isaias-v22": {
    id: "isaias-v22", agreement: "isaias", pages: 9, directory: "pages/isaias", source: "legacy",
    signerFields: packetFields({ initials: intakeInitials(744), rights: 4, dfs: 5 }),
  },
  "standard-2026-11-24": {
    id: "standard-2026-11-24", agreement: "supplemental", pages: 9, directory: "pages/v2026-11-24/standard", source: "2026-11-24",
    signerFields: packetFields({ initials: intakeInitials(744), rights: 4, dfs: 5 }),
  },
  "ale-2026-11-24": {
    id: "ale-2026-11-24", agreement: "ale", pages: 9, directory: "pages/v2026-11-24/ale", source: "2026-11-24",
    signerFields: packetFields({ initials: intakeInitials(744), rights: 4, dfs: 5 }),
  },
  // Flood reverses the disclosures (page 4 DFS, page 5 Rights) and adds the FEMA letter on page 10.
  "flood-2026-11-24": {
    id: "flood-2026-11-24", agreement: "flood", pages: 10, directory: "pages/v2026-11-24/flood", source: "2026-11-24",
    signerFields: packetFields({ initials: intakeInitials(732), rights: 5, dfs: 4, fema: true }),
  },
  // r2: same legal pages and signer boxes as 2026-11-24; only the page 2/3 intake captions are
  // re-labelled (editorial/field-agreements-2026-11-24-r2-manifest.json) and ALE gains its page 6 Loss Address.
  "standard-2026-11-24-r2": {
    id: "standard-2026-11-24-r2", agreement: "supplemental", pages: 9, directory: "pages/v2026-11-24-r2/standard", source: "2026-11-24-r2",
    signerFields: packetFields({ initials: intakeInitials(744), rights: 4, dfs: 5 }),
  },
  "ale-2026-11-24-r2": {
    id: "ale-2026-11-24-r2", agreement: "ale", pages: 9, directory: "pages/v2026-11-24-r2/ale", source: "2026-11-24-r2",
    signerFields: packetFields({ initials: intakeInitials(744), rights: 4, dfs: 5 }),
  },
  "flood-2026-11-24-r2": {
    id: "flood-2026-11-24-r2", agreement: "flood", pages: 10, directory: "pages/v2026-11-24-r2/flood", source: "2026-11-24-r2",
    signerFields: packetFields({ initials: intakeInitials(732), rights: 5, dfs: 4, fema: true }),
  },
  // r3: new Flood source (all 11 pages, NFIP letter on page 11) and the ALE packet assembled from
  // the Flood source's generic pages 1-5 plus all five new ALE contract pages. Fee stays 20%.
  "flood-2026-11-24-r3": {
    id: "flood-2026-11-24-r3", agreement: "flood", pages: 11, directory: "pages/v2026-11-24-r3/flood", source: "2026-11-24-r3",
    signerFields: r3Fields({ pages: 11, execution: executionBlock(10, [403, 457, 511, 565]), nfip: 11 }),
  },
  "ale-2026-11-24-r3": {
    id: "ale-2026-11-24-r3", agreement: "ale", pages: 10, directory: "pages/v2026-11-24-r3/ale", source: "2026-11-24-r3",
    // Packet page 7 carries an extra inline "Policyholder initials" pair in the statutory disclosure.
    signerFields: r3Fields({ pages: 10, execution: executionBlock(10, [121.5, 175.5, 229.5, 283.5]),
      inline: [{ page: 7, first: 136.6, second: 185.3, y: 384.5, w: 39.8 }] }),
  },
  // r4: complete ten-page Standard (20%) and Hurricane Isaias (10%) sources. Pages 1-5 share the
  // r3 generic intake/disclosure layout and page 10 the r3 four-role execution block (same pixels and
  // widget rectangles, editorial/field-agreements-2026-11-24-r4-manifest.json); no inline initials.
  "standard-2026-11-24-r4": {
    id: "standard-2026-11-24-r4", agreement: "supplemental", pages: 10, directory: "pages/v2026-11-24-r4/standard", source: "2026-11-24-r4",
    signerFields: r3Fields({ pages: 10, execution: executionBlock(10, [121.5, 175.5, 229.5, 283.5]) }),
  },
  "isaias-2026-11-24-r4": {
    id: "isaias-2026-11-24-r4", agreement: "isaias", pages: 10, directory: "pages/v2026-11-24-r4/isaias", source: "2026-11-24-r4",
    signerFields: r3Fields({ pages: 10, execution: executionBlock(10, [121.5, 175.5, 229.5, 283.5]) }),
  },
  // Custom fee: Standard r4 pages and signer boxes; page 8 has its Fee Percent text removed and
  // prints the claim's own reviewed percentage (editorial/field-agreements-custom-fee-2026-11-24-manifest.json).
  "standard-custom-2026-11-24": {
    id: "standard-custom-2026-11-24", agreement: "custom", pages: 10, directory: "pages/vstandard-custom-2026-11-24", source: "custom-2026-11-24",
    signerFields: r3Fields({ pages: 10, execution: executionBlock(10, [121.5, 175.5, 229.5, 283.5]) }),
    fee: CUSTOM_FEE,
  },
};
// The only versions a new signing request may use.
export const CURRENT_TEMPLATES: Readonly<Record<string, string>> = {
  supplemental: "standard-2026-11-24-r4",
  isaias: "isaias-2026-11-24-r4",
  ale: "ale-2026-11-24-r3",
  flood: "flood-2026-11-24-r3",
  custom: "standard-custom-2026-11-24",
};
// Exports from builder tabs opened before template versions existed reviewed these images.
export const LEGACY_EXPORT_TEMPLATES: Readonly<Record<string, string>> = {
  supplemental: "standard-v22",
  isaias: "isaias-v22",
  ale: "ale-v22",
};
// Insured-only boxes used by rows sent before roles existed (kept for reference/history).
export const LEGACY_INSURED_FIELDS: readonly (readonly SignerBox[])[] = [
  [S(1, 310, 602, 147, 18), D(1, 489, 603, 57, 18), S(4, 162, 661, 213, 18), D(4, 407, 664, 127, 18), S(5, 213, 627, 155, 18), D(5, 156, 659, 78, 17), S(9, 126, 576, 180, 18), D(9, 52, 578, 50, 17)],
  [S(1, 310, 627, 147, 18), D(1, 489, 628, 57, 18), S(4, 162, 709, 213, 18), D(4, 407, 710, 127, 18), S(5, 372, 627, 158, 18), S(9, 126, 608, 180, 18), D(9, 52, 610, 50, 17)],
];

function decode(b64: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
}
// Resolves a private template image name to its bytes (r2 names may alias unchanged 2026-11-24 assets).
function resolveImage(name: string): Uint8Array | null {
  if (Object.hasOwn(agreementFileIndex, name)) return decode(agreementFiles[agreementFileIndex[name]!]!);
  if (Object.hasOwn(templateFileIndex, name)) return decode(templateFiles[templateFileIndex[name]!]!);
  if (Object.hasOwn(templateR2Index, name)) {
    const ref = templateR2Index[name]!;
    return typeof ref === "number" ? decode(templateR2Files[ref]!) : resolveImage(ref);
  }
  if (Object.hasOwn(templateR3Index, name)) return decode(templateR3Files[templateR3Index[name]!]!);
  if (Object.hasOwn(templateR4Index, name)) {
    const ref = templateR4Index[name]!;
    return typeof ref === "number" ? decode(templateR4Files[ref]!) : resolveImage(ref);
  }
  if (Object.hasOwn(templateCustomIndex, name)) {
    const ref = templateCustomIndex[name]!;
    return typeof ref === "number" ? decode(templateCustomFiles[ref]!) : resolveImage(ref);
  }
  return null;
}
export function templatePages(templateId: string): Uint8Array[] {
  const t = TEMPLATE_VERSIONS[templateId];
  if (!t) throw new Error("unknown template");
  return Array.from({ length: t.pages }, (_, i) => resolveImage(`${t.directory}/${i + 1}.png`)!);
}
// Private template image served behind the session gate, or null.
export function templateImage(name: string): Uint8Array | null {
  return resolveImage(name);
}
export function hasTemplateImage(name: string): boolean {
  return Object.hasOwn(agreementFileIndex, name) || Object.hasOwn(templateFileIndex, name) || Object.hasOwn(templateR2Index, name) || Object.hasOwn(templateR3Index, name) || Object.hasOwn(templateR4Index, name) || Object.hasOwn(templateCustomIndex, name);
}


// Server-only registry of every Field Agreements template version: page images, page
// counts and the role-based BoldSign signer field map of each version. New exports and
// signing snapshots name their template version; legacy versions stay readable for
// historical rows and old browser drafts, but only CURRENT_TEMPLATES may be newly sent.
import { agreementFileIndex, agreementFiles } from "./field-agreements-files.server";
import { templateFileIndex, templateFiles } from "./field-agreements-templates-2026-11-24.server";

export type SignerRole = "insured1" | "insured2" | "adjuster" | "apprentice";
export const SIGNER_ROLES: readonly SignerRole[] = ["insured1", "insured2", "adjuster", "apprentice"];
export type SignerBox = { page: number; x: number; y: number; w: number; h: number; type: "Signature" | "Initial" | "DateSigned" };
export type TemplateVersion = {
  id: string;
  agreement: string;
  pages: number;
  directory: string;
  source: "legacy" | "2026-11-24";
  // Role -> boxes in PDF points (612 x 792, top-left origin, 1-based pages). Null for legacy
  // insured-only rows, which were measured before roles existed (see LEGACY_INSURED_FIELDS).
  signerFields: Readonly<Record<SignerRole, readonly SignerBox[]>> | null;
};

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
};
// The only versions a new signing request may use.
export const CURRENT_TEMPLATES: Readonly<Record<string, string>> = {
  supplemental: "standard-2026-11-24",
  isaias: "isaias-v22",
  ale: "ale-2026-11-24",
  flood: "flood-2026-11-24",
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
export function templatePages(templateId: string): Uint8Array[] {
  const t = TEMPLATE_VERSIONS[templateId];
  if (!t) throw new Error("unknown template");
  return Array.from({ length: t.pages }, (_, i) => {
    const name = `${t.directory}/${i + 1}.png`;
    if (t.source === "legacy") return decode(agreementFiles[agreementFileIndex[name]!]!);
    return decode(templateFiles[templateFileIndex[name]!]!);
  });
}
// Private template image served behind the session gate, or null.
export function templateImage(name: string): Uint8Array | null {
  if (Object.hasOwn(agreementFileIndex, name)) return decode(agreementFiles[agreementFileIndex[name]!]!);
  if (Object.hasOwn(templateFileIndex, name)) return decode(templateFiles[templateFileIndex[name]!]!);
  return null;
}
export function hasTemplateImage(name: string): boolean {
  return Object.hasOwn(agreementFileIndex, name) || Object.hasOwn(templateFileIndex, name);
}


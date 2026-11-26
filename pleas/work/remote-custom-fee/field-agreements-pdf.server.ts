// Server-only minimal PDF writer for the signing copy of a Field Agreement.
// Each page embeds the original template PNG (8-bit RGB) as a Flate image without
// re-encoding, then draws the reviewed text lines in Helvetica-Bold (metric-compatible
// with the Arial used by the on-screen preview and print layout).

export type PdfLine = {
  page: number;
  rect: [number, number, number, number];
  lines: string[];
  size: number;
  lh: number;
  align: "center" | "top";
};

const PAGE_W = 612;
const PAGE_H = 792;
const ASCENT = 0.905; // Arial/Helvetica ascent and content height (em)
const CONTENT = 1.117;
const WIN_ANSI_EXTRA: Record<string, number> = {
  "€": 0x80,
  "‚": 0x82,
  ƒ: 0x83,
  "„": 0x84,
  "…": 0x85,
  "†": 0x86,
  "‡": 0x87,
  ˆ: 0x88,
  "‰": 0x89,
  Š: 0x8a,
  "‹": 0x8b,
  Œ: 0x8c,
  Ž: 0x8e,
  "‘": 0x91,
  "’": 0x92,
  "“": 0x93,
  "”": 0x94,
  "•": 0x95,
  "–": 0x96,
  "—": 0x97,
  "˜": 0x98,
  "™": 0x99,
  š: 0x9a,
  "›": 0x9b,
  œ: 0x9c,
  ž: 0x9e,
  Ÿ: 0x9f,
};

export function winAnsiBytes(text: string): number[] | null {
  const out: number[] = [];
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) out.push(code);
    else if (WIN_ANSI_EXTRA[ch] !== undefined) out.push(WIN_ANSI_EXTRA[ch]!);
    else return null;
  }
  return out;
}

function pdfString(bytes: number[]): string {
  let s = "(";
  for (const b of bytes) {
    if (b === 0x28 || b === 0x29 || b === 0x5c) s += "\\" + String.fromCharCode(b);
    else if (b < 0x20 || b > 0x7e) s += "\\" + b.toString(8).padStart(3, "0");
    else s += String.fromCharCode(b);
  }
  return s + ")";
}

export function parsePng(bytes: Uint8Array): { width: number; height: number; idat: Uint8Array } {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!sig.every((b, i) => bytes[i] === b)) throw new Error("not a PNG");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  let width = 0;
  let height = 0;
  const chunks: Uint8Array[] = [];
  while (offset + 8 <= bytes.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = view.getUint32(offset + 8);
      height = view.getUint32(offset + 12);
      const [depth, color, , , interlace] = data.subarray(8, 13);
      if (depth !== 8 || color !== 2 || interlace !== 0) throw new Error("unsupported PNG format");
    } else if (type === "IDAT") chunks.push(data);
    else if (type === "IEND") break;
    offset += 12 + length;
  }
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const idat = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    idat.set(c, at);
    at += c.length;
  }
  return { width, height, idat };
}

const fmt = (n: number) => (Math.round(n * 100) / 100).toString();

export function buildAgreementPdf(pages: Uint8Array[], text: PdfLine[]): Uint8Array {
  const encoder = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (chunk: Uint8Array | string) => {
    const bytes = typeof chunk === "string" ? encoder.encode(chunk) : chunk;
    parts.push(bytes);
    length += bytes.length;
  };
  // Object numbers: 1 catalog, 2 pages, 3 font, then per page: page, image, content.
  const pageObj = (i: number) => 4 + i * 3;
  const begin = (n: number) => {
    offsets[n] = length;
    push(`${n} 0 obj\n`);
  };
  push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  begin(1);
  push("<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  begin(2);
  push(
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(" ")}] >>\nendobj\n`,
  );
  begin(3);
  push(
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n",
  );
  pages.forEach((png, i) => {
    const { width, height, idat } = parsePng(png);
    const p = pageObj(i);
    begin(p);
    push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /XObject << /Im0 ${p + 1} 0 R >> /Font << /F1 3 0 R >> >> /Contents ${p + 2} 0 R >>\nendobj\n`,
    );
    begin(p + 1);
    push(
      `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 3 /BitsPerComponent 8 /Columns ${width} >> /Length ${idat.length} >>\nstream\n`,
    );
    push(idat);
    push("\nendstream\nendobj\n");
    let content = `q ${PAGE_W} 0 0 ${PAGE_H} 0 0 cm /Im0 Do Q\n0.082 0.208 0.361 rg\n`;
    for (const block of text.filter((t) => t.page === i)) {
      const [x1, y1, , y2] = block.rect;
      const lineBox = block.size * block.lh;
      const top = block.align === "center" ? y1 + (y2 - y1 - block.lines.length * lineBox) / 2 : y1;
      block.lines.forEach((line, n) => {
        if (!line) return;
        const bytes = winAnsiBytes(line);
        if (!bytes) throw new Error("unsupported characters");
        const baseline =
          top + n * lineBox + (lineBox - CONTENT * block.size) / 2 + ASCENT * block.size;
        content += `BT /F1 ${fmt(block.size)} Tf 1 0 0 1 ${fmt(x1)} ${fmt(PAGE_H - baseline)} Tm ${pdfString(bytes)} Tj ET\n`;
      });
    }
    const contentBytes = encoder.encode(content);
    begin(p + 2);
    push(`<< /Length ${contentBytes.length} >>\nstream\n`);
    push(contentBytes);
    push("\nendstream\nendobj\n");
  });
  const objectCount = 3 + pages.length * 3;
  const xref = length;
  let table = `xref\n0 ${objectCount + 1}\n0000000000 65535 f \n`;
  for (let n = 1; n <= objectCount; n++)
    table += `${String(offsets[n]).padStart(10, "0")} 00000 n \n`;
  push(table);
  push(`trailer\n<< /Size ${objectCount + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const isNum = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;

// Validates the reviewed overlay layout sent by the builder. Text that would overflow its
// box is rejected rather than clipped; only WinAnsi characters can be placed.
export function validateOverlays(input: unknown, pages = 9, fee?: { page: number; rect: readonly number[]; size: number }): PdfLine[] | { error: "invalid_request" | "does_not_fit" | "unsupported_characters" } {
  if (!Array.isArray(input) || input.length > 400) return { error: "invalid_request" };
  const overlays: PdfLine[] = [];
  for (const raw of input as unknown[]) {
    const o = raw as { page?: unknown; rect?: unknown; lines?: unknown; size?: unknown; lh?: unknown; align?: unknown };
    if (!o || typeof o !== "object" || !Number.isInteger(o.page) || !isNum(o.page, 0, pages - 1)) return { error: "invalid_request" };
    if (Object.keys(o).some((k) => !["page", "rect", "lines", "size", "lh", "align"].includes(k))) return { error: "invalid_request" };
    if (!Array.isArray(o.rect) || o.rect.length !== 4) return { error: "invalid_request" };
    const [x1, y1, x2, y2] = o.rect as unknown[];
    if (!isNum(x1, 0, 612) || !isNum(x2, 0, 612) || !isNum(y1, 0, 792) || !isNum(y2, 0, 792) || x2 <= x1 || y2 <= y1) return { error: "invalid_request" };
    // Only the template's own fee box may use the larger printed-fee size.
    const isFee = Boolean(fee && o.page === fee.page && (o.rect as unknown[]).every((v, i) => v === fee.rect[i]));
    if (typeof o.size !== "number" || (isFee ? o.size !== fee!.size : !isNum(o.size, 6, 12)) || (o.lh !== 1.1 && o.lh !== 1.25) || (o.align !== "center" && o.align !== "top")) return { error: "invalid_request" };
    if (!Array.isArray(o.lines) || o.lines.length < 1 || o.lines.length > 60) return { error: "invalid_request" };
    for (const line of o.lines as unknown[]) {
      if (typeof line !== "string" || line.length > 300 || /[\r\n]/.test(line)) return { error: "invalid_request" };
      if (!winAnsiBytes(line)) return { error: "unsupported_characters" };
    }
    if ((o.lines as string[]).length * o.size * o.lh > y2 - y1 + 0.5) return { error: "does_not_fit" };
    overlays.push({ page: o.page as number, rect: [x1, y1, x2, y2], lines: o.lines as string[], size: o.size, lh: o.lh, align: o.align });
  }
  return overlays;
}


import {
  PDFArray,
  PDFContentStream,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  decodePDFRawStream,
  type PDFPage,
} from "pdf-lib";
import { Encodings, Font, FontNames } from "@pdf-lib/standard-fonts";
import { readContent, removeShows, type FontInfo, type ShowOp } from "./contentStream";

/** The 14 standard fonts often come without a widths table; their metrics are known. */
function standardWidths(baseFont: string): ((code: number) => number | null) | null {
  const n = baseFont.replace(/^[A-Z]{6}\+/, "").replace(/[ ,-]/g, "").toLowerCase();
  const bold = /bold/.test(n);
  const italic = /italic|oblique/.test(n);
  let name: FontNames | null = null;
  if (/^(helvetica|arial)/.test(n))
    name = bold && italic ? FontNames.HelveticaBoldOblique : bold ? FontNames.HelveticaBold : italic ? FontNames.HelveticaOblique : FontNames.Helvetica;
  else if (/^times/.test(n))
    name = bold && italic ? FontNames.TimesRomanBoldItalic : bold ? FontNames.TimesRomanBold : italic ? FontNames.TimesRomanItalic : FontNames.TimesRoman;
  else if (/^courier/.test(n))
    name = bold && italic ? FontNames.CourierBoldOblique : bold ? FontNames.CourierBold : italic ? FontNames.CourierOblique : FontNames.Courier;
  else if (/^symbol/.test(n)) name = FontNames.Symbol;
  else if (/^zapfdingbats/.test(n)) name = FontNames.ZapfDingbats;
  if (!name) return null;
  const font = Font.load(name);
  const enc = name === FontNames.Symbol ? Encodings.Symbol : name === FontNames.ZapfDingbats ? Encodings.ZapfDingbats : Encodings.WinAnsi;
  const glyphs = new Map<number, string>();
  for (const cp of enc.supportedCodePoints) {
    const { code, name: g } = enc.encodeUnicodeCodePoint(cp);
    if (!glyphs.has(code)) glyphs.set(code, g);
  }
  return (code) => {
    const g = glyphs.get(code);
    const w = g ? font.getWidthOfGlyph(g) : undefined;
    return typeof w === "number" ? w : null;
  };
}

/** The page's content streams, decoded and joined. */
export function pageContentBytes(page: PDFPage): Uint8Array {
  const ctx = page.node.context;
  const contents = page.node.Contents();
  const streams: unknown[] = [];
  if (contents instanceof PDFArray) {
    for (let i = 0; i < contents.size(); i++) streams.push(ctx.lookup(contents.get(i)));
  } else if (contents) streams.push(contents);
  const parts: Uint8Array[] = [];
  for (const s of streams) {
    if (s instanceof PDFRawStream) parts.push(decodePDFRawStream(s).decode());
    else if (s instanceof PDFContentStream) parts.push(s.getUnencodedContents());
  }
  const len = parts.reduce((n, p) => n + p.length + 1, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
    out[o++] = 10;
  }
  return out;
}

const num = (v: unknown) => (v instanceof PDFNumber ? v.asNumber() : null);

function fontInfo(dict: PDFDict): FontInfo {
  const ctx = dict.context;
  const name = (k: string) => {
    const v = dict.lookup(PDFName.of(k));
    return v instanceof PDFName ? v.decodeText() : "";
  };
  const baseFont = name("BaseFont");
  const subtype = name("Subtype");

  if (subtype === "Type0") {
    const encoding = name("Encoding");
    const desc = dict.lookup(PDFName.of("DescendantFonts"), PDFArray);
    const cid = desc ? (ctx.lookup(desc.get(0)) as PDFDict) : null;
    const dw = cid ? (num(cid.lookup(PDFName.of("DW"))) ?? 1000) : 1000;
    const widths = new Map<number, number>();
    const w = cid?.lookup(PDFName.of("W"));
    if (w instanceof PDFArray) {
      const items = w.asArray().map((x) => ctx.lookup(x));
      for (let i = 0; i < items.length; ) {
        const first = num(items[i]);
        const second = items[i + 1];
        if (first == null) break;
        if (second instanceof PDFArray) {
          second.asArray().forEach((v, k) => {
            const n = num(ctx.lookup(v));
            if (n != null) widths.set(first + k, n);
          });
          i += 2;
        } else {
          const last = num(second);
          const width = num(items[i + 2]);
          if (last != null && width != null) for (let c = first; c <= last; c++) widths.set(c, width);
          i += 3;
        }
      }
    }
    const identity = encoding === "Identity-H" || encoding === "Identity-V";
    return { baseFont, bytes: 2, width: (code) => (identity ? (widths.get(code) ?? dw) : null) };
  }

  if (subtype === "Type3") return { baseFont, bytes: 1, width: () => null };

  const first = num(dict.lookup(PDFName.of("FirstChar"))) ?? 0;
  const arr = dict.lookup(PDFName.of("Widths"));
  const descriptor = dict.lookup(PDFName.of("FontDescriptor"));
  const missing = descriptor instanceof PDFDict ? (num(descriptor.lookup(PDFName.of("MissingWidth"))) ?? 0) : 0;
  if (arr instanceof PDFArray) {
    const ws = arr.asArray().map((x) => num(ctx.lookup(x)) ?? missing);
    return { baseFont, bytes: 1, width: (code) => ws[code - first] ?? missing };
  }
  return { baseFont, bytes: 1, width: standardWidths(baseFont) ?? (() => null) };
}

export function pageFonts(page: PDFPage) {
  const res = page.node.Resources();
  const fonts = res?.lookup(PDFName.of("Font"));
  const cache = new Map<string, FontInfo | null>();
  return (key: string) => {
    if (cache.has(key)) return cache.get(key)!;
    let info: FontInfo | null = null;
    if (fonts instanceof PDFDict) {
      const d = fonts.lookup(PDFName.of(key));
      if (d instanceof PDFDict) info = fontInfo(d);
    }
    cache.set(key, info);
    return info;
  };
}

export function readPage(page: PDFPage): ShowOp[] {
  return readContent(pageContentBytes(page), pageFonts(page));
}

/** Maps user space to page space (the page as seen with its own /Rotate, origin top-left), like pdf.js at scale 1. */
export function userToPage(box: { x: number; y: number; width: number; height: number }, rotate: number) {
  const x0 = box.x;
  const y0 = box.y;
  const x1 = box.x + box.width;
  const y1 = box.y + box.height;
  const r = ((rotate % 360) + 360) % 360;
  return (ux: number, uy: number): [number, number] =>
    r === 90 ? [uy - y0, ux - x0] : r === 180 ? [x1 - ux, uy - y0] : r === 270 ? [y1 - uy, x1 - ux] : [ux - x0, y1 - uy];
}

/** One line of text to take out, in page space: where its baseline runs and how big it is. */
export type EraseRect = { x0: number; x1: number; y: number; size: number };

/** Where an operator's text sits in page space, or null if it does not run left to right there. */
export function opInPage(op: ShowOp, toPage: (x: number, y: number) => [number, number]) {
  const [px0, py0] = toPage(op.x0, op.y);
  const [px1, py1] = toPage(op.x1, op.y1);
  if (Math.abs(py1 - py0) > Math.max(0.5, op.size * 0.05) || px1 < px0 - 0.01) return null;
  return { x0: px0, x1: Math.max(px1, px0 + 0.01), y: py0, size: op.size };
}

/** "inside": the operator only draws on this line; "partly": it also draws beyond it; null: elsewhere. */
export function overlap(o: { x0: number; x1: number; y: number }, r: EraseRect): "inside" | "partly" | null {
  if (Math.abs(o.y - r.y) > Math.max(1, r.size * 0.35)) return null;
  if (o.x1 < r.x0 - r.size * 0.2 || o.x0 > r.x1 + r.size * 0.2) return null;
  const slack = r.size * 0.6;
  return o.x0 >= r.x0 - slack && o.x1 <= r.x1 + slack ? "inside" : "partly";
}

/**
 * Takes the text on the given lines out of the page's content.
 * Returns, for each line, whether all of its text could be taken out; where not, the caller covers it.
 */
export function eraseText(page: PDFPage, rotate: number, rects: EraseRect[]) {
  const bytes = pageContentBytes(page);
  const ops = readContent(bytes, pageFonts(page));
  const toPage = userToPage(page.getCropBox(), rotate);
  const found = rects.map(() => false);
  const partly = rects.map(() => false);
  const remove: ShowOp[] = [];
  for (const op of ops) {
    const o = opInPage(op, toPage);
    if (!o) continue;
    let hit = false;
    rects.forEach((r, i) => {
      const k = overlap(o, r);
      if (k === "inside") {
        found[i] = true;
        hit = true;
      } else if (k === "partly") partly[i] = true;
    });
    if (hit) remove.push(op);
  }
  if (remove.length) {
    const ctx = page.node.context;
    const stream = ctx.flateStream(removeShows(bytes, remove));
    const ref: PDFRef = ctx.register(stream);
    page.node.set(PDFName.of("Contents"), ref);
  }
  return found.map((f, i) => f && !partly[i]);
}

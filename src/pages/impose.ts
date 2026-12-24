/**
 * Pages laid out on sheets for printing (several to a sheet, or a booklet to fold), and pages fitted
 * to another paper size. Points throughout.
 */
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRef,
  degrees,
  rgb,
  type PDFObject,
  type PDFPage,
} from "pdf-lib";

export { interleave } from "./interleave";

export type SheetName = "a4" | "letter" | "legal" | "a5" | "a3";

/** Paper sizes, portrait, in points. */
export const SHEETS: Record<SheetName, { label: string; w: number; h: number }> = {
  a4: { label: "A4", w: 595.28, h: 841.89 },
  letter: { label: "Carta", w: 612, h: 792 },
  legal: { label: "Oficio", w: 612, h: 1008 },
  a5: { label: "A5", w: 419.53, h: 595.28 },
  a3: { label: "A3", w: 841.89, h: 1190.55 },
};

/** The paper a page is, give or take a couple of points, or null. */
export function sheetOf(width: number, height: number): SheetName | null {
  const [a, b] = width < height ? [width, height] : [height, width];
  for (const [k, s] of Object.entries(SHEETS) as Array<[SheetName, { w: number; h: number }]>) if (Math.abs(s.w - a) < 3 && Math.abs(s.h - b) < 3) return k;
  return null;
}

export const PER_SHEET = [2, 4, 6, 9, 16] as const;
export type PerSheet = (typeof PER_SHEET)[number];

/** Columns and rows for so many pages a sheet, and whether the sheet lies on its side. */
export function grid(n: PerSheet): { cols: number; rows: number; landscape: boolean } {
  switch (n) {
    case 2:
      return { cols: 2, rows: 1, landscape: true };
    case 4:
      return { cols: 2, rows: 2, landscape: false };
    case 6:
      return { cols: 3, rows: 2, landscape: true };
    case 9:
      return { cols: 3, rows: 3, landscape: false };
    case 16:
      return { cols: 4, rows: 4, landscape: false };
  }
}

/**
 * The order of a booklet: for each side of each sheet, the page on the left and on the right
 * (null: a blank page, to make up a multiple of four). Printed on both sides, flipped on the short
 * edge, folded down the middle, the pages read in order.
 */
export function bookletOrder(count: number): Array<[number | null, number | null]> {
  const total = Math.max(4, Math.ceil(count / 4) * 4);
  const at = (i: number) => (i < count ? i : null);
  const sides: Array<[number | null, number | null]> = [];
  for (let s = 0; s < total / 4; s++) {
    sides.push([at(total - 1 - 2 * s), at(2 * s)]);
    sides.push([at(2 * s + 1), at(total - 2 - 2 * s)]);
  }
  return sides;
}

type Box = { x: number; y: number; width: number; height: number };

/** The part of a page that shows, and its turn. */
function shownBox(page: PDFPage): { box: Box; rotate: number; w: number; h: number } {
  const box = page.getCropBox();
  const rotate = ((page.getRotation().angle % 360) + 360) % 360;
  const side = rotate === 90 || rotate === 270;
  return { box, rotate, w: side ? box.height : box.width, h: side ? box.width : box.height };
}

export type ImposeOptions = { layout: PerSheet | "booklet"; sheet: SheetName; border: boolean };

/** A new PDF with the pages of `bytes` laid out on sheets. Only what the pages draw goes: annotations should be drawn in first. */
export async function impose(bytes: Uint8Array, o: ImposeOptions): Promise<Uint8Array> {
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const out = await PDFDocument.create();
  out.setProducer("Pliego");
  out.setCreator("Pliego");
  const title = src.getTitle();
  if (title) out.setTitle(title);
  const pages = src.getPages();
  const embedded = await out.embedPages(
    pages,
    pages.map((p) => {
      const b = p.getCropBox();
      return { left: b.x, bottom: b.y, right: b.x + b.width, top: b.y + b.height };
    }),
  );
  const paper = SHEETS[o.sheet];
  const booklet = o.layout === "booklet";
  const g = booklet ? { cols: 2, rows: 1, landscape: true } : grid(o.layout as PerSheet);
  const W = g.landscape ? paper.h : paper.w;
  const H = g.landscape ? paper.w : paper.h;
  // A booklet's pages meet at the fold; sheets of several pages keep a margin and a gap.
  const margin = booklet ? 0 : 18;
  const gap = booklet ? 0 : 8;
  const cellW = (W - 2 * margin - (g.cols - 1) * gap) / g.cols;
  const cellH = (H - 2 * margin - (g.rows - 1) * gap) / g.rows;
  const per = g.cols * g.rows;
  const sides: Array<Array<number | null>> = booklet
    ? bookletOrder(pages.length)
    : Array.from({ length: Math.ceil(pages.length / per) }, (_, s) => Array.from({ length: per }, (_, k) => (s * per + k < pages.length ? s * per + k : null)));
  for (const side of sides) {
    const sheet = out.addPage([W, H]);
    side.forEach((index, k) => {
      if (index === null) return;
      const col = k % g.cols;
      const row = Math.floor(k / g.cols);
      const cx = margin + col * (cellW + gap);
      const cy = H - margin - (row + 1) * cellH - row * gap;
      const { rotate, w, h } = shownBox(pages[index]);
      const s = Math.min(cellW / w, cellH / h);
      const dw = w * s;
      const dh = h * s;
      // In a booklet each page sits against the fold; elsewhere in the middle of its cell.
      const x = booklet ? (col === 0 ? cx + cellW - dw : cx) : cx + (cellW - dw) / 2;
      const y = cy + (cellH - dh) / 2;
      // Drawn turned as the page is shown: the corner the turn moves to the origin is put back.
      const shift = rotate === 90 ? [0, dh] : rotate === 180 ? [dw, dh] : rotate === 270 ? [dw, 0] : [0, 0];
      sheet.drawPage(embedded[index], { x: x + shift[0], y: y + shift[1], xScale: s, yScale: s, rotate: degrees(-rotate) });
      if (o.border) sheet.drawRectangle({ x, y, width: dw, height: dh, borderColor: rgb(0.55, 0.57, 0.62), borderWidth: 0.5 });
    });
  }
  return out.save();
}

/* ---------- Another paper size ---------- */

type Matrix = { s: number; tx: number; ty: number };

/** pdf-lib writes numbers as plain decimals; very small ones are made 0 so none comes out odd. */
const round = (v: number) => (Math.abs(v) < 1e-6 ? 0 : Math.round(v * 1e4) / 1e4);

const num = (o: PDFObject | undefined) => (o instanceof PDFNumber ? o.asNumber() : null);

/** Every pair of numbers in an array taken through the map (points given as x, y, x, y…). */
function mapPairs(doc: PDFDocument, arr: PDFArray, m: Matrix) {
  for (let i = 0; i + 1 < arr.size(); i += 2) {
    const x = num(arr.lookup(i));
    const y = num(arr.lookup(i + 1));
    if (x === null || y === null) continue;
    arr.set(i, doc.context.obj(round(x * m.s + m.tx)));
    arr.set(i + 1, doc.context.obj(round(y * m.s + m.ty)));
  }
}

/** A destination on a page ([page /XYZ left top zoom] and the like) taken through that page's map. */
function mapDest(doc: PDFDocument, dest: PDFObject | undefined, maps: Map<PDFRef, Matrix>) {
  const arr = dest instanceof PDFRef ? doc.context.lookup(dest) : dest;
  if (!(arr instanceof PDFArray) || arr.size() < 2) return;
  const target = arr.get(0);
  const m = target instanceof PDFRef ? maps.get(target) : undefined;
  if (!m) return;
  const kind = String(arr.get(1));
  const setX = (i: number) => {
    const v = num(arr.lookup(i));
    if (v !== null) arr.set(i, doc.context.obj(round(v * m.s + m.tx)));
  };
  const setY = (i: number) => {
    const v = num(arr.lookup(i));
    if (v !== null) arr.set(i, doc.context.obj(round(v * m.s + m.ty)));
  };
  if (kind === "/XYZ" || kind === "/FitR") {
    setX(2);
    setY(3);
  }
  if (kind === "/FitR") {
    setX(4);
    setY(5);
  }
  if (kind === "/FitH" || kind === "/FitBH") setY(2);
  if (kind === "/FitV" || kind === "/FitBV") setX(2);
}

/**
 * Every page made the size of a paper, lying the way it is shown, with what it shows scaled to fit
 * without being stretched and centred. Annotations, fields, links and bookmarks move with it.
 */
export function fitToSheet(doc: PDFDocument, name: SheetName): number {
  const paper = SHEETS[name];
  const maps = new Map<PDFRef, Matrix>();
  let changed = 0;
  for (const page of doc.getPages()) {
    const { box, rotate, w, h } = shownBox(page);
    const wide = w > h;
    // The paper as the page is shown, then as it is stored (before its turn).
    const sw = wide ? paper.h : paper.w;
    const sh = wide ? paper.w : paper.h;
    const side = rotate === 90 || rotate === 270;
    const TW = side ? sh : sw;
    const TH = side ? sw : sh;
    if (Math.abs(TW - box.width) < 0.5 && Math.abs(TH - box.height) < 0.5 && Math.abs(box.x) < 0.01 && Math.abs(box.y) < 0.01) continue;
    const s = Math.min(TW / box.width, TH / box.height);
    const m = { s, tx: (TW - box.width * s) / 2 - box.x * s, ty: (TH - box.height * s) / 2 - box.y * s };
    maps.set(page.ref, m);
    // Numbers in a content stream are plain decimals: no exponents.
    const n = (v: number) => (Math.abs(v) < 1e-6 ? "0" : v.toFixed(6).replace(/\.?0+$/, ""));
    const start = doc.context.register(doc.context.flateStream(`q ${n(m.s)} 0 0 ${n(m.s)} ${n(m.tx)} ${n(m.ty)} cm\n`));
    const end = doc.context.register(doc.context.flateStream("\nQ"));
    // A page's drawing may be one stream or a list: made a list, so the two can go round it.
    const contents = page.node.get(PDFName.of("Contents"));
    const list = contents === undefined ? doc.context.obj([]) : page.node.lookup(PDFName.of("Contents")) instanceof PDFArray ? null : doc.context.obj([contents]);
    if (list) page.node.set(PDFName.of("Contents"), list);
    if (!page.node.wrapContentStreams(start, end)) throw new Error("the page's drawing could not be scaled");
    page.setMediaBox(0, 0, TW, TH);
    for (const k of ["CropBox", "TrimBox", "BleedBox", "ArtBox"]) page.node.delete(PDFName.of(k));
    const annots = page.node.Annots();
    for (let i = 0; i < (annots?.size() ?? 0); i++) {
      const a = annots!.lookup(i);
      if (!(a instanceof PDFDict)) continue;
      for (const key of ["Rect", "QuadPoints", "Vertices", "L", "CL"]) {
        const v = a.lookup(PDFName.of(key));
        if (v instanceof PDFArray) mapPairs(doc, v, m);
      }
      const ink = a.lookup(PDFName.of("InkList"));
      if (ink instanceof PDFArray) for (let j = 0; j < ink.size(); j++) {
        const path = ink.lookup(j);
        if (path instanceof PDFArray) mapPairs(doc, path, m);
      }
      // Borders and rounded clouds keep their look: their widths are in the annotation's own drawing.
      const rd = a.lookup(PDFName.of("RD"));
      if (rd instanceof PDFArray) for (let j = 0; j < rd.size(); j++) {
        const v = num(rd.lookup(j));
        if (v !== null) rd.set(j, doc.context.obj(round(v * m.s)));
      }
    }
    changed++;
  }
  if (!changed) return 0;
  // Places on the pages that links and bookmarks lead to.
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    for (let i = 0; i < (annots?.size() ?? 0); i++) {
      const a = annots!.lookup(i);
      if (!(a instanceof PDFDict)) continue;
      mapDest(doc, a.get(PDFName.of("Dest")), maps);
      const action = a.lookup(PDFName.of("A"));
      if (action instanceof PDFDict) mapDest(doc, action.get(PDFName.of("D")), maps);
    }
  }
  const outlines = doc.catalog.lookup(PDFName.of("Outlines"));
  const walk = (item: PDFObject | undefined, depth: number) => {
    let node = item instanceof PDFRef ? doc.context.lookup(item) : item;
    for (let guard = 0; node instanceof PDFDict && guard < 10_000; guard++) {
      mapDest(doc, node.get(PDFName.of("Dest")), maps);
      const action = node.lookup(PDFName.of("A"));
      if (action instanceof PDFDict) mapDest(doc, action.get(PDFName.of("D")), maps);
      if (depth < 32) walk(node.get(PDFName.of("First")), depth + 1);
      const next = node.get(PDFName.of("Next"));
      node = next instanceof PDFRef ? doc.context.lookup(next) : undefined;
    }
  };
  if (outlines instanceof PDFDict) walk(outlines.get(PDFName.of("First")), 0);
  return changed;
}

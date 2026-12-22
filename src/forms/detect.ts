import type { PDFDocumentProxy } from "pdfjs-dist";
import type { Box } from "../annotations/types";
import type { Glyph } from "../annotations/highlightText";

/**
 * Finds where a flat form (printed, or made without fields) asks to be filled in: lines to write
 * on, empty boxes and small squares to tick. It looks at the page as drawn, so lines made of
 * underscores, drawn with vector strokes or scanned all count. Labels come from the text beside.
 */

export type Suggestion = { kind: "text" | "checkbox"; box: Box; multiline: boolean; label: string };

/** What a label says the field is for: a date, a signature, an email, a phone number. */
export function purpose(label: string): "date" | "signature" | "email" | "phone" | null {
  const l = label.toLowerCase();
  if (/\b(fecha|date)\b/.test(l)) return "date";
  if (/\b(firma|signature)\b/.test(l)) return "signature";
  if (/\b(correo|e-?mail)\b/.test(l)) return "email";
  if (/\b(tel[eé]fono|celular|m[oó]vil|phone|tel)\b/.test(l)) return "phone";
  return null;
}

type Img = { width: number; height: number; data: Uint8ClampedArray | Uint8Array };
type Seg = { a0: number; a1: number; b0: number; b1: number };

/** Pixels per point the page is looked at. */
export const DETECT_SCALE = 2;

function darkMask(img: Img) {
  const { width, height, data } = img;
  const m = new Uint8Array(width * height);
  for (let i = 0, p = 0; p < m.length; i += 4, p++) {
    if (data[i + 3] < 128) continue;
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    if (lum < 150) m[p] = 1;
  }
  return m;
}

/**
 * Straight strokes along one direction: runs of ink at least `minLen` long, stacked into
 * segments no thicker than `maxThick`. a = along the stroke, b = across it.
 */
function strokes(mask: Uint8Array, w: number, h: number, horizontal: boolean, minLen: number, maxThick: number): Seg[] {
  const [along, across] = horizontal ? [w, h] : [h, w];
  const at = horizontal ? (a: number, b: number) => mask[b * w + a] : (a: number, b: number) => mask[a * w + b];
  const done: Seg[] = [];
  let open: Seg[] = [];
  for (let b = 0; b < across; b++) {
    const runs: Array<[number, number]> = [];
    let start = -1;
    for (let a = 0; a <= along; a++) {
      const on = a < along && at(a, b) === 1;
      if (on && start < 0) start = a;
      if (!on && start >= 0) {
        if (a - start >= minLen) runs.push([start, a - 1]);
        start = -1;
      }
    }
    const next: Seg[] = [];
    for (const [a0, a1] of runs) {
      const s = open.find((o) => Math.abs(o.a0 - a0) <= 2 && Math.abs(o.a1 - a1) <= 2 && o.b1 === b - 1);
      if (s) {
        s.b1 = b;
        s.a0 = Math.min(s.a0, a0);
        s.a1 = Math.max(s.a1, a1);
        next.push(s);
      } else next.push({ a0, a1, b0: b, b1: b });
    }
    for (const o of open) if (!next.includes(o)) done.push(o);
    open = next;
  }
  done.push(...open);
  return done.filter((s) => s.b1 - s.b0 + 1 <= maxThick);
}

function inkIn(mask: Uint8Array, w: number, x0: number, y0: number, x1: number, y1: number) {
  let n = 0;
  let total = 0;
  for (let y = Math.max(0, Math.round(y0)); y <= Math.round(y1); y++)
    for (let x = Math.max(0, Math.round(x0)); x <= Math.round(x1); x++) {
      total++;
      if (mask[y * w + x]) n++;
    }
  return total ? n / total : 1;
}

type Shape = { kind: "text" | "checkbox"; box: Box; multiline: boolean };

/** The empty boxes, squares and writing lines of a page drawn at `scale` pixels per point. */
export function findShapes(img: Img, scale = DETECT_SCALE): Shape[] {
  const { width: w, height: h } = img;
  const mask = darkMask(img);
  const pt = (v: number) => v / scale;
  const hs = strokes(mask, w, h, true, Math.round(5 * scale), Math.round(3 * scale));
  const vs = strokes(mask, w, h, false, Math.round(5 * scale), Math.round(3 * scale));
  const shapes: Shape[] = [];
  const edges = new Set<Seg>();
  const tol = Math.max(2, Math.round(1.5 * scale));

  // Boxes: a top and a bottom stroke with vertical strokes joining them; consecutive verticals make cells.
  for (const top of hs) {
    // The next stroke down that shares some width with this one closes the row.
    const below = hs
      .filter((b) => b !== top && b.b0 > top.b1 + 3 * scale && b.b0 - top.b1 < 140 * scale && Math.min(b.a1, top.a1) - Math.max(b.a0, top.a0) > 4 * scale)
      .sort((a, b) => a.b0 - b.b0)
      .slice(0, 8);
    for (const bottom of below) {
      const lo = Math.max(top.a0, bottom.a0) - tol;
      const hi = Math.min(top.a1, bottom.a1) + tol;
      const sides = vs
        .filter((v) => v.b0 >= lo && v.b1 <= hi && v.a0 <= top.b1 + tol && v.a1 >= bottom.b0 - tol)
        .sort((a, b) => a.b0 - b.b0);
      if (sides.length < 2) continue;
      let found = false;
      for (let i = 0; i + 1 < sides.length; i++) {
        const l = sides[i];
        const r = sides[i + 1];
        const x0 = l.b1 + 1;
        const x1 = r.b0 - 1;
        const y0 = top.b1 + 1;
        const y1 = bottom.b0 - 1;
        if (x1 - x0 < 4 * scale || y1 - y0 < 4 * scale) continue;
        // Another stroke across the middle of this cell: it belongs to a smaller row.
        if (hs.some((s) => s !== top && s !== bottom && s.b0 > y0 + 2 && s.b1 < y1 - 2 && s.a0 <= x0 + tol && s.a1 >= x1 - tol)) continue;
        found = true;
        const inset = Math.max(2, Math.round(scale));
        if (inkIn(mask, w, x0 + inset, y0 + inset, x1 - inset, y1 - inset) > 0.004) continue;
        const box = { x: pt(x0), y: pt(y0), w: pt(x1 - x0 + 1), h: pt(y1 - y0 + 1) };
        const square = box.w >= 5 && box.w <= 24 && box.h >= 5 && box.h <= 24 && Math.abs(box.w - box.h) <= 3;
        if (square) shapes.push({ kind: "checkbox", box, multiline: false });
        else if (box.h >= 10 && box.w >= 24 && !(box.w > pt(w) * 0.85 && box.h > pt(h) * 0.4))
          shapes.push({ kind: "text", box, multiline: box.h >= 36 });
        else continue;
        edges.add(top);
        edges.add(bottom);
      }
      if (found) break;
    }
  }

  // Lines to write on: thin strokes with room above them and no box around. Pieces on one baseline
  // close together ("__ / __ / ____") make one line.
  const pieces = hs
    .filter((s) => !edges.has(s) && s.a1 - s.a0 >= 8 * scale)
    .filter((s) => !shapes.some((sh) => sh.kind === "text" && pt(s.b0) >= sh.box.y - 1 && pt(s.b0) <= sh.box.y + sh.box.h + 1 && pt(s.a0) >= sh.box.x - 2 && pt(s.a1) <= sh.box.x + sh.box.w + 2))
    .sort((a, b) => a.b0 - b.b0 || a.a0 - b.a0);
  const lines: Seg[][] = [];
  for (const s of pieces) {
    const last = lines.find((l) => Math.abs(l[0].b0 - s.b0) <= 2 && s.a0 - l[l.length - 1].a1 > 0 && s.a0 - l[l.length - 1].a1 <= 14 * scale);
    if (last) last.push(s);
    else lines.push([s]);
  }
  for (const line of lines) {
    const a0 = line[0].a0;
    const a1 = line[line.length - 1].a1;
    const b0 = Math.min(...line.map((s) => s.b0));
    if (a1 - a0 < 30 * scale) continue;
    // The room above each piece: the least of them is the field's height.
    let room = Infinity;
    const max = Math.round(20 * scale);
    for (const s of line) {
      let r = 0;
      for (let y = s.b0 - 2; y >= Math.max(0, s.b0 - 2 - max); y--) {
        if (inkIn(mask, w, s.a0, y, s.a1, y) > 0.02) break;
        r++;
      }
      room = Math.min(room, r);
    }
    if (room < 10 * scale) continue;
    const hh = Math.min(room, Math.round(18 * scale));
    shapes.push({ kind: "text", box: { x: pt(a0), y: pt(b0 - 1 - hh), w: pt(a1 - a0 + 1), h: pt(hh) }, multiline: false });
  }
  return shapes;
}

const overlaps = (a: Box, b: Box) => {
  const ix = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const iy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return ix > 0 && iy > 0 && (ix * iy) / Math.min(a.w * a.h, b.w * b.h) > 0.3;
};

const FILLER = /^[_.…\-–—\s/|]$/;

/** The words that name a field: before it on its line, after it for a tick box, or just above it. */
export function labelFor(box: Box, kind: Shape["kind"], glyphs: Glyph[]): string {
  const upright = glyphs.filter((g) => g.ux === 1 && g.uy === 0 && !FILLER.test(g.ch));
  const onLine = upright.filter((g) => {
    const mid = (g.top + g.bottom) / 2;
    return mid >= box.y - g.size * 0.4 && mid <= box.y + box.h + g.size * 0.4;
  });
  const words = (list: Glyph[], from: "end" | "start") => {
    // Characters next to each other, walking away from the field until a wide gap.
    const sorted = [...list].sort((a, b) => a.x0 - b.x0);
    if (from === "end") sorted.reverse();
    const out: Glyph[] = [];
    for (const g of sorted) {
      const prev = out[out.length - 1];
      if (prev) {
        const gap = from === "end" ? prev.x0 - g.x1 : g.x0 - prev.x1;
        if (gap > g.size * 1.2 || Math.abs((g.top + g.bottom) / 2 - (prev.top + prev.bottom) / 2) > g.size * 0.5) break;
      }
      out.push(g);
    }
    if (from === "end") out.reverse();
    let s = "";
    out.forEach((g, i) => {
      if (i && g.x0 - out[i - 1].x1 > g.size * 0.15) s += " ";
      s += g.ch;
    });
    return s.replace(/\s+/g, " ").trim();
  };
  const clean = (s: string) => s.replace(/[:：]\s*$/, "").replace(/^[\s•·\-–—]+|[\s\-–—]+$/g, "").trim();
  const left = onLine.filter((g) => g.x1 <= box.x + 2 && box.x - g.x1 < 160);
  const right = onLine.filter((g) => g.x0 >= box.x + box.w - 2 && g.x0 - (box.x + box.w) < 160);
  if (kind === "checkbox" && right.some((g) => g.x0 - (box.x + box.w) < 24)) {
    const r = clean(words(right, "start"));
    if (r) return r;
  }
  const l = clean(words(left, "end"));
  if (l) return l;
  // The nearest line above, over the field: a label on top, or a table column's heading.
  const above = upright.filter((g) => g.bottom <= box.y + 1 && box.y - g.bottom < 90 && g.x0 >= box.x - 4 && g.x1 <= box.x + box.w + 4);
  if (above.length) {
    const line = Math.max(...above.map((g) => g.bottom));
    const a = clean(words(above.filter((g) => Math.abs(g.bottom - line) < 2 && g.x0 >= box.x - 4), "start"));
    if (a) return a;
  }
  return "";
}

/** Suggestions for a page: its shapes, minus places that already have a field, each with a label. */
export function suggest(shapes: Shape[], glyphs: Glyph[], existing: Box[]): Suggestion[] {
  const out: Suggestion[] = [];
  for (const s of shapes) {
    if (existing.some((b) => overlaps(b, s.box)) || out.some((o) => overlaps(o.box, s.box))) continue;
    out.push({ ...s, label: labelFor(s.box, s.kind, glyphs) });
  }
  return out.sort((a, b) => (Math.abs(a.box.y - b.box.y) < 4 ? a.box.x - b.box.x : a.box.y - b.box.y));
}

/** Draws the page (browser only) and finds its fields. */
export async function detectPage(proxy: PDFDocumentProxy, index: number, glyphs: Glyph[], existing: Box[]): Promise<Suggestion[]> {
  const page = await proxy.getPage(index + 1);
  const vp = page.getViewport({ scale: DETECT_SCALE });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(vp.width);
  canvas.height = Math.ceil(vp.height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  // Form fields the file already has are left out of the drawing: their boxes are not new fields.
  const { AnnotationMode } = await import("pdfjs-dist");
  await page.render({ canvas, viewport: vp, annotationMode: AnnotationMode.DISABLE }).promise;
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  canvas.width = canvas.height = 0;
  return suggest(findShapes(img), glyphs, existing);
}

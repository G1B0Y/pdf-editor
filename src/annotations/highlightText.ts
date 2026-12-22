import { Util, type PDFDocumentProxy } from "pdfjs-dist";
import type { TextLine } from "../textedit/lines";
import type { Box } from "./types";

/**
 * The highlighter follows the page's own text: every character with its place on the page,
 * in page space (points, origin top-left, page's own rotation applied), in reading order.
 * Text may run in any of the four directions of the page (sideways on a page turned by the user).
 */
export type Glyph = {
  ch: string;
  /** The character's box on the page, a line of type tall. */
  x0: number;
  x1: number;
  top: number;
  bottom: number;
  size: number;
  /** Which way its line runs, as a unit vector, and where along and across that direction it is. */
  ux: number;
  uy: number;
  /** Start and end along the line's direction. */
  a0: number;
  a1: number;
  /** Where the baseline is, across the line's direction. */
  base: number;
};

type Item = { str: string; transform: number[]; width: number; fontName?: string };
type Style = { fontFamily?: string; ascent?: number; descent?: number; vertical?: boolean };

/** Width of each character of a run, in any unit: they are scaled to the run's width. */
export type Measure = (text: string, family: string) => number[];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

type Run = {
  str: string;
  /** Baseline origin, direction (unit) and up (unit, towards the ascent). */
  ox: number;
  oy: number;
  ux: number;
  uy: number;
  vx: number;
  vy: number;
  width: number;
  size: number;
  ascent: number;
  descent: number;
  widths: number[];
};

/** Splits a run of text into characters spread over its width, in proportion to how wide each one is. */
function spread(out: Glyph[], r: Run) {
  const chars = [...r.str];
  const total = r.widths.reduce((s, w) => s + w, 0);
  const unit = total > 0 ? r.width / total : 0;
  const up = r.ascent * r.size;
  const down = r.descent * r.size;
  // Across the line: the baseline's position on the perpendicular of the direction.
  const base = r.ox * -r.uy + r.oy * r.ux;
  const along0 = r.ox * r.ux + r.oy * r.uy;
  let d = 0;
  chars.forEach((ch, i) => {
    const w = unit ? r.widths[i] * unit : r.width / chars.length;
    const sx = r.ox + r.ux * d;
    const sy = r.oy + r.uy * d;
    const ex = sx + r.ux * w;
    const ey = sy + r.uy * w;
    const xs = [sx + r.vx * up, ex + r.vx * up, sx - r.vx * down, ex - r.vx * down];
    const ys = [sy + r.vy * up, ey + r.vy * up, sy - r.vy * down, ey - r.vy * down];
    out.push({
      ch,
      x0: Math.min(...xs),
      x1: Math.max(...xs),
      top: Math.min(...ys),
      bottom: Math.max(...ys),
      size: r.size,
      ux: r.ux,
      uy: r.uy,
      a0: along0 + d,
      a1: along0 + d + w,
      base,
    });
    d += w;
  });
}

/** The characters of a page's text content (pdf.js items), in the order the page draws them. */
export function glyphsFromItems(items: Item[], styles: Record<string, Style>, viewport: number[], measure: Measure): Glyph[] {
  const out: Glyph[] = [];
  for (const it of items) {
    if (!("str" in it) || !it.str || !it.str.trim()) continue;
    const t = Util.transform(viewport, it.transform);
    const len = Math.hypot(t[0], t[1]);
    const size = Math.hypot(t[2], t[3]);
    if (size < 1 || !len || !(it.width > 0)) continue;
    const ux = t[0] / len;
    const uy = t[1] / len;
    // Text along the page's edges only: across, up or down the page as seen.
    if (Math.min(Math.abs(ux), Math.abs(uy)) > 0.01) continue;
    const st = (it.fontName && styles[it.fontName]) || {};
    if (st.vertical) continue;
    // Fonts report odd metrics now and then: keep them to what a line of type looks like.
    const ascent = clamp(st.ascent && st.ascent > 0 ? st.ascent : 0.8, 0.65, 1);
    const descent = clamp(st.descent ? Math.abs(st.descent) : 0.2, 0.12, 0.3);
    spread(out, {
      str: it.str,
      ox: t[4],
      oy: t[5],
      ux: Math.round(ux),
      uy: Math.round(uy),
      vx: t[2] / size,
      vy: t[3] / size,
      width: it.width,
      size,
      ascent,
      descent,
      widths: measure(it.str, st.fontFamily ?? "sans-serif"),
    });
  }
  return out;
}

/** The characters of lines read by OCR. */
export function glyphsFromLines(lines: TextLine[], measure: Measure): Glyph[] {
  const out: Glyph[] = [];
  for (const l of lines)
    if (l.text.trim())
      spread(out, {
        str: l.text,
        ox: l.x0,
        oy: l.y,
        ux: 1,
        uy: 0,
        vx: 0,
        vy: -1,
        width: l.x1 - l.x0,
        size: l.size,
        ascent: 0.78,
        descent: 0.24,
        widths: measure(l.text, "sans-serif"),
      });
  return out;
}

/** In the browser, characters are measured with the page's font family on a canvas. */
let ctx: CanvasRenderingContext2D | null = null;
export const canvasMeasure: Measure = (text, family) => {
  // Outside a browser (tests, workers) every character counts the same.
  if (typeof document === "undefined") return [...text].map(() => 1);
  ctx ??= document.createElement("canvas").getContext("2d");
  if (!ctx) return [...text].map(() => 1);
  ctx.font = `100px ${family}`;
  return [...text].map((ch) => ctx!.measureText(ch).width);
};

const cache = new Map<string, Promise<Glyph[]>>();

/** The characters of one page of a document, read once. */
export function pageGlyphs(docId: string, proxy: PDFDocumentProxy, index: number): Promise<Glyph[]> {
  const key = `${docId}:${index}`;
  let p = cache.get(key);
  if (!p) {
    p = (async () => {
      const page = await proxy.getPage(index + 1);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      return glyphsFromItems(tc.items as Item[], tc.styles as Record<string, Style>, vp.transform, canvasMeasure);
    })();
    p.catch(() => cache.delete(key));
    cache.set(key, p);
  }
  return p;
}

export const isSpace = (g: Glyph) => !g.ch.trim();

/** How far a point is from a character's box, with distance across the line counting double, so the line wins. */
function distance(g: Glyph, x: number, y: number) {
  const dx = Math.max(g.x0 - x, 0, x - g.x1);
  const dy = Math.max(g.top - y, 0, y - g.bottom);
  // Lines across the page are told apart vertically; lines running up or down, horizontally.
  return g.ux ? Math.hypot(dx, dy * 2) : Math.hypot(dx * 2, dy);
}

/**
 * The character under a point. With `near`, only one within about half a line of the point counts
 * (a press away from the text draws a free box); without it, the closest one anywhere.
 */
export function glyphAt(glyphs: Glyph[], x: number, y: number, near = false): number {
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < glyphs.length; i++) {
    const g = glyphs[i];
    if (isSpace(g)) continue;
    const d = distance(g, x, y);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  if (best >= 0 && near && bestD > glyphs[best].size * 0.6) return -1;
  return best;
}

/** b follows a on the same line: same direction, same baseline, and not far after it. */
export const sameLine = (a: Glyph, b: Glyph) =>
  a.ux === b.ux &&
  a.uy === b.uy &&
  Math.abs(a.base - b.base) < Math.max(a.size, b.size) * 0.35 &&
  b.a0 > a.a0 - a.size * 0.1 &&
  b.a0 - a.a1 < Math.max(a.size, b.size) * 1.5;

/** No gap between two characters: they belong to one word. */
export const touching = (a: Glyph, b: Glyph) => b.a0 - a.a1 < b.size * 0.15;

/** The word around a character: the letters next to it on its line, without the spaces. */
export function wordAt(glyphs: Glyph[], i: number): [number, number] {
  let a = i;
  let b = i;
  while (a > 0 && !isSpace(glyphs[a - 1]) && sameLine(glyphs[a - 1], glyphs[a]) && touching(glyphs[a - 1], glyphs[a])) a--;
  while (b < glyphs.length - 1 && !isSpace(glyphs[b + 1]) && sameLine(glyphs[b], glyphs[b + 1]) && touching(glyphs[b], glyphs[b + 1])) b++;
  return [a, b];
}

/** One box per line for the characters from i to j (either order), with the spaces between words. */
export function rangeRects(glyphs: Glyph[], i: number, j: number): Box[] {
  const [from, to] = i <= j ? [i, j] : [j, i];
  const boxes: Box[] = [];
  let cur: { x0: number; x1: number; top: number; bottom: number; last: Glyph } | null = null;
  // A line's box spans its characters' boxes, whichever way the line runs.
  const flush = () => {
    if (cur) boxes.push({ x: cur.x0, y: cur.top, w: cur.x1 - cur.x0, h: cur.bottom - cur.top });
    cur = null;
  };
  for (let k = from; k <= to; k++) {
    const g = glyphs[k];
    // Spaces join the words around them but never start or end a box.
    if (!g || isSpace(g)) continue;
    if (cur && sameLine(cur.last, g)) {
      cur.x0 = Math.min(cur.x0, g.x0);
      cur.x1 = Math.max(cur.x1, g.x1);
      cur.top = Math.min(cur.top, g.top);
      cur.bottom = Math.max(cur.bottom, g.bottom);
      cur.last = g;
    } else {
      flush();
      cur = { x0: g.x0, x1: g.x1, top: g.top, bottom: g.bottom, last: g };
    }
  }
  flush();
  return boxes;
}

/** The text between two characters, to name the highlight. */
export function rangeText(glyphs: Glyph[], i: number, j: number): string {
  const [from, to] = i <= j ? [i, j] : [j, i];
  let s = "";
  for (let k = from; k <= to; k++) {
    const g = glyphs[k];
    const prev = glyphs[k - 1];
    if (k > from && prev && !sameLine(prev, g) && !/\s$/.test(s)) s += " ";
    else if (k > from && prev && !touching(prev, g) && !/\s$/.test(s) && !isSpace(g)) s += " ";
    s += g.ch;
  }
  return s.replace(/\s+/g, " ").trim();
}

import { Util, type PDFDocumentProxy } from "pdfjs-dist";
import type { PDFDocument } from "pdf-lib";
import { opInPage, overlap, readPage, userToPage } from "./pdfPage";
import type { ShowOp } from "./contentStream";
import { localId } from "../annotations/fonts";

/** One line of existing text, in page space (points, origin top-left, page's own rotation applied). */
export type TextLine = {
  id: string;
  text: string;
  x0: number;
  x1: number;
  /** Baseline. */
  y: number;
  size: number;
};

/** A paragraph: lines of the same size, aligned on the left, evenly spaced. */
export type TextBlock = { id: string; lines: TextLine[]; x0: number; x1: number; leading: number; size: number };

type Item = { str: string; transform: number[]; width: number; hasEOL?: boolean };

const linesCache = new Map<string, Promise<{ lines: TextLine[]; blocks: TextBlock[] }>>();

export function getTextLines(docId: string, proxy: PDFDocumentProxy, index: number) {
  const key = `${docId}:${index}`;
  let p = linesCache.get(key);
  if (!p) {
    p = extract(proxy, index);
    linesCache.set(key, p);
  }
  return p;
}

async function extract(proxy: PDFDocumentProxy, index: number) {
  const page = await proxy.getPage(index + 1);
  const vp = page.getViewport({ scale: 1 });
  const tc = await page.getTextContent();
  type Run = { str: string; x0: number; x1: number; y: number; size: number };
  const runs: Run[] = [];
  for (const raw of tc.items as Item[]) {
    // Spaces carry no position worth keeping: gaps between words are measured instead.
    if (!("str" in raw) || !raw.str.trim()) continue;
    const t = Util.transform(vp.transform, raw.transform);
    // Only text that runs left to right on the page as seen.
    if (Math.abs(t[1]) > 0.01 * Math.abs(t[0]) || t[0] <= 0) continue;
    const size = Math.hypot(t[2], t[3]);
    if (size < 1) continue;
    runs.push({ str: raw.str, x0: t[4], x1: t[4] + raw.width, y: t[5], size });
  }
  runs.sort((a, b) => a.y - b.y || a.x0 - b.x0);

  const lines: TextLine[] = [];
  let cur: (TextLine & { last: Run }) | null = null;
  let n = 0;
  for (const r of runs) {
    const sameLine =
      cur && Math.abs(r.y - cur.y) < Math.max(cur.size, r.size) * 0.3 && r.x0 - cur.x1 < Math.max(cur.size, r.size) * 2 && r.x0 > cur.x0;
    if (cur && sameLine) {
      const gap = r.x0 - cur.x1;
      const needsSpace = gap > cur.size * 0.15 && !/\s$/.test(cur.text) && !/^\s/.test(r.str);
      cur.text += (needsSpace ? " " : "") + r.str;
      cur.x1 = Math.max(cur.x1, r.x1);
      cur.size = Math.max(cur.size, r.size);
      cur.last = r;
    } else {
      if (cur) lines.push(stripLast(cur));
      cur = { id: `l${index}-${n++}`, text: r.str, x0: r.x0, x1: r.x1, y: r.y, size: r.size, last: r };
    }
  }
  if (cur) lines.push(stripLast(cur));
  const clean = lines.filter((l) => l.text.trim());
  return { lines: clean, blocks: toBlocks(clean, index) };
}

function stripLast({ last: _last, ...l }: TextLine & { last: unknown }): TextLine {
  return { ...l, text: l.text.replace(/\s+$/, "") };
}

/** Groups lines into paragraphs. OCR guesses sizes, so it passes a looser size tolerance. */
export function toBlocks(lines: TextLine[], index: number, sizeTolerance = 0.12): TextBlock[] {
  const sorted = [...lines].sort((a, b) => a.y - b.y || a.x0 - b.x0);
  const used = new Set<string>();
  const blocks: TextBlock[] = [];
  let n = 0;
  for (const first of sorted) {
    if (used.has(first.id)) continue;
    const group = [first];
    used.add(first.id);
    let gap = 0;
    for (const next of sorted) {
      if (used.has(next.id)) continue;
      const prev = group[group.length - 1];
      const d = next.y - prev.y;
      if (d <= 0) continue;
      if (d > prev.size * 1.9) break;
      const sameSize = Math.abs(next.size - prev.size) < prev.size * sizeTolerance;
      const aligned = Math.abs(next.x0 - first.x0) < first.size * 0.6;
      const even = !gap || Math.abs(d - gap) < prev.size * 0.25;
      if (sameSize && aligned && even) {
        group.push(next);
        used.add(next.id);
        gap = gap || d;
      }
    }
    const size = first.size;
    blocks.push({
      id: `b${index}-${n++}`,
      lines: group,
      x0: Math.min(...group.map((l) => l.x0)),
      x1: Math.max(...group.map((l) => l.x1)),
      leading: group.length > 1 ? gap / size : 1.2,
      size,
    });
  }
  return blocks;
}

/** Joins a paragraph's lines into running text, rejoining words split with a hyphen. */
export function blockText(b: TextBlock) {
  let s = "";
  for (const l of b.lines) {
    if (!s) s = l.text;
    else if (/[a-záéíóúñü]-$/i.test(s)) s = s.slice(0, -1) + l.text;
    else s += " " + l.text;
  }
  return s;
}

/* ---------- Style of existing text ---------- */

export type LineStyle = { font: string; bold: boolean; italic: boolean; color: string; size: number; baseFont: string };

const opsCache = new Map<string, Promise<{ ops: ShowOp[]; toPage: (x: number, y: number) => [number, number] }>>();

export function pageOps(docId: string, lib: Promise<PDFDocument>, index: number, rotate: number) {
  const key = `${docId}:${index}`;
  let p = opsCache.get(key);
  if (!p) {
    p = lib.then((doc) => {
      const page = doc.getPage(index);
      return { ops: readPage(page), toPage: userToPage(page.getCropBox(), rotate) };
    });
    opsCache.set(key, p);
  }
  return p;
}

function normalize(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Picks the closest font Pliego can write with: one of the user's fonts if it matches, else a bundled family. */
export function matchFont(baseFont: string, localFamilies: string[]) {
  const name = baseFont.replace(/^[A-Z]{6}\+/, "");
  const bold = /bold|black|heavy|semibold|demi/i.test(name);
  const italic = /italic|oblique|kursiv/i.test(name);
  const family = name.split(/[-,]/)[0].replace(/(PSMT|PS|MT)$/, "");
  const want = normalize(family);
  if (want) {
    const hit = localFamilies.find((f) => normalize(f) === want) ?? localFamilies.find((f) => want.startsWith(normalize(f)) && normalize(f).length > 3);
    if (hit) return { font: localId(hit), bold, italic };
  }
  const font = /times|serif|georgia|garamond|cambria|roman|book|minion|palatino|caslon|tinos/i.test(name) && !/sans/i.test(name)
    ? "serif"
    : /courier|mono|consol|code|cousine/i.test(name)
      ? "mono"
      : "sans";
  return { font, bold, italic };
}

export async function lineStyle(
  docId: string,
  lib: Promise<PDFDocument>,
  index: number,
  rotate: number,
  line: TextLine,
  localFamilies: string[],
): Promise<LineStyle> {
  try {
    const { ops, toPage } = await pageOps(docId, lib, index, rotate);
    const op = ops.find((o) => {
      const p = opInPage(o, toPage);
      return p && overlap(p, line);
    });
    if (op) {
      const m = matchFont(op.baseFont, localFamilies);
      return { ...m, color: op.fill, size: Math.round(op.size * 10) / 10, baseFont: op.baseFont };
    }
  } catch {
    /* fall through */
  }
  return { font: "sans", bold: false, italic: false, color: "#000000", size: Math.round(line.size * 10) / 10, baseFont: "" };
}


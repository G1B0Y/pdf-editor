/**
 * Turns the words of PDF pages (pieces of text at positions) back into lines and paragraphs, with
 * their alignment, indents, spacing and type, ready to be written as a Word document or as text.
 */

export type Family = "sans" | "serif" | "mono";

/** A piece of text as the page draws it. Points, top-left origin, the page as seen. */
export type Piece = {
  str: string;
  x: number;
  /** Baseline. */
  y: number;
  w: number;
  size: number;
  font: string;
  family: Family;
  bold: boolean;
  italic: boolean;
  /** "#rrggbb"; none for black. */
  color?: string;
};

/** A picture drawn on a page, already saved as PNG or JPEG. */
export type Picture = { x: number; y: number; w: number; h: number; bytes: Uint8Array; mime: "image/png" | "image/jpeg" };

export type PageContent = { width: number; height: number; pieces: Piece[]; pictures: Picture[] };

export type Run = { text: string; size: number; font: string; family: Family; bold: boolean; italic: boolean; color?: string };

/** `tabs`: where the parts of a line set apart by a wide gap start (a column), from the page's left edge. */
export type Line = { x0: number; x1: number; y: number; size: number; runs: Run[]; tabs: number[] };

const sameStyle = (a: Run, b: { font: string; bold: boolean; italic: boolean; size: number; color?: string }) =>
  a.font === b.font && a.bold === b.bold && a.italic === b.italic && Math.abs(a.size - b.size) < 0.3 && (a.color ?? "") === (b.color ?? "");

export type Align = "left" | "center" | "right" | "both";

export type Paragraph = {
  kind: "text";
  lines: Line[];
  align: Align;
  /** From the left edge of the page's text, points. */
  indent: number;
  /** The first line's own indent, relative to `indent` (negative: a hanging first line). */
  firstLine: number;
  /** Room above the first line beyond its normal line height, points. */
  before: number;
  /** Baseline to baseline, points; 0 for a single line. */
  leading: number;
  size: number;
};

export type Figure = { kind: "picture"; picture: Picture; align: Align; indent: number; before: number };

export type Block = Paragraph | Figure;

export type PageLayout = { width: number; height: number; left: number; right: number; top: number; blocks: Block[] };

const textOf = (l: Line) => l.runs.map((r) => r.text).join("");

/** Pieces on one baseline, left to right, with the spaces between them that the page shows. */
function lines(pieces: Piece[]): Line[] {
  // Pieces that are only spaces say nothing the gaps do not: the gaps decide spaces and columns.
  const sorted = pieces.filter((p) => p.str.trim().length).sort((a, b) => a.y - b.y || a.x - b.x);
  const rows: Piece[][] = [];
  for (const p of sorted) {
    const row = rows.find((r) => Math.abs(r[0].y - p.y) < Math.max(r[0].size, p.size) * 0.35);
    if (row) row.push(p);
    else rows.push([p]);
  }
  const out: Line[] = [];
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
    const runs: Run[] = [];
    const tabs: number[] = [];
    let end = -Infinity;
    for (const p of row) {
      const gap = p.x - end;
      let text = p.str;
      const prev = runs[runs.length - 1];
      if (prev && gap > p.size * 2.5) {
        // A wide gap sets a column apart: it becomes a tab to where the column starts.
        text = "\t" + text.replace(/^\s+/, "");
        prev.text = prev.text.replace(/\s+$/, "");
        tabs.push(p.x + (p.str.length - p.str.replace(/^\s+/, "").length) * p.size * 0.25);
      } else if (prev && gap > p.size * 0.15 && !/\s$/.test(prev.text) && !/^\s/.test(text)) text = " " + text;
      if (prev && sameStyle(prev, p)) prev.text += text;
      else runs.push({ text, size: p.size, font: p.font, family: p.family, bold: p.bold, italic: p.italic, ...(p.color ? { color: p.color } : {}) });
      end = Math.max(end, p.x + p.w);
    }
    // Spaces at the ends of a line are not part of what it says.
    runs[0].text = runs[0].text.replace(/^\s+/, "");
    runs[runs.length - 1].text = runs[runs.length - 1].text.replace(/\s+$/, "");
    const kept = runs.filter((r) => r.text.length);
    if (!kept.length) continue;
    const size = Math.max(...row.map((p) => p.size));
    out.push({ tabs, x0: row[0].x, x1: end, y: row.reduce((s, p) => s + p.y * p.str.length, 0) / row.reduce((s, p) => s + p.str.length, 0), size, runs: kept });
  }
  return out.sort((a, b) => a.y - b.y || a.x0 - b.x0);
}

const LIST = /^(\s*)([•·▪◦‣○●■□–—-]|\d{1,3}[.)]|[a-zA-Z][.)])\s/;
const mainSize = (l: Line) => {
  const by = new Map<number, number>();
  for (const r of l.runs) by.set(Math.round(r.size * 2) / 2, (by.get(Math.round(r.size * 2) / 2) ?? 0) + r.text.length);
  return [...by].sort((a, b) => b[1] - a[1])[0][0];
};

/** Lines that read as one paragraph: same type size, evenly spaced, starting at one edge, the previous line full. */
function paragraphs(ls: Line[], left: number, right: number): Line[][] {
  const out: Line[][] = [];
  let cur: Line[] = [];
  const width = right - left;
  for (const l of ls) {
    const prev = cur[cur.length - 1];
    let joins = false;
    if (prev) {
      const size = mainSize(prev);
      const step = l.y - prev.y;
      const lead = cur.length > 1 ? cur[cur.length - 1].y - cur[cur.length - 2].y : null;
      const evenly = lead === null ? step > 0 && step < size * 1.75 : Math.abs(step - lead) < Math.max(1, lead * 0.15);
      const sameType = Math.abs(mainSize(l) - size) < 0.6;
      const first = cur[0];
      const sameEdge =
        Math.abs(l.x0 - (cur.length > 1 ? cur[1].x0 : first.x0)) < size * 1.2 || (cur.length === 1 && l.x0 < first.x0 && first.x0 - l.x0 < size * 4);
      // A line that stops well before the paragraph's right edge ended its paragraph (unless the text is centred).
      const paraRight = Math.max(...cur.map((c) => c.x1));
      const centred = cur.every((c) => Math.abs((c.x0 + c.x1) / 2 - (left + right) / 2) < size) && Math.abs((l.x0 + l.x1) / 2 - (left + right) / 2) < size;
      const full = prev.x1 > paraRight - Math.max(size * 3, width * 0.12) || centred;
      joins = evenly && sameType && (sameEdge || centred) && full && !LIST.test(textOf(l));
    }
    if (joins) cur.push(l);
    else {
      if (cur.length) out.push(cur);
      cur = [l];
    }
  }
  if (cur.length) out.push(cur);
  return out;
}

function alignOf(ls: Line[], left: number, right: number): Align {
  const size = mainSize(ls[0]);
  const width = right - left;
  const mid = (left + right) / 2;
  const tol = Math.max(2, size * 0.8);
  const centred = ls.every((l) => Math.abs((l.x0 + l.x1) / 2 - mid) < tol);
  const spans = (l: Line) => l.x1 - l.x0 > width * 0.9;
  if (centred && !ls.every(spans)) return "center";
  if (ls.every((l) => Math.abs(l.x1 - right) < tol) && ls[0].x0 > left + width * 0.2) return "right";
  if (ls.length > 1) {
    const body = ls.slice(0, -1);
    const edge = Math.max(...body.map((l) => l.x1));
    if (body.every((l) => Math.abs(l.x1 - edge) < 1.5) && edge > right - width * 0.1) return "both";
  }
  return "left";
}

/** The pages laid out as paragraphs and pictures, in reading order (top to bottom). */
export function layoutPages(pages: PageContent[]): PageLayout[] {
  return pages.map((page) => {
    const ls = lines(page.pieces);
    // The area the page's text and pictures take up: Word's margins come from it.
    const xs0 = [...ls.map((l) => l.x0), ...page.pictures.map((p) => p.x)];
    const xs1 = [...ls.map((l) => l.x1), ...page.pictures.map((p) => p.x + p.w)];
    const left = xs0.length ? Math.max(0, Math.min(...xs0)) : 72;
    const right = xs1.length ? Math.min(page.width, Math.max(...xs1)) : page.width - 72;
    const top = Math.min(...ls.map((l) => l.y - l.size), ...page.pictures.map((p) => p.y), page.height);
    const blocks: Array<Block & { top: number; bottom: number }> = [];
    for (const group of paragraphs(ls, left, right)) {
      const size = mainSize(group[0]);
      const align = alignOf(group, left, right);
      const x0 = group.length > 1 ? Math.min(...group.slice(1).map((l) => l.x0)) : group[0].x0;
      const indent = align === "left" || align === "both" ? Math.max(0, x0 - left) : 0;
      blocks.push({
        kind: "text",
        lines: group,
        align,
        indent,
        firstLine: align === "left" || align === "both" ? group[0].x0 - left - indent : 0,
        before: 0,
        leading: group.length > 1 ? (group[group.length - 1].y - group[0].y) / (group.length - 1) : 0,
        size,
        top: group[0].y - group[0].size * 0.95,
        bottom: group[group.length - 1].y + group[group.length - 1].size * 0.25,
      });
    }
    for (const p of page.pictures) {
      const mid = p.x + p.w / 2;
      const align: Align = Math.abs(mid - page.width / 2) < Math.max(6, page.width * 0.03) ? "center" : "left";
      blocks.push({ kind: "picture", picture: p, align, indent: align === "left" ? Math.max(0, p.x - left) : 0, before: 0, top: p.y, bottom: p.y + p.h });
    }
    blocks.sort((a, b) => a.top - b.top);
    // Room above each block: from the bottom of the one before (the page's top for the first).
    let prevBottom = top;
    for (const b of blocks) {
      b.before = Math.max(0, Math.round((b.top - prevBottom) * 10) / 10);
      prevBottom = Math.max(prevBottom, b.bottom);
    }
    return {
      width: page.width,
      height: page.height,
      left,
      right,
      top,
      blocks: blocks.map(({ top: _t, bottom: _b, ...b }) => b as Block),
    };
  });
}

/** Paragraph text with its lines joined: words broken with a hyphen at a line's end come back together. */
export function paragraphText(p: Paragraph): Run[] {
  const runs: Run[] = [];
  p.lines.forEach((l, i) => {
    const copy = l.runs.map((r) => ({ ...r }));
    if (i > 0) {
      const last = runs[runs.length - 1];
      if (/[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]-$/.test(last.text) && /^[a-záéíóúüñ]/.test(copy[0].text)) last.text = last.text.slice(0, -1);
      else copy[0].text = " " + copy[0].text;
    }
    for (const r of copy) {
      const prev = runs[runs.length - 1];
      if (prev && sameStyle(prev, r)) prev.text += r.text;
      else runs.push(r);
    }
  });
  return runs;
}

/** Plain text: each line of the page on its own line, a blank line between paragraphs and two between pages. */
export function plainText(pages: PageLayout[]): string {
  const text = pages
    .map((page) =>
      page.blocks
        .filter((b): b is Paragraph => b.kind === "text")
        .map((p) => p.lines.map(textOf).join("\n"))
        .join("\n\n"),
    )
    // Pages without text leave no gap of their own.
    .filter(Boolean)
    .join("\n\n\n")
    .replace(/\t/g, "    ");
  return text ? text + "\n" : "";
}

/**
 * Tables found in a page's text: lines whose words stand apart in columns that line up from one
 * line to the next. Works on the pieces of text the page draws (points, top-left origin).
 */
import type { Glyph } from "../annotations/highlightText";
import type { Piece } from "./layout";

/** Words set close together on one baseline: one cell's text. */
export type Chunk = { x0: number; x1: number; y: number; size: number; text: string };
type Row = { y: number; size: number; chunks: Chunk[] };

export type Table = {
  /** Rows of cells, as the page shows them. */
  rows: string[][];
  /** Where it is on the page: points, top-left origin. */
  box: { x: number; y: number; w: number; h: number };
};

/** Rows of words on one baseline, cut where a wide gap stands between them. */
export function rowsOf(pieces: Piece[]): Row[] {
  const sorted = pieces.filter((p) => p.str.trim()).sort((a, b) => a.y - b.y || a.x - b.x);
  const rows: Array<{ y: number; size: number; items: Piece[] }> = [];
  for (const p of sorted) {
    const last = rows.at(-1);
    if (last && Math.abs(p.y - last.y) < Math.max(2, 0.4 * Math.min(last.size, p.size))) {
      last.items.push(p);
      last.size = Math.max(last.size, p.size);
    } else rows.push({ y: p.y, size: p.size, items: [p] });
  }
  return rows.map((r) => {
    const items = r.items.sort((a, b) => a.x - b.x);
    const chunks: Chunk[] = [];
    for (const p of items) {
      const c = chunks.at(-1);
      const gap = c ? p.x - c.x1 : Infinity;
      // Words a space apart stay together; a gap of about a letter's height or more starts a new cell.
      if (c && gap < 0.9 * Math.max(p.size, c.size)) {
        c.text += gap > 0.12 * p.size && !c.text.endsWith(" ") && !p.str.startsWith(" ") ? ` ${p.str}` : p.str;
        c.x1 = Math.max(c.x1, p.x + p.w);
        c.size = Math.max(c.size, p.size);
      } else chunks.push({ x0: p.x, x1: p.x + p.w, y: p.y, size: p.size, text: p.str });
    }
    for (const c of chunks) c.text = c.text.replace(/\s+/g, " ").trim();
    return { y: r.y, size: r.size, chunks: chunks.filter((c) => c.text) };
  });
}

/** The columns a set of rows share: the stretches of x that their cells cover, with clear space between. */
function columnsOf(rows: Row[]): Array<[number, number]> {
  // Rows with the usual number of cells decide: a heading over two columns does not join them.
  const counts = new Map<number, number>();
  for (const r of rows) if (r.chunks.length >= 2) counts.set(r.chunks.length, (counts.get(r.chunks.length) ?? 0) + 1);
  let usual = 0;
  let most = 0;
  for (const [n, k] of counts) if (k > most || (k === most && n > usual)) [usual, most] = [n, k];
  const spans = rows
    .filter((r) => r.chunks.length === usual)
    .flatMap((r) => r.chunks.map((c) => [c.x0, c.x1] as [number, number]))
    .sort((a, b) => a[0] - b[0]);
  const cols: Array<[number, number]> = [];
  for (const [a, b] of spans) {
    const last = cols.at(-1);
    if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b);
    else cols.push([a, b]);
  }
  return cols;
}

/** The column a cell belongs to: the one it overlaps most, or the nearest. */
function columnFor(c: Chunk, cols: Array<[number, number]>) {
  let best = 0;
  let score = -Infinity;
  cols.forEach(([a, b], i) => {
    const overlap = Math.min(b, c.x1) - Math.max(a, c.x0);
    const s = overlap > 0 ? overlap : -Math.min(Math.abs(c.x0 - b), Math.abs(a - c.x1));
    if (s > score) [best, score] = [i, s];
  });
  return best;
}

/** Cells of the rows, by column; a line with one cell under the line before continues its cell. */
function grid(rows: Row[], cols: Array<[number, number]>): string[][] {
  const out: string[][] = [];
  // The usual distance from one row to the next: a line closer than that continues the row above.
  const gaps = rows
    .slice(1)
    .map((r, i) => r.y - rows[i].y)
    .sort((a, b) => a - b);
  const pitch = gaps.length ? gaps[Math.floor(gaps.length / 2)] : Infinity;
  let prev: Row | null = null;
  for (const r of rows) {
    const continues = prev && r.chunks.length === 1 && out.length && r.y - prev.y < Math.min(0.85 * pitch, 1.6 * Math.max(r.size, prev.size));
    if (continues) {
      const i = columnFor(r.chunks[0], cols);
      const row = out[out.length - 1];
      row[i] = row[i] ? `${row[i]} ${r.chunks[0].text}` : r.chunks[0].text;
    } else {
      const row = cols.map(() => "");
      for (const c of r.chunks) {
        const i = columnFor(c, cols);
        row[i] = row[i] ? `${row[i]} ${c.text}` : c.text;
      }
      out.push(row);
    }
    prev = r;
  }
  // Columns no row uses are dropped.
  const used = cols.map((_, i) => out.some((row) => row[i]));
  return out.map((row) => row.filter((_, i) => used[i]));
}

/** Whether rows that look like a table are two columns of running text instead. */
function isProse(rows: string[][]) {
  if (rows[0]?.length !== 2) return false;
  const cells = rows.flat().filter(Boolean);
  const mean = cells.reduce((n, c) => n + c.length, 0) / Math.max(1, cells.length);
  return mean > 40;
}

/** The tables of a page, top to bottom. */
export function findTables(pieces: Piece[]): Table[] {
  const rows = rowsOf(pieces);
  const tables: Table[] = [];
  let i = 0;
  while (i < rows.length) {
    if (rows[i].chunks.length < 2) {
      i++;
      continue;
    }
    // The table goes on while lines follow closely, with several cells, or one that continues a cell.
    let j = i + 1;
    while (j < rows.length) {
      const r = rows[j];
      const gap = r.y - rows[j - 1].y;
      if (gap > 3 * Math.max(r.size, rows[j - 1].size)) break;
      if (r.chunks.length >= 2) {
        j++;
        continue;
      }
      // One cell: part of the table only if a line with several comes right after.
      const next = rows[j + 1];
      if (next && next.chunks.length >= 2 && next.y - r.y <= 3 * Math.max(r.size, next.size)) j++;
      else break;
    }
    const part = rows.slice(i, j);
    const many = part.filter((r) => r.chunks.length >= 2).length;
    if (many >= 2) {
      const cols = columnsOf(part);
      const cells = grid(part, cols);
      if (cells[0]?.length >= 2 && !isProse(cells)) {
        const all = part.flatMap((r) => r.chunks);
        const x0 = Math.min(...all.map((c) => c.x0));
        const x1 = Math.max(...all.map((c) => c.x1));
        const y0 = Math.min(...part.map((r) => r.y - r.size));
        const y1 = Math.max(...part.map((r) => r.y + r.size * 0.3));
        tables.push({ rows: cells, box: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } });
      }
    }
    i = j;
  }
  return tables;
}

/** A page's characters (as the text selection knows them) as pieces of text: only those on level lines. */
export function piecesFromGlyphs(glyphs: Glyph[]): Piece[] {
  return glyphs
    .filter((g) => g.ux > 0.99 && g.ch.trim())
    .map((g) => ({ str: g.ch, x: g.x0, y: g.base, w: g.x1 - g.x0, size: g.size, font: "", family: "sans" as const, bold: false, italic: false }));
}

/** The cells of whatever text is in a part of the page, as one table (the user chose the part). */
export function tableIn(pieces: Piece[], box: { x: number; y: number; w: number; h: number }): string[][] {
  const inside = pieces.filter((p) => {
    const cx = p.x + p.w / 2;
    const cy = p.y - p.size / 3;
    return cx >= box.x && cx <= box.x + box.w && cy >= box.y && cy <= box.y + box.h;
  });
  const rows = rowsOf(inside).filter((r) => r.chunks.length);
  if (!rows.length) return [];
  const cols = columnsOf(rows);
  return grid(rows, cols.length ? cols : [[box.x, box.x + box.w]]);
}

/* ---------- Values ---------- */

export type Cell = { kind: "text"; text: string } | { kind: "number"; value: number; format: string } | { kind: "date"; serial: number; format: string };

const CURRENCY = /^(US\$|S\/\.?|\$|€|£|R\$|Bs\.?|USD|EUR|PEN|MXN|COP|CLP|ARS)\s?/i;

/**
 * What a cell holds: a number (with its thousands and decimal marks read either way, a currency or a
 * per cent sign), a date (day/month/year), or text.
 */
export function cellValue(raw: string): Cell {
  const text = raw.trim();
  if (!text) return { kind: "text", text: "" };
  const date = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text);
  if (date) {
    const [d, m, y] = [Number(date[1]), Number(date[2]), Number(date[3])];
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      const serial = (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000;
      return { kind: "date", serial, format: "dd/mm/yyyy" };
    }
  }
  let s = text;
  let currency = "";
  const cur = CURRENCY.exec(s);
  if (cur) {
    currency = cur[1];
    s = s.slice(cur[0].length);
  }
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  if (/^[-−–]/.test(s)) {
    negative = true;
    s = s.slice(1).trim();
  }
  const percent = /\s?%$/.test(s);
  if (percent) s = s.replace(/\s?%$/, "");
  // Thousands may be set apart with spaces (thin or not), points or commas.
  s = s.replace(/[\s\u00a0\u202f']/g, "");
  if (!/^\d[\d.,]*$/.test(s) || /[.,]$/.test(s)) return { kind: "text", text };
  let decimals = 0;
  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");
  let normal: string;
  if (lastDot >= 0 && lastComma >= 0) {
    const dec = Math.max(lastDot, lastComma);
    const mark = s[dec];
    const thousands = mark === "." ? "," : ".";
    if (s.slice(dec + 1).includes(thousands)) return { kind: "text", text };
    normal = s.slice(0, dec).split(thousands).join("") + "." + s.slice(dec + 1);
    decimals = s.length - dec - 1;
  } else if (lastDot >= 0 || lastComma >= 0) {
    const mark = lastDot >= 0 ? "." : ",";
    const parts = s.split(mark);
    // "1.234.567" or "1,234": thousands; "3,5" or "12.75": decimals.
    const grouped = parts.length > 2 || (parts.length === 2 && parts[1].length === 3 && parts[0].length <= 3 && parts[0] !== "0");
    if (grouped) {
      if (!parts.slice(1).every((p) => p.length === 3)) return { kind: "text", text };
      normal = parts.join("");
    } else {
      normal = `${parts[0]}.${parts[1]}`;
      decimals = parts[1].length;
    }
  } else normal = s;
  let value = Number(normal);
  if (!Number.isFinite(value)) return { kind: "text", text };
  if (negative) value = -value;
  const body = `#,##0${decimals ? "." + "0".repeat(Math.min(decimals, 6)) : ""}`;
  if (percent) return { kind: "number", value: value / 100, format: `0${decimals ? "." + "0".repeat(Math.min(decimals, 6)) : ""}%` };
  if (currency) return { kind: "number", value, format: `"${currency.replace(/"/g, "")} "${body}` };
  return { kind: "number", value, format: decimals || /[.,]/.test(normal) || value >= 1000 ? body : "0" };
}

/* ---------- Copying ---------- */

const escHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A table as text with tabs, which spreadsheets paste into cells. */
export const toTsv = (rows: string[][]) => rows.map((r) => r.map((c) => c.replace(/[\t\n]/g, " ")).join("\t")).join("\n");

/** A table as HTML, which word processors and spreadsheets paste as a table. */
export const toHtml = (rows: string[][]) =>
  `<table>${rows.map((r) => `<tr>${r.map((c) => `<td>${escHtml(c)}</td>`).join("")}</tr>`).join("")}</table>`;

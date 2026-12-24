/**
 * Page labels: the numbers a reader shows for each page (i, ii, iii for a preface, then 1, 2, 3),
 * kept in the PDF's /PageLabels. A label is a prefix and a number in a style, counting from `first`.
 */
import { PDFDocument, PDFHexString, PDFName } from "pdf-lib";

export type LabelStyle = "D" | "r" | "R" | "a" | "A" | "none";

export type LabelRange = {
  /** The page where the range starts, from 0. */
  start: number;
  style: LabelStyle;
  prefix: string;
  /** The number of its first page. */
  first: number;
};

export const STYLES: Array<{ style: LabelStyle; label: string }> = [
  { style: "D", label: "1, 2, 3" },
  { style: "r", label: "i, ii, iii" },
  { style: "R", label: "I, II, III" },
  { style: "a", label: "a, b, c" },
  { style: "A", label: "A, B, C" },
  { style: "none", label: "Solo el prefijo" },
];

export function roman(n: number): string {
  if (n <= 0 || n >= 4000) return String(n);
  const parts: Array<[number, string]> = [
    [1000, "m"],
    [900, "cm"],
    [500, "d"],
    [400, "cd"],
    [100, "c"],
    [90, "xc"],
    [50, "l"],
    [40, "xl"],
    [10, "x"],
    [9, "ix"],
    [5, "v"],
    [4, "iv"],
    [1, "i"],
  ];
  let out = "";
  for (const [v, s] of parts)
    while (n >= v) {
      out += s;
      n -= v;
    }
  return out;
}

/** a…z, then aa…zz, then aaa… (as PDF counts letters). */
export function letters(n: number): string {
  if (n <= 0) return String(n);
  const ch = String.fromCharCode(97 + ((n - 1) % 26));
  return ch.repeat(Math.floor((n - 1) / 26) + 1);
}

export function formatNumber(style: LabelStyle, n: number): string {
  switch (style) {
    case "D":
      return String(n);
    case "r":
      return roman(n);
    case "R":
      return roman(n).toUpperCase();
    case "a":
      return letters(n);
    case "A":
      return letters(n).toUpperCase();
    default:
      return "";
  }
}

/** Ranges in page order, one at the first page, none past the end, none starting twice. */
export function cleanRanges(ranges: LabelRange[], count: number): LabelRange[] {
  const by = new Map<number, LabelRange>();
  for (const r of ranges) if (r.start >= 0 && r.start < count) by.set(r.start, { ...r, first: Math.max(1, Math.round(r.first) || 1) });
  const out = [...by.values()].sort((a, b) => a.start - b.start);
  if (!out.length || out[0].start !== 0) out.unshift({ start: 0, style: "D", prefix: "", first: 1 });
  return out;
}

/** The label of every page. */
export function labelsFor(ranges: LabelRange[], count: number): string[] {
  const rs = cleanRanges(ranges, count);
  const out: string[] = [];
  for (let i = 0, k = 0; i < count; i++) {
    while (k + 1 < rs.length && rs[k + 1].start <= i) k++;
    const r = rs[k];
    out.push(r.prefix + formatNumber(r.style, r.first + i - r.start));
  }
  return out;
}

/** Whether labels are just the pages' numbers (1, 2, 3…): nothing to write. */
export const isPlain = (labels: string[]) => labels.every((l, i) => l === String(i + 1));

function parse(label: string): { prefix: string; style: LabelStyle; n: number }[] {
  // Every reading the label allows: "i" may be a roman one or the letter i.
  const out: { prefix: string; style: LabelStyle; n: number }[] = [];
  const d = /^(.*?)(\d+)$/.exec(label);
  if (d && !/^0\d/.test(d[2])) out.push({ prefix: d[1], style: "D", n: Number(d[2]) });
  for (const [style, re] of [
    ["r", /^(.*?)([ivxlcdm]+)$/],
    ["R", /^(.*?)([IVXLCDM]+)$/],
  ] as const) {
    const m = re.exec(label);
    if (!m) continue;
    // The longest ending that is a roman number written the usual way.
    for (let i = 0; i < m[2].length; i++) {
      const tail = m[2].slice(i);
      const v = fromRoman(tail.toLowerCase());
      if (v && roman(v) === tail.toLowerCase()) {
        out.push({ prefix: m[1] + m[2].slice(0, i), style, n: v });
        break;
      }
    }
  }
  for (const [style, re] of [
    ["a", /^(.*?)(([a-z])\3*)$/],
    ["A", /^(.*?)(([A-Z])\3*)$/],
  ] as const) {
    const m = re.exec(label);
    if (m) out.push({ prefix: m[1], style, n: (m[2].length - 1) * 26 + m[3].toLowerCase().charCodeAt(0) - 96 });
  }
  out.push({ prefix: label, style: "none", n: 0 });
  return out;
}

function fromRoman(s: string): number {
  const v: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const a = v[s[i]];
    const b = v[s[i + 1]] ?? 0;
    n += a < b ? -a : a;
  }
  return n;
}

/** The fewest ranges that give these labels (labels a file had, or the pages taken from a document). */
export function rangesFromLabels(labels: string[]): LabelRange[] {
  const out: LabelRange[] = [];
  let cur: { r: LabelRange; n: number } | null = null;
  for (let i = 0; i < labels.length; i++) {
    const options = parse(labels[i]);
    // Carries on the range before when the label is its next one.
    const go = cur && options.find((o) => o.style === cur!.r.style && o.prefix === cur!.r.prefix && (o.style === "none" ? false : o.n === cur!.n + 1));
    if (go && cur) {
      cur.n++;
      continue;
    }
    // A new range: the first reading, preferring numbers, then roman, then letters.
    const o = options[0];
    cur = { r: { start: i, style: o.style, prefix: o.prefix, first: o.style === "none" ? 1 : o.n }, n: o.n };
    out.push(cur.r);
  }
  return out;
}

/** Writes the labels of a document's pages; plain numbers need none. */
export function writeLabels(doc: PDFDocument, labels: string[]) {
  if (!labels.length || isPlain(labels)) {
    doc.catalog.delete(PDFName.of("PageLabels"));
    return;
  }
  const nums: unknown[] = [];
  for (const r of rangesFromLabels(labels)) {
    const entry: Record<string, unknown> = { Type: "PageLabel" };
    if (r.style !== "none") entry.S = PDFName.of(r.style);
    if (r.prefix) entry.P = PDFHexString.fromText(r.prefix);
    if (r.first !== 1 && r.style !== "none") entry.St = r.first;
    nums.push(r.start, doc.context.obj(entry as never));
  }
  doc.catalog.set(PDFName.of("PageLabels"), doc.context.obj({ Nums: nums } as never));
}

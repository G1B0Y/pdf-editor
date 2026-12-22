import type { Bates, HeaderFooter, Slot, Watermark } from "./types";
import { SLOTS } from "./types";

export type MeasureWidth = (text: string, size: number) => number;

/** What the words in braces stand for on one page. */
export type PageFacts = { n: number; total: number; date: string; file: string };

/** The page's number, the count and the rest, or null for a page that carries no header (the cover). */
export function pageFacts(h: HeaderFooter, index: number, pages: number, date: string, file: string): PageFacts | null {
  if (h.skipFirst && index === 0) return null;
  const counted = h.skipFirst ? pages - 1 : pages;
  const n = h.start + index - (h.skipFirst ? 1 : 0);
  return { n, total: h.start + counted - 1, date, file };
}

/** Fills {n}, {total}, {fecha} and {archivo}; braces it does not know stay as typed. */
export function fillTokens(text: string, f: PageFacts) {
  return text.replace(/\{(n|total|fecha|archivo)\}/gi, (_, k: string) => {
    switch (k.toLowerCase()) {
      case "n":
        return String(f.n);
      case "total":
        return String(f.total);
      case "fecha":
        return f.date;
      default:
        return f.file;
    }
  });
}

export function todayLabel(d = new Date()) {
  return new Intl.DateTimeFormat("es", { day: "numeric", month: "long", year: "numeric" }).format(d);
}

const MIN_SIZE = 4;

/** The longest start of a text that fits, with an ellipsis. */
function cutToFit(text: string, size: number, max: number, measure: MeasureWidth) {
  const chars = [...text];
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measure(`${chars.slice(0, mid).join("").trimEnd()}…`, size) <= max) lo = mid;
    else hi = mid - 1;
  }
  return `${chars.slice(0, lo).join("").trimEnd()}…`;
}

/** One line of a header or footer, placed: x is where the text starts, y its baseline from the top. */
export type PlacedLine = { slot: Slot; text: string; x: number; y: number; size: number; width: number };

/**
 * The header and footer lines of a page as seen (W × H, top-left origin), each in its corner or centred.
 * A line too wide for its room is made smaller; only one still too wide at the smallest size is cut short.
 */
export function headerLines(h: HeaderFooter, f: PageFacts, W: number, H: number, measure: MeasureWidth): PlacedLine[] {
  const out: PlacedLine[] = [];
  const room = Math.max(10, W - h.margin * 2);
  for (const slot of SLOTS) {
    let text = fillTokens(h.slots[slot] ?? "", f).replace(/\s+/g, " ").trim();
    if (!text) continue;
    let size = h.size;
    const natural = measure(text, size);
    // Centred lines may use the middle of the page; corner lines a bit less than half.
    const max = slot[1] === "c" ? room : room * 0.48;
    if (natural > max) size = Math.max(MIN_SIZE, (size * max) / natural);
    if (measure(text, size) > max) text = cutToFit(text, size, max, measure);
    const width = measure(text, size);
    const x = slot[1] === "l" ? h.margin : slot[1] === "r" ? W - h.margin - width : (W - width) / 2;
    // Capitals reach about 0.72 of the size above the baseline; descenders about 0.22 below.
    const y = slot[0] === "t" ? h.margin + size * 0.72 : H - h.margin - size * 0.22;
    out.push({ slot, text, x, y, size, width });
  }
  return out;
}

/** The Bates code of the page at `index` (from 0) of the document. */
export function batesCode(b: Bates, index: number) {
  return `${b.prefix}${String(Math.max(0, Math.round(b.start)) + index).padStart(Math.max(1, Math.min(12, b.digits)), "0")}${b.suffix}`;
}

/** The Bates code of a page, placed like a line of the header or footer. */
export function batesLine(b: Bates, index: number, W: number, H: number, measure: MeasureWidth): PlacedLine | null {
  const slots = { tl: "", tc: "", tr: "", bl: "", bc: "", br: "", [b.slot]: batesCode(b, index) };
  const h: HeaderFooter = { slots, size: b.size, color: b.color, font: b.font, margin: b.margin, start: 1, skipFirst: false };
  return headerLines(h, { n: index + 1, total: 0, date: "", file: "" }, W, H, measure)[0] ?? null;
}

/** The watermark of a page as seen: its centre, size and angle, shrunk to fit inside the page. */
export function watermarkLayout(w: Watermark, W: number, H: number, measure: MeasureWidth) {
  const text = w.text.replace(/\s+/g, " ").trim();
  if (!text) return null;
  const rad = (w.angle * Math.PI) / 180;
  const cos = Math.abs(Math.cos(rad));
  const sin = Math.abs(Math.sin(rad));
  let size = w.size;
  const width = measure(text, size);
  // The turned text's bounding box must fit in 90 % of the page.
  const fit = (s: number) => {
    const tw = (width * s) / size;
    const th = s * 0.72;
    return Math.max((tw * cos + th * sin) / (W * 0.9), (tw * sin + th * cos) / (H * 0.9));
  };
  const over = fit(size);
  if (over > 1) size = Math.max(6, size / over);
  return { text, cx: W / 2, cy: H / 2, size, width: (width * size) / w.size, angle: w.angle };
}

import type { SourceDoc } from "../store";
import { uid } from "../store";
import type { SourceLine, TextAnn } from "../annotations/types";
import { baselines } from "../annotations/text";
import { prepareLocalFont } from "../annotations/fonts";
import { blockText, getTextLines, lineStyle, toBlocks, type TextBlock, type TextLine } from "./lines";

export type Target = { id: string; lines: TextLine[]; text: string; x0: number; x1: number; leading: number };

/** What a click can pick on a page: single lines, or whole paragraphs. */
export async function pageTargets(doc: SourceDoc, index: number, scope: "line" | "paragraph", ocr?: TextLine[]): Promise<Target[]> {
  // A scanned page has no text of its own: the lines read by OCR stand in for it.
  const { lines, blocks } = ocr?.length ? { lines: ocr, blocks: toBlocks(ocr, index, 0.3) } : await getTextLines(doc.id, doc.proxy, index);
  if (scope === "line") return lines.map((l) => ({ id: l.id, lines: [l], text: l.text, x0: l.x0, x1: l.x1, leading: 1.2 }));
  return blocks.map((b: TextBlock) => ({ id: b.id, lines: b.lines, text: blockText(b), x0: b.x0, x1: b.x1, leading: b.leading }));
}

/* ---------- The colour behind the text ---------- */

const SAMPLE_SCALE = 2;
const bitmaps = new Map<string, Promise<CanvasRenderingContext2D | null>>();

/** The page drawn once, upright as its own /Rotate shows it, to read colours from. */
function pageImage(doc: SourceDoc, index: number) {
  const key = `${doc.id}:${index}`;
  let p = bitmaps.get(key);
  if (!p) {
    p = (async () => {
      try {
        const page = await doc.proxy.getPage(index + 1);
        const vp = page.getViewport({ scale: SAMPLE_SCALE });
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(vp.width);
        canvas.height = Math.ceil(vp.height);
        await page.render({ canvas, viewport: vp }).promise;
        return canvas.getContext("2d", { willReadFrequently: true });
      } catch {
        return null;
      }
    })();
    bitmaps.set(key, p);
  }
  return p;
}

/** The most common colour around and inside the lines: the paper (or the box) the text sits on. */
async function backgroundOf(doc: SourceDoc, index: number, lines: SourceLine[]) {
  const ctx = await pageImage(doc, index);
  if (!ctx) return { bg: "#ffffff", ink: null };
  // Vote by colour (lightly quantised, so anti-aliasing does not split the vote), then average the winners.
  const votes = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (const l of lines) {
    const pad = l.size * 0.3;
    const x = Math.max(0, Math.floor((l.x0 - pad) * SAMPLE_SCALE));
    const y = Math.max(0, Math.floor((l.y - l.size - pad) * SAMPLE_SCALE));
    const w = Math.min(ctx.canvas.width - x, Math.ceil((l.x1 - l.x0 + pad * 2) * SAMPLE_SCALE));
    const h = Math.min(ctx.canvas.height - y, Math.ceil((l.size * 1.3 + pad * 2) * SAMPLE_SCALE));
    if (w <= 0 || h <= 0) continue;
    const d = ctx.getImageData(x, y, w, h).data;
    for (let i = 0; i < d.length; i += 4) {
      // Transparent pixels are bare paper.
      const [r, g, b] = d[i + 3] < 128 ? [255, 255, 255] : [d[i], d[i + 1], d[i + 2]];
      const k = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      const v = votes.get(k) ?? { n: 0, r: 0, g: 0, b: 0 };
      v.n++;
      v.r += r;
      v.g += g;
      v.b += b;
      votes.set(k, v);
    }
  }
  type Vote = { n: number; r: number; g: number; b: number };
  const hex = (v: Vote) => {
    const ch = (x: number) => Math.round(x / v.n).toString(16).padStart(2, "0");
    return `#${ch(v.r)}${ch(v.g)}${ch(v.b)}`;
  };
  let best: Vote | null = null;
  for (const v of votes.values()) if (!best || v.n > best.n) best = v;
  if (!best) return { bg: "#ffffff", ink: null };
  // The ink is the commonest colour clearly apart from the background (for scans, where no text operator says it).
  const bg = best;
  const far = (v: Vote) => Math.hypot(v.r / v.n - bg.r / bg.n, v.g / v.n - bg.g / bg.n, v.b / v.n - bg.b / bg.n) > 110;
  let ink: Vote | null = null;
  for (const v of votes.values()) if (far(v) && (!ink || v.n > ink.n)) ink = v;
  return { bg: hex(bg), ink: ink ? hex(ink) : null };
}

/**
 * Builds the text box that stands in for a line or paragraph of the page:
 * same text, same place, the closest font, size and colour, over a patch of the background.
 */
export async function makeReplacement(
  doc: SourceDoc,
  index: number,
  rotate: number,
  pageId: string,
  target: Target,
  localFamilies: string[],
): Promise<TextAnn> {
  const first = target.lines[0];
  const [style, { bg, ink }] = await Promise.all([
    lineStyle(doc.id, doc.lib, index, rotate, first, localFamilies),
    backgroundOf(doc, index, target.lines),
  ]);
  if (style.font.startsWith("local:")) await prepareLocalFont(style.font);
  const multi = target.lines.length > 1;
  const leading = multi ? target.leading : undefined;
  const ann: TextAnn = {
    id: uid("a"),
    pageId,
    kind: "text",
    x: target.x0,
    y: 0,
    // A paragraph keeps its width (and rewraps as you type); a single line grows freely.
    w: multi ? target.x1 - target.x0 + style.size * 0.5 : null,
    text: target.text,
    font: style.font,
    size: style.size,
    bold: style.bold,
    italic: style.italic,
    // No text operator found (a scan): take the colour of the letters from the image.
    color: style.baseFont ? style.color : (ink ?? style.color),
    leading,
    replace: {
      lines: target.lines.map((l) => ({ id: l.id, x0: l.x0, x1: l.x1, y: l.y, size: l.size })),
      bg,
      original: target.text,
    },
  };
  // Put the first baseline exactly where the original one was.
  ann.y = first.y - baselines(ann, 1)[0];
  return ann;
}

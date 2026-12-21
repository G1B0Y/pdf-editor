import { AnnotationMode } from "pdfjs-dist";
import type { Box } from "../annotations/types";
import type { SourceDoc } from "../store";
import { isSpace, pageGlyphs, sameLine, touching, type Glyph } from "../annotations/highlightText";
import type { TextLine } from "../textedit/lines";
import type { Raster } from "./redact";

/** 200 dpi: sharp enough to read and print small type, small enough to download. */
const SCALE = 200 / 72;

const inside = (g: Glyph, areas: Box[]) => {
  const w = g.x1 - g.x0;
  const h = g.bottom - g.top;
  return areas.some(
    (a) =>
      Math.min(g.x1, a.x + a.w) - Math.max(g.x0, a.x) >= w * 0.4 && Math.min(g.bottom, a.y + a.h) - Math.max(g.top, a.y) >= h * 0.3,
  );
};

/** The page's own text that stays readable (and searchable) outside the areas, as lines. */
export function keptLines(glyphs: Glyph[], areas: Box[], prefix: string): TextLine[] {
  const out: TextLine[] = [];
  let run: Glyph[] = [];
  const flush = () => {
    const ink = run.filter((g) => !isSpace(g));
    if (ink.length) {
      // Justified lines often leave the spaces out and set the words apart: the gap is a space.
      const text = run
        .map((g, i) => (i && !isSpace(g) && !isSpace(run[i - 1]) && !touching(run[i - 1], g) ? ` ${g.ch}` : g.ch))
        .join("")
        .trim();
      out.push({
        id: `${prefix}-${out.length}`,
        text,
        x0: Math.min(...ink.map((g) => g.x0)),
        x1: Math.max(...ink.map((g) => g.x1)),
        y: ink[0].base,
        size: Math.max(...ink.map((g) => g.size)),
      });
    }
    run = [];
  };
  for (const g of glyphs) {
    // Only text that runs left to right is laid back in; turned text is in the picture only.
    const upright = Math.abs(g.ux - 1) < 1e-3 && Math.abs(g.uy) < 1e-3;
    if (!upright || inside(g, areas)) {
      flush();
      continue;
    }
    if (run.length && !sameLine(run[run.length - 1], g)) flush();
    run.push(g);
  }
  flush();
  return out;
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number) {
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
}

/**
 * Draws a page as a picture with the areas blacked out in the pixels themselves, for redactions
 * over images, scans or anything that cannot be cut out of the page's content.
 */
export async function rasterizeRedacted(doc: SourceDoc, index: number, areas: Box[]): Promise<Raster | null> {
  const page = await doc.proxy.getPage(index + 1);
  const vp = page.getViewport({ scale: SCALE });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(vp.width);
  canvas.height = Math.ceil(vp.height);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  // Annotations and form boxes stay on the page as they are (those under an area are removed).
  await page.render({ canvas, viewport: vp, annotationMode: AnnotationMode.DISABLE, background: "#ffffff" }).promise;
  ctx.fillStyle = "#000000";
  for (const a of areas) ctx.fillRect(Math.floor(a.x * SCALE) - 1, Math.floor(a.y * SCALE) - 1, Math.ceil(a.w * SCALE) + 2, Math.ceil(a.h * SCALE) + 2);
  const [png, jpg] = await Promise.all([toBlob(canvas, "image/png"), toBlob(canvas, "image/jpeg", 0.9)]);
  canvas.width = canvas.height = 0;
  // Text pages compress better as PNG, photos and scans as JPEG.
  const best = png && jpg ? (png.size <= jpg.size * 1.3 ? png : jpg) : (png ?? jpg);
  if (!best) return null;
  const glyphs = await pageGlyphs(doc.id, doc.proxy, index).catch(() => []);
  return {
    bytes: new Uint8Array(await best.arrayBuffer()),
    mime: best.type === "image/jpeg" ? "image/jpeg" : "image/png",
    lines: keptLines(glyphs, areas, `r${index}`),
  };
}

/**
 * A background for every page: a colour, a picture, or both, drawn behind what the page shows.
 * Pages that paint their own white across the whole page hide it, as in any PDF editor.
 */
import { PDFArray, PDFDocument, PDFName, type PDFImage } from "pdf-lib";

export type BackgroundFit = "contain" | "cover" | "stretch";

export type Background = {
  /** "#rrggbb", or none. */
  color: string | null;
  /** A picture as a data URL, and its size in pixels. */
  image: { src: string; mime: "image/png" | "image/jpeg"; w: number; h: number } | null;
  fit: BackgroundFit;
  /** 0.05 to 1. */
  opacity: number;
};

export const DEFAULT_BACKGROUND: Background = { color: "#fff7e0", image: null, fit: "cover", opacity: 1 };

/** Where a picture of w × h goes on a page of W × H. */
export function placeImage(fit: BackgroundFit, w: number, h: number, W: number, H: number) {
  if (fit === "stretch") return { x: 0, y: 0, w: W, h: H };
  const s = fit === "cover" ? Math.max(W / w, H / h) : Math.min(W / w, H / h);
  return { x: (W - w * s) / 2, y: (H - h * s) / 2, w: w * s, h: h * s };
}

function dataBytes(src: string): Uint8Array {
  const b64 = src.slice(src.indexOf(",") + 1);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const n = (v: number) => (Math.abs(v) < 1e-6 ? "0" : v.toFixed(3).replace(/\.?0+$/, ""));

function rgbOf(hex: string) {
  const v = parseInt(hex.slice(1), 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

/** Puts the background behind every page's drawing, marked as decoration for screen readers. */
export async function drawBackground(doc: PDFDocument, bg: Background): Promise<number> {
  if (!bg.color && !bg.image) return 0;
  let image: PDFImage | null = null;
  if (bg.image) {
    const bytes = dataBytes(bg.image.src);
    image = bg.image.mime === "image/png" ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
  }
  const ctx = doc.context;
  const alpha = Math.min(1, Math.max(0.05, bg.opacity));
  const gs = alpha < 1 ? ctx.register(ctx.obj({ Type: "ExtGState", ca: alpha, CA: alpha })) : null;
  let count = 0;
  for (const page of doc.getPages()) {
    const box = page.getCropBox();
    const rotate = ((page.getRotation().angle % 360) + 360) % 360;
    let ops = "q /Artifact BMC\n";
    if (gs) ops += `/${page.node.newExtGState("GSBack", gs).decodeText()} gs\n`;
    ops += `${n(box.x)} ${n(box.y)} ${n(box.width)} ${n(box.height)} re W n\n`;
    if (bg.color) {
      const [r, g, b] = rgbOf(bg.color);
      ops += `${n(r)} ${n(g)} ${n(b)} rg ${n(box.x)} ${n(box.y)} ${n(box.width)} ${n(box.height)} re f\n`;
    }
    if (image) {
      const name = page.node.newXObject("Back", image.ref).decodeText();
      // The picture stands upright on the page as it is shown, whatever the page's own turn.
      const side = rotate === 90 || rotate === 270;
      const W = side ? box.height : box.width;
      const H = side ? box.width : box.height;
      const p = placeImage(bg.fit, image.width, image.height, W, H);
      // From the page as shown to its own space: turned back by its turn about the box.
      const turn: Record<number, string> = {
        0: `1 0 0 1 ${n(box.x)} ${n(box.y)}`,
        90: `0 1 -1 0 ${n(box.x + box.width)} ${n(box.y)}`,
        180: `-1 0 0 -1 ${n(box.x + box.width)} ${n(box.y + box.height)}`,
        270: `0 -1 1 0 ${n(box.x)} ${n(box.y + box.height)}`,
      };
      ops += `q ${turn[rotate] ?? turn[0]} cm ${n(p.w)} 0 0 ${n(p.h)} ${n(p.x)} ${n(p.y)} cm /${name} Do Q\n`;
    }
    ops += "EMC Q\n";
    const start = ctx.register(ctx.flateStream(ops));
    const contents = page.node.get(PDFName.of("Contents"));
    const list = page.node.lookup(PDFName.of("Contents"));
    if (list instanceof PDFArray) list.insert(0, start);
    else page.node.set(PDFName.of("Contents"), ctx.obj(contents ? [start, contents] : [start]));
    count++;
  }
  return count;
}

import type { PDFDocumentProxy } from "pdfjs-dist";
import type { Box } from "../annotations/types";

/**
 * Where a page's ink is: the smallest box holding everything that is not near-white, in page space
 * (points, the page's own rotation applied). Null for a blank page.
 */
export async function contentBox(proxy: PDFDocumentProxy, index: number, pad = 6): Promise<Box | null> {
  const page = await proxy.getPage(index + 1);
  const base = page.getViewport({ scale: 1 });
  // About 600 pixels across is enough to find margins to a point or so.
  const scale = Math.min(2, 600 / Math.max(base.width, base.height));
  const vp = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(vp.width);
  canvas.height = Math.ceil(vp.height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, viewport: vp }).promise;
  const found = inkBounds(ctx.getImageData(0, 0, canvas.width, canvas.height));
  if (!found) return null;
  const x0 = Math.max(0, found.x0 / scale - pad);
  const y0 = Math.max(0, found.y0 / scale - pad);
  const x1 = Math.min(base.width, (found.x1 + 1) / scale + pad);
  const y1 = Math.min(base.height, (found.y1 + 1) / scale + pad);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** The pixel bounds of everything darker than near-white (or not see-through, on a transparent image). */
export function inkBounds(img: { width: number; height: number; data: Uint8ClampedArray }, threshold = 240) {
  const { width, height, data } = img;
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (data[i + 3] < 16) continue;
      if (data[i] >= threshold && data[i + 1] >= threshold && data[i + 2] >= threshold) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}

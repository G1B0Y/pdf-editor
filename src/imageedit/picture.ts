import { PDFDocument } from "pdf-lib";
import * as pdfjs from "pdfjs-dist";
import "../lib/pdf";
import type { SourceDoc } from "../store";
import { mul, type Matrix } from "../textedit/contentStream";
import { editPageImages, imageStream, pageImages, pageMatrix, type PageImage } from "./content";
import { decodeImage, toRgba, type Decoded } from "./decode";

/** The pictures each page of an open file draws, read once. */
const lists = new Map<string, Promise<PageImage[]>>();

export function imagesOf(doc: SourceDoc, index: number): Promise<PageImage[]> {
  const key = `${doc.id}:${index}`;
  let p = lists.get(key);
  if (!p) {
    p = doc.lib.then((lib) => pageImages(lib.getPage(index), doc.sizes[index].rotate)).catch(() => []);
    lists.set(key, p);
  }
  return p;
}

/** The largest side, in pixels, of the picture shown while it is edited. */
const MAX_SIDE = 2400;

async function blobUrl(canvas: OffscreenCanvas, type: "image/png" | "image/jpeg") {
  const blob = await canvas.convertToBlob({ type, quality: 0.92 });
  return new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/** The picture at its own size, with its transparency, or null when the browser cannot read it. */
async function nativeCanvas(d: Decoded): Promise<OffscreenCanvas | null> {
  const c = new OffscreenCanvas(d.width, d.height);
  const ctx = c.getContext("2d")!;
  if (d.kind === "jpeg") {
    const bmp = await createImageBitmap(new Blob([d.bytes as BlobPart], { type: "image/jpeg" }), { colorSpaceConversion: "none" }).catch(() => null);
    if (!bmp) return null;
    const same = bmp.width === d.width && bmp.height === d.height;
    if (same) ctx.drawImage(bmp, 0, 0);
    bmp.close();
    if (!same) return null;
    if (d.alpha) {
      const img = ctx.getImageData(0, 0, d.width, d.height);
      for (let p = 0; p < d.width * d.height; p++) img.data[p * 4 + 3] = d.alpha[p];
      ctx.putImageData(img, 0, 0);
    }
  } else ctx.putImageData(new ImageData(toRgba(d.pixels, d.channels, d.alpha, d.width, d.height), d.width, d.height), 0, 0);
  return c;
}

/** A piece of a page drawn by pdf.js: the box, at `scale` pixels per point. */
async function renderBox(bytes: Uint8Array | null, proxy: pdfjs.PDFDocumentProxy | null, index: number, box: { x: number; y: number; w: number; h: number }, scale: number) {
  const task = bytes ? pdfjs.getDocument({ data: bytes, verbosity: 0 }) : null;
  const pdf = task ? await task.promise : proxy!;
  try {
    const page = await pdf.getPage(task ? 1 : index + 1);
    const vp = page.getViewport({ scale, offsetX: -box.x * scale, offsetY: -box.y * scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.ceil(box.w * scale));
    canvas.height = Math.max(1, Math.ceil(box.h * scale));
    await page.render({ canvas, viewport: vp }).promise;
    const off = new OffscreenCanvas(canvas.width, canvas.height);
    off.getContext("2d")!.drawImage(canvas, 0, 0);
    canvas.width = canvas.height = 0;
    return off;
  } finally {
    if (task) await task.destroy();
  }
}

/** Density at which a picture is shown: its own, within limits. */
function densityOf(img: PageImage) {
  const own = img.width && img.height ? Math.sqrt((img.width * img.height) / Math.max(1, img.box.w * img.box.h)) : 2;
  return Math.max(1, Math.min(own, 4, MAX_SIDE / Math.max(img.box.w, img.box.h)));
}

/** Whether the picture sits square in its box (turned by quarters at most). */
function square(img: PageImage) {
  const [a, b, c, d] = img.matrix;
  return Math.abs(a * b) < 1e-6 && Math.abs(c * d) < 1e-6;
}

/** The old place of a picture, a point wider all round: its edges are smoothed onto the paper beyond its box. */
export const coverBox = (b: { x: number; y: number; w: number; h: number }) => ({ x: b.x - 1, y: b.y - 1, w: b.w + 2, h: b.h + 2 });

export type Opened = { src: string; mime: "image/png" | "image/jpeg"; under: string | null };

/**
 * A picture of the page made ready to edit: how it looks in its box (turned or mirrored as on the
 * page), and what the page shows under it, to fill its old place while it is moved or taken out.
 */
export async function openImage(doc: SourceDoc, index: number, img: PageImage): Promise<Opened> {
  const lib = await doc.lib;
  const page = lib.getPage(index);
  const rotate = doc.sizes[index].rotate;
  const k = densityOf(img);
  const box = img.box;
  const w = Math.max(1, Math.round(box.w * k));
  const h = Math.max(1, Math.round(box.h * k));

  let picture: OffscreenCanvas | null = null;
  let alpha = false;
  const decoded = img.name ? decodeImage(lib, imageStream(page, img.name)) : null;
  const native = decoded ? await nativeCanvas(decoded) : null;
  if (decoded && native) {
    alpha = !!decoded.alpha || !square(img);
    picture = new OffscreenCanvas(w, h);
    const ctx = picture.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    // Pixel → unit square (rows from the top) → page space → this canvas.
    const toUnit: Matrix = [1 / decoded.width, 0, 0, -1 / decoded.height, 0, 1];
    const toCanvas: Matrix = [w / box.w, 0, 0, h / box.h, (-box.x * w) / box.w, (-box.y * h) / box.h];
    const m = mul(mul(toUnit, mul(img.matrix, pageMatrix(page, rotate))), toCanvas);
    ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
    ctx.drawImage(native, 0, 0);
  } else {
    // Read as the page shows it.
    picture = await renderBox(null, doc.proxy, index, box, k);
  }
  const mime = alpha ? "image/png" : "image/jpeg";
  const src = await blobUrl(picture, mime);

  // The page without this picture, in its box: what is left to see once it moves.
  let under: string | null = null;
  try {
    const one = await PDFDocument.create();
    const [copy] = await one.copyPages(lib, [index]);
    one.addPage(copy);
    editPageImages(copy, rotate, [{ n: img.n, remove: true }]);
    const bytes = await one.save();
    under = await blobUrl(await renderBox(bytes, null, 0, coverBox(box), Math.min(k, 2)), "image/png");
  } catch (err) {
    console.warn(err);
  }
  return { src, mime, under };
}

/** The picture as a file, as it is in the PDF: a JPEG as it was saved, anything else as PNG. */
export async function saveImage(doc: SourceDoc, index: number, img: PageImage): Promise<{ bytes: Uint8Array; mime: string; ext: string }> {
  const lib = await doc.lib;
  const decoded = img.name ? decodeImage(lib, imageStream(lib.getPage(index), img.name)) : null;
  if (decoded?.kind === "jpeg" && !decoded.alpha) return { bytes: decoded.bytes, mime: "image/jpeg", ext: "jpg" };
  const native = decoded ? await nativeCanvas(decoded) : null;
  const canvas = native ?? (await renderBox(null, doc.proxy, index, img.box, Math.max(2, densityOf(img))));
  const blob = await canvas.convertToBlob({ type: "image/png" });
  return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: "image/png", ext: "png" };
}

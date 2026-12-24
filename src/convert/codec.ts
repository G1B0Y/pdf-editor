import type { Codec } from "./optimize";
import type { Encode } from "./extract";

/** Pixels of a raw image as the canvas takes them: four samples (RGBA) per pixel. */
function rgba(pixels: Uint8Array, channels: 1 | 3, w: number, h: number) {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0, p = 0; p < w * h; p++, i += channels) {
    const o = p * 4;
    if (channels === 1) out[o] = out[o + 1] = out[o + 2] = pixels[i];
    else {
      out[o] = pixels[i];
      out[o + 1] = pixels[i + 1];
      out[o + 2] = pixels[i + 2];
    }
    out[o + 3] = 255;
  }
  return new ImageData(out, w, h);
}

/** Redraws a picture at a new size with the browser's canvas and saves it as JPEG. */
export const canvasCodec: Codec = async (src, w, h, tw, th, quality) => {
  // The samples stay as they are: no colour profile of the JPEG is applied (the PDF's own applies).
  const bitmap =
    src.kind === "jpeg"
      ? await createImageBitmap(new Blob([src.bytes as BlobPart], { type: "image/jpeg" }), { colorSpaceConversion: "none" })
      : await createImageBitmap(rgba(src.pixels, src.channels, w, h), { colorSpaceConversion: "none" });
  try {
    // A JPEG whose size is not the one the PDF says is not the picture it shows.
    if (bitmap.width !== w || bitmap.height !== h) return null;
    const canvas = new OffscreenCanvas(tw, th);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, tw, th);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    // Halving in steps keeps detail when the picture is made much smaller.
    let source: CanvasImageSource = bitmap;
    let sw = w;
    let sh = h;
    while (sw / 2 >= tw * 1.5 && sh / 2 >= th * 1.5) {
      const step = new OffscreenCanvas(Math.round(sw / 2), Math.round(sh / 2));
      const sctx = step.getContext("2d")!;
      sctx.imageSmoothingQuality = "high";
      sctx.drawImage(source, 0, 0, step.width, step.height);
      source = step;
      sw = step.width;
      sh = step.height;
    }
    ctx.drawImage(source, 0, 0, tw, th);
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    bitmap.close();
  }
};

/** pdf.js's raw samples as RGBA: 1-bit gray (packed by rows), RGB or RGBA. */
function toImageData(img: { width: number; height: number; data: Uint8ClampedArray | Uint8Array; kind?: number }) {
  const { width: w, height: h, data } = img;
  if (img.kind === 3 || data.length === w * h * 4) return new ImageData(new Uint8ClampedArray(data), w, h);
  const out = new Uint8ClampedArray(w * h * 4);
  if (img.kind === 2 || data.length === w * h * 3) {
    for (let p = 0; p < w * h; p++) {
      out[p * 4] = data[p * 3];
      out[p * 4 + 1] = data[p * 3 + 1];
      out[p * 4 + 2] = data[p * 3 + 2];
      out[p * 4 + 3] = 255;
    }
  } else {
    const row = (w + 7) >> 3;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const v = data[y * row + (x >> 3)] & (0x80 >> (x & 7)) ? 255 : 0;
        const o = (y * w + x) * 4;
        out[o] = out[o + 1] = out[o + 2] = v;
        out[o + 3] = 255;
      }
  }
  return new ImageData(out, w, h);
}

/**
 * Saves a picture pdf.js decoded, for a document made from the PDF: small ones and ones with
 * transparency as PNG, photographs as JPEG.
 */
export const canvasEncode: Encode = async (img, maxW, maxH) => {
  let source: CanvasImageSource;
  if (img.bitmap) source = img.bitmap;
  else if (img.data) {
    const c = new OffscreenCanvas(img.width, img.height);
    c.getContext("2d")!.putImageData(toImageData({ ...img, data: img.data }), 0, 0);
    source = c;
  } else return null;
  const k = Math.min(1, maxW / img.width, maxH / img.height);
  const w = Math.max(1, Math.round(img.width * k));
  const h = Math.max(1, Math.round(img.height * k));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  const photo = w * h > 250_000;
  if (photo) {
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
  }
  ctx.drawImage(source, 0, 0, w, h);
  const type = photo ? "image/jpeg" : "image/png";
  const blob = await canvas.convertToBlob({ type, quality: 0.85 });
  return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: type };
};

/** A colour JPEG made grey with the browser's canvas, the same size (for the grey download). */
export const canvasGrayJpeg = async (jpeg: Uint8Array, w: number, h: number): Promise<Uint8Array | null> => {
  const bitmap = await createImageBitmap(new Blob([jpeg as BlobPart], { type: "image/jpeg" }), { colorSpaceConversion: "none" });
  try {
    if (bitmap.width !== w || bitmap.height !== h) return null;
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0);
    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) d[i] = d[i + 1] = d[i + 2] = Math.round(0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]);
    ctx.putImageData(img, 0, 0);
    const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 });
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    bitmap.close();
  }
};

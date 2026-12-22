import { PDFDocument, concatTransformationMatrix, drawObject, popGraphicsState, pushGraphicsState } from "pdf-lib";

/** Pictures that open as pages, by type and by name. */
export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/bmp"];
const IMAGE_NAME = /\.(jpe?g|png|webp|gif|bmp)$/i;

export function isImageFile(f: { type: string; name: string }) {
  return IMAGE_TYPES.includes(f.type) || (!f.type.startsWith("application/") && IMAGE_NAME.test(f.name));
}

/** The longest side of a page made from a picture, in points: that of an A4 sheet. */
const LONG_SIDE = 842;

/**
 * Which way a JPEG from a camera is meant to be seen (EXIF orientation, 1 to 8): phones save the
 * pixels as the sensor took them and note the turn. 1 when the file says nothing.
 */
export function jpegOrientation(bytes: Uint8Array): number {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return 1;
  let i = 2;
  while (i + 4 < bytes.length) {
    if (bytes[i] !== 0xff) return 1;
    const marker = bytes[i + 1];
    const len = (bytes[i + 2] << 8) | bytes[i + 3];
    if (marker === 0xda || marker === 0xd9) return 1;
    // APP1 holding "Exif\0\0", then a TIFF header.
    if (marker === 0xe1 && String.fromCharCode(...bytes.subarray(i + 4, i + 8)) === "Exif") {
      const t = i + 10;
      const little = bytes[t] === 0x49;
      const u16 = (o: number) => (little ? bytes[t + o] | (bytes[t + o + 1] << 8) : (bytes[t + o] << 8) | bytes[t + o + 1]);
      const u32 = (o: number) => (little ? u16(o) + u16(o + 2) * 65536 : u16(o) * 65536 + u16(o + 2));
      const ifd = u32(4);
      const count = u16(ifd);
      for (let k = 0; k < count; k++) {
        const e = ifd + 2 + k * 12;
        if (t + e + 10 > i + 2 + len) break;
        if (u16(e) === 0x0112) {
          const v = u16(e + 8);
          return v >= 1 && v <= 8 ? v : 1;
        }
      }
      return 1;
    }
    i += 2 + len;
  }
  return 1;
}

/**
 * A one-page PDF showing a JPEG or PNG upright, filling a page of its own proportions.
 * `orientation`: the EXIF turn of a camera picture (see jpegOrientation).
 */
export async function imagePdf(bytes: Uint8Array, mime: "image/jpeg" | "image/png", title: string, orientation = 1): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const img = mime === "image/jpeg" ? await doc.embedJpg(bytes) : await doc.embedPng(bytes);
  // Orientations 5 to 8 turn the picture a quarter: its width becomes the page's height.
  const sideways = orientation >= 5;
  const w = sideways ? img.height : img.width;
  const h = sideways ? img.width : img.height;
  const k = LONG_SIDE / Math.max(w, h);
  const pw = Math.max(1, w * k);
  const ph = Math.max(1, h * k);
  const page = doc.addPage([pw, ph]);
  // The image space is the unit square; each matrix maps it to the page so the picture reads upright.
  const iw = img.width * k;
  const ih = img.height * k;
  const m: Record<number, [number, number, number, number, number, number]> = {
    1: [iw, 0, 0, ih, 0, 0],
    2: [-iw, 0, 0, ih, iw, 0],
    3: [-iw, 0, 0, -ih, iw, ih],
    4: [iw, 0, 0, -ih, 0, ih],
    5: [0, -iw, -ih, 0, ih, iw],
    6: [0, -iw, ih, 0, 0, iw],
    7: [0, iw, ih, 0, 0, 0],
    8: [0, iw, -ih, 0, ih, 0],
  };
  const name = page.node.newXObject("Im", img.ref);
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...(m[orientation] ?? m[1])), drawObject(name), popGraphicsState());
  doc.setTitle(title);
  doc.setProducer("Pliego");
  doc.setCreator("Pliego");
  return doc.save();
}

/** Whether any pixel of a picture is see-through. */
function hasAlpha(data: Uint8ClampedArray) {
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
  return false;
}

/**
 * A picture file as a one-page PDF. JPEG and PNG go in as they are; other kinds (WebP, GIF, BMP)
 * are drawn by the browser first, as PNG when they have transparency and JPEG when not.
 */
export async function imageFileToPdf(file: File): Promise<Uint8Array> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const title = file.name.replace(/\.[^.]+$/, "");
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
  const png = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  try {
    if (jpeg) return await imagePdf(bytes, "image/jpeg", title, jpegOrientation(bytes));
    if (png) return await imagePdf(bytes, "image/png", title);
  } catch {
    // A kind of JPEG or PNG the PDF writer does not take (CMYK, 16 bits…): the browser redraws it.
  }
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: file.type || "image/png" }));
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(bitmap, 0, 0);
    const alpha = hasAlpha(ctx.getImageData(0, 0, bitmap.width, bitmap.height).data);
    if (!alpha) {
      // JPEG keeps photos small; what was see-through is nothing here, so no white to add.
      const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: 0.92 });
      return imagePdf(new Uint8Array(await blob.arrayBuffer()), "image/jpeg", title);
    }
    const blob = await canvas.convertToBlob({ type: "image/png" });
    return imagePdf(new Uint8Array(await blob.arrayBuffer()), "image/png", title);
  } finally {
    bitmap.close();
  }
}

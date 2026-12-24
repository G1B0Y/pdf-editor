import { PDFDocument, concatTransformationMatrix, drawObject, popGraphicsState, pushGraphicsState } from "pdf-lib";
import type { Enhanced } from "./enhance";

/** Saves pixels as JPEG (browser: canvas); none: pages are stored losslessly. */
export type Jpeg = (e: Enhanced) => Promise<Uint8Array>;

/** Black and white, eight pixels a byte, 1 for white (DeviceGray at 1 bit). */
export function packBits(e: Enhanced): Uint8Array {
  const row = Math.ceil(e.width / 8);
  const out = new Uint8Array(row * e.height);
  for (let y = 0; y < e.height; y++)
    for (let x = 0; x < e.width; x++) if (e.data[y * e.width + x]) out[y * row + (x >> 3)] |= 0x80 >> (x & 7);
  return out;
}

/**
 * A PDF with one page per enhanced picture, each page the size given (points), the picture filling it.
 * Black and white goes as 1 bit a pixel, compressed without loss; colour and grey as JPEG when one can be made.
 */
export async function scanPdf(pages: Array<{ width: number; height: number; image: Enhanced }>, jpeg?: Jpeg): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setProducer("Pliego");
  doc.setCreator("Pliego");
  for (const { width, height, image } of pages) {
    const page = doc.addPage([width, height]);
    let ref;
    if (image.mode !== "bw" && jpeg) {
      const embedded = await doc.embedJpg(await jpeg(image));
      ref = embedded.ref;
      await embedded.embed();
    } else {
      const bw = image.mode === "bw";
      const stream = doc.context.flateStream(bw ? packBits(image) : image.data, {
        Type: "XObject",
        Subtype: "Image",
        Width: image.width,
        Height: image.height,
        ColorSpace: image.mode === "color" ? "DeviceRGB" : "DeviceGray",
        BitsPerComponent: bw ? 1 : 8,
      });
      ref = doc.context.register(stream);
    }
    const name = page.node.newXObject("Scan", ref);
    page.pushOperators(pushGraphicsState(), concatTransformationMatrix(width, 0, 0, height, 0, 0), drawObject(name), popGraphicsState());
  }
  return doc.save();
}

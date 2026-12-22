import { PDFBool, PDFDict, PDFName, PDFNumber, PDFRawStream, type PDFDocument } from "pdf-lib";
import { channelsOf, filterOf, rawPixels } from "../convert/optimize";

/**
 * The pixels of a picture of the file, when Pliego can read them as they are: a JPEG (its bytes are
 * the picture) or raw 8-bit gray or RGB samples, each with an optional soft mask for transparency.
 * Anything else (CMYK, indexed colours, 1-bit masks, JBIG2…) gives null: the caller takes a
 * picture of the rendered page instead.
 */
export type Decoded =
  | { kind: "jpeg"; bytes: Uint8Array; width: number; height: number; alpha: Uint8Array | null }
  | { kind: "raw"; pixels: Uint8Array; channels: 1 | 3; width: number; height: number; alpha: Uint8Array | null };

const numOf = (doc: PDFDocument, d: PDFDict, key: string) => {
  const v = doc.context.lookup(d.get(PDFName.of(key)));
  return v instanceof PDFNumber ? v.asNumber() : undefined;
};

export function decodeImage(doc: PDFDocument, obj: unknown): Decoded | null {
  if (!(obj instanceof PDFRawStream)) return null;
  const d = obj.dict;
  if (d.lookup(PDFName.of("Subtype")) !== PDFName.of("Image")) return null;
  const width = numOf(doc, d, "Width") ?? 0;
  const height = numOf(doc, d, "Height") ?? 0;
  if (!width || !height) return null;
  const mask = d.lookup(PDFName.of("ImageMask"));
  if (mask instanceof PDFBool && mask.asBoolean()) return null;
  // Inverted samples or colour-key / stencil masks change what is seen: left to the renderer.
  if (d.get(PDFName.of("Decode")) || d.get(PDFName.of("Mask"))) return null;
  if ((numOf(doc, d, "BitsPerComponent") ?? 8) !== 8) return null;
  const cs = channelsOf(doc, d);
  if (!cs) return null;

  let alpha: Uint8Array | null = null;
  const smask = doc.context.lookup(d.get(PDFName.of("SMask")));
  if (smask) {
    if (!(smask instanceof PDFRawStream)) return null;
    const sd = smask.dict;
    if (numOf(doc, sd, "Width") !== width || numOf(doc, sd, "Height") !== height) return null;
    if ((numOf(doc, sd, "BitsPerComponent") ?? 8) !== 8 || sd.get(PDFName.of("Decode")) || sd.get(PDFName.of("Matte"))) return null;
    alpha = rawPixels(doc, smask, 1);
    if (!alpha) return null;
  }

  const filter = filterOf(d);
  if (filter === "DCTDecode") {
    // A JPEG whose colours were turned around by an Adobe program (ColorTransform 0 on RGB) reads wrong in browsers.
    const parms = doc.context.lookup(d.get(PDFName.of("DecodeParms")));
    if (parms instanceof PDFDict && numOf(doc, parms, "ColorTransform") === 0) return null;
    return { kind: "jpeg", bytes: obj.contents, width, height, alpha };
  }
  const pixels = rawPixels(doc, obj, cs.channels);
  if (!pixels) return null;
  return { kind: "raw", pixels, channels: cs.channels, width, height, alpha };
}

/** RGBA samples of raw pixels and their mask. */
export function toRgba(px: Uint8Array, channels: 1 | 3, alpha: Uint8Array | null, w: number, h: number): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let p = 0, i = 0; p < w * h; p++, i += channels) {
    const o = p * 4;
    if (channels === 1) out[o] = out[o + 1] = out[o + 2] = px[i];
    else {
      out[o] = px[i];
      out[o + 1] = px[i + 1];
      out[o + 2] = px[i + 2];
    }
    out[o + 3] = alpha ? alpha[p] : 255;
  }
  return out;
}


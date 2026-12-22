import { unzlibSync, zlibSync } from "fflate";
import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream, decodePDFRawStream, type PDFDocument, type PDFObject } from "pdf-lib";
import { IDENTITY, Lexer, mul, type Matrix } from "../textedit/contentStream";
import { pageContentBytes } from "../textedit/pdfPage";

/**
 * Makes a finished PDF lighter: pictures drawn bigger than any screen or printer needs are made
 * smaller and saved as JPEG, files repeated inside it (the same logo or font copied from each
 * merged document) are kept once, and parts saved without compression are compressed.
 */

export type OptimizeLevel = "light" | "balanced" | "strong";

export const LEVELS: Record<OptimizeLevel, { dpi: number; quality: number; label: string; hint: string }> = {
  light: { dpi: 220, quality: 0.85, label: "Ligera", hint: "Imágenes a 220 ppp: no se nota al imprimir." },
  balanced: { dpi: 150, quality: 0.72, label: "Equilibrada", hint: "Imágenes a 150 ppp: bien en pantalla y al imprimir." },
  strong: { dpi: 96, quality: 0.55, label: "Máxima", hint: "Imágenes a 96 ppp: para enviar por correo o ver en pantalla." },
};

/** An image's pixels as the codec receives them: a JPEG file, or raw samples (1 or 3 per pixel). */
export type Source = { kind: "jpeg"; bytes: Uint8Array } | { kind: "raw"; pixels: Uint8Array; channels: 1 | 3 };

/** Draws an image at a new size and saves it as JPEG (browser: canvas). Null when it cannot. */
export type Codec = (src: Source, width: number, height: number, toWidth: number, toHeight: number, quality: number) => Promise<Uint8Array | null>;

export type OptimizeReport = {
  /** Pictures saved smaller. */
  images: number;
  /** Bytes taken off: pictures, repeated files and compression together. */
  saved: number;
};

const name = (d: PDFDict, key: string) => {
  const v = d.get(PDFName.of(key));
  return v instanceof PDFName ? v.decodeText() : undefined;
};

const num = (d: PDFDict, key: string, ctx: PDFDocument["context"]) => {
  const v = ctx.lookup(d.get(PDFName.of(key)));
  return v instanceof PDFNumber ? v.asNumber() : undefined;
};

/** The one filter of a stream (a name or a one-element array), "" for none, null for a chain. */
export function filterOf(d: PDFDict): string | null {
  const f = d.get(PDFName.of("Filter"));
  if (!f) return "";
  if (f instanceof PDFName) return f.decodeText();
  if (f instanceof PDFArray) {
    if (f.size() === 0) return "";
    if (f.size() === 1 && f.get(0) instanceof PDFName) return (f.get(0) as PDFName).decodeText();
  }
  return null;
}

/** Samples per pixel of a colour space Pliego can redraw: gray or RGB, plain or with an ICC profile. */
export function channelsOf(doc: PDFDocument, d: PDFDict): { channels: 1 | 3; icc: boolean } | null {
  const cs = doc.context.lookup(d.get(PDFName.of("ColorSpace")));
  if (cs instanceof PDFName) {
    const n = cs.decodeText();
    return n === "DeviceRGB" ? { channels: 3, icc: false } : n === "DeviceGray" ? { channels: 1, icc: false } : null;
  }
  if (cs instanceof PDFArray && cs.size() === 2 && cs.lookup(0) instanceof PDFName && (cs.lookup(0) as PDFName).decodeText() === "ICCBased") {
    const profile = cs.lookup(1);
    const n = profile instanceof PDFStream ? num(profile.dict, "N", doc.context) : undefined;
    return n === 3 ? { channels: 3, icc: true } : n === 1 ? { channels: 1, icc: true } : null;
  }
  return null;
}

/** Undoes the PNG predictors (Predictor 10 to 15) a Flate stream may use, row by row. */
export function unpredict(data: Uint8Array, columns: number, colors: number): Uint8Array | null {
  const bpp = colors;
  const row = columns * colors;
  const rows = Math.floor(data.length / (row + 1));
  if (rows * (row + 1) !== data.length) return null;
  const out = new Uint8Array(rows * row);
  for (let y = 0; y < rows; y++) {
    const type = data[y * (row + 1)];
    const src = y * (row + 1) + 1;
    const at = y * row;
    for (let x = 0; x < row; x++) {
      const raw = data[src + x];
      const a = x >= bpp ? out[at + x - bpp] : 0;
      const b = y ? out[at - row + x] : 0;
      const c = x >= bpp && y ? out[at - row + x - bpp] : 0;
      let v: number;
      switch (type) {
        case 0:
          v = raw;
          break;
        case 1:
          v = raw + a;
          break;
        case 2:
          v = raw + b;
          break;
        case 3:
          v = raw + ((a + b) >> 1);
          break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          v = raw + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
          break;
        }
        default:
          return null;
      }
      out[at + x] = v & 0xff;
    }
  }
  return out;
}

/** The samples of an image saved raw or with Flate, or null when they are not plain 8-bit samples. */
export function rawPixels(doc: PDFDocument, stream: PDFRawStream, channels: number): Uint8Array | null {
  const d = stream.dict;
  const w = num(d, "Width", doc.context) ?? 0;
  const h = num(d, "Height", doc.context) ?? 0;
  const filter = filterOf(d);
  let data: Uint8Array;
  if (filter === "") data = stream.contents;
  else if (filter === "FlateDecode") {
    try {
      data = unzlibSync(stream.contents);
    } catch {
      return null;
    }
    const parms = doc.context.lookup(d.get(PDFName.of("DecodeParms")));
    const predictor = parms instanceof PDFDict ? (num(parms, "Predictor", doc.context) ?? 1) : 1;
    if (predictor >= 10) {
      const p = parms as PDFDict;
      const cols = num(p, "Columns", doc.context) ?? 1;
      const colors = num(p, "Colors", doc.context) ?? 1;
      const bpc = num(p, "BitsPerComponent", doc.context) ?? 8;
      if (bpc !== 8 || cols !== w || colors !== channels) return null;
      const un = unpredict(data, cols, colors);
      if (!un) return null;
      data = un;
    } else if (predictor !== 1) return null;
  } else return null;
  return data.length >= w * h * channels ? data.subarray(0, w * h * channels) : null;
}

/** A quick fingerprint of some bytes (FNV-1a), to find candidates for being the same file. */
function fingerprint(bytes: Uint8Array) {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193);
  return (h >>> 0).toString(36) + ":" + bytes.length;
}

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((v, i) => v === b[i]);

function dictKey(d: PDFDict) {
  return d
    .entries()
    .filter(([k]) => k.decodeText() !== "Length")
    .map(([k, v]) => `${k.toString()} ${v.toString()}`)
    .sort()
    .join(" ");
}

/** Puts `to` wherever an object points at a key of `map`, in every object of the file. */
function repoint(doc: PDFDocument, map: Map<PDFRef, PDFRef>) {
  const fix = (o: PDFObject): PDFObject => {
    if (o instanceof PDFRef) return map.get(o) ?? o;
    if (o instanceof PDFDict) {
      for (const [k, v] of o.entries()) {
        const n = fix(v);
        if (n !== v) o.set(k, n);
      }
    } else if (o instanceof PDFArray) {
      for (let i = 0; i < o.size(); i++) {
        const v = o.get(i);
        const n = fix(v);
        if (n !== v) o.set(i, n);
      }
    } else if (o instanceof PDFStream) fix(o.dict);
    return o;
  };
  for (const [, obj] of doc.context.enumerateIndirectObjects()) fix(obj);
  const t = doc.context.trailerInfo;
  if (t.Root instanceof PDFRef && map.has(t.Root)) t.Root = map.get(t.Root)!;
}

/** Keeps one copy of streams that are the same file (same bytes, same description). Returns the bytes taken off. */
export function dedupe(doc: PDFDocument): number {
  const seen = new Map<string, Array<{ ref: PDFRef; stream: PDFRawStream; dict: string }>>();
  const map = new Map<PDFRef, PDFRef>();
  let saved = 0;
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream) || obj.contents.length < 64) continue;
    const key = fingerprint(obj.contents);
    const dict = dictKey(obj.dict);
    const list = seen.get(key) ?? [];
    const twin = list.find((x) => x.dict === dict && sameBytes(x.stream.contents, obj.contents));
    if (twin) {
      map.set(ref, twin.ref);
      saved += obj.contents.length;
    } else {
      list.push({ ref, stream: obj, dict });
      seen.set(key, list);
    }
  }
  if (!map.size) return 0;
  repoint(doc, map);
  for (const ref of map.keys()) doc.context.delete(ref);
  return saved;
}

/** Compresses the streams saved without any filter. Returns the bytes taken off. */
export function compressPlain(doc: PDFDocument): number {
  let saved = 0;
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream) || obj.contents.length < 256 || filterOf(obj.dict) !== "") continue;
    const type = name(obj.dict, "Type");
    // XMP metadata stays readable as it is (archiving checks expect it so).
    if (type === "Metadata" || type === "XRef") continue;
    const packed = zlibSync(obj.contents, { level: 9 });
    if (packed.length >= obj.contents.length * 0.9) continue;
    const dict = obj.dict.clone(doc.context);
    dict.set(PDFName.of("Filter"), PDFName.of("FlateDecode"));
    dict.delete(PDFName.of("DecodeParms"));
    doc.context.assign(ref, PDFRawStream.of(dict, packed));
    saved += obj.contents.length - packed.length;
  }
  return saved;
}

/**
 * How big each picture is drawn, in points (the largest it is drawn anywhere), read from the pages'
 * content and the forms they draw. Pictures not found (in annotations, patterns) are not listed.
 */
export function drawnSizes(doc: PDFDocument): Map<PDFRef, { w: number; h: number }> {
  const ctx = doc.context;
  const sizes = new Map<PDFRef, { w: number; h: number }>();
  const visiting = new Set<PDFRef>();
  const walk = (bytes: Uint8Array, resources: PDFDict | undefined, start: Matrix, depth: number) => {
    const xobjects = resources?.lookupMaybe(PDFName.of("XObject"), PDFDict);
    const lex = new Lexer(bytes);
    const stack: Matrix[] = [];
    let ctm = start;
    let args: Array<number | string> = [];
    for (let tok = lex.next(); tok; tok = lex.next()) {
      if (tok.t === "num") args.push(tok.v);
      else if (tok.t === "name") args.push(tok.v);
      else if (tok.t === "op") {
        switch (tok.v) {
          case "q":
            stack.push(ctm);
            break;
          case "Q":
            ctm = stack.pop() ?? ctm;
            break;
          case "cm":
            if (args.length === 6 && args.every((a) => typeof a === "number")) ctm = mul(args as unknown as Matrix, ctm);
            break;
          case "ID":
            lex.skipInlineImage();
            break;
          case "Do": {
            const name = args[args.length - 1];
            const ref = typeof name === "string" ? xobjects?.get(PDFName.of(name)) : undefined;
            const obj = ref instanceof PDFRef ? ctx.lookup(ref) : undefined;
            if (!(ref instanceof PDFRef) || !(obj instanceof PDFStream)) break;
            const sub = obj.dict.get(PDFName.of("Subtype"));
            if (sub === PDFName.of("Image")) {
              const w = Math.hypot(ctm[0], ctm[1]);
              const h = Math.hypot(ctm[2], ctm[3]);
              const was = sizes.get(ref);
              sizes.set(ref, { w: Math.max(w, was?.w ?? 0), h: Math.max(h, was?.h ?? 0) });
            } else if (sub === PDFName.of("Form") && depth < 8 && !visiting.has(ref) && obj instanceof PDFRawStream) {
              const m = obj.dict.lookupMaybe(PDFName.of("Matrix"), PDFArray);
              const nums = m?.asArray().map((v) => (v instanceof PDFNumber ? v.asNumber() : NaN));
              const own = nums?.length === 6 && nums.every(Number.isFinite) ? (nums as Matrix) : IDENTITY;
              let data: Uint8Array;
              try {
                data = decodePDFRawStream(obj).decode();
              } catch {
                break;
              }
              visiting.add(ref);
              walk(data, obj.dict.lookupMaybe(PDFName.of("Resources"), PDFDict) ?? resources, mul(own, ctm), depth + 1);
              visiting.delete(ref);
            }
            break;
          }
        }
        args = [];
      } else args = [];
    }
  };
  for (const page of doc.getPages()) {
    let bytes: Uint8Array;
    try {
      bytes = pageContentBytes(page);
    } catch {
      continue;
    }
    walk(bytes, page.node.Resources(), IDENTITY, 0);
  }
  return sizes;
}

/** The largest side of any page, in points: the most room a picture can be shown in. */
function largestPage(doc: PDFDocument) {
  let most = 0;
  for (const p of doc.getPages()) {
    const { width, height } = p.getSize();
    most = Math.max(most, width, height);
  }
  return most || 842;
}

/** Saves pictures smaller. Pictures that are masks, or in colours Pliego cannot redraw, stay as they are. */
export async function shrinkImages(doc: PDFDocument, level: OptimizeLevel, codec: Codec): Promise<{ images: number; saved: number }> {
  const { dpi, quality } = LEVELS[level];
  const ctx = doc.context;
  // Each picture needs the level's resolution at the size it is drawn; one not found in the pages
  // gets at most the page's longest side at that resolution.
  const limit = Math.round((largestPage(doc) / 72) * dpi);
  const drawn = drawnSizes(doc);
  const masks = new Set<PDFRef>();
  const images: Array<[PDFRef, PDFRawStream]> = [];
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream) || name(obj.dict, "Subtype") !== "Image") continue;
    images.push([ref, obj]);
    const sm = obj.dict.get(PDFName.of("SMask"));
    if (sm instanceof PDFRef) masks.add(sm);
  }
  let count = 0;
  let saved = 0;
  for (const [ref, img] of images) {
    const d = img.dict;
    if (masks.has(ref) || img.contents.length < 12_000) continue;
    if (num(d, "BitsPerComponent", ctx) !== 8 || d.get(PDFName.of("ImageMask")) || d.get(PDFName.of("Decode"))) continue;
    // A colour-key mask names exact colours: JPEG would not keep them.
    if (ctx.lookup(d.get(PDFName.of("Mask"))) instanceof PDFArray) continue;
    const space = channelsOf(doc, d);
    if (!space) continue;
    const w = num(d, "Width", ctx) ?? 0;
    const h = num(d, "Height", ctx) ?? 0;
    if (w < 16 || h < 16) continue;
    const filter = filterOf(d);
    let src: Source;
    if (filter === "DCTDecode") src = { kind: "jpeg", bytes: img.contents };
    else if (filter === "" || filter === "FlateDecode") {
      const pixels = rawPixels(doc, img, space.channels);
      if (!pixels) continue;
      src = { kind: "raw", pixels, channels: space.channels };
    } else continue;
    const shown = drawn.get(ref);
    const scale = shown
      ? Math.min(1, Math.max(((shown.w / 72) * dpi) / w, ((shown.h / 72) * dpi) / h), limit / Math.max(w, h))
      : Math.min(1, limit / Math.max(w, h));
    // A JPEG already at the right size gains little from being saved again.
    if (src.kind === "jpeg" && scale > 0.85) continue;
    const tw = Math.max(1, Math.round(w * scale));
    const th = Math.max(1, Math.round(h * scale));
    let jpeg: Uint8Array | null = null;
    try {
      jpeg = await codec(src, w, h, tw, th, quality);
    } catch {
      jpeg = null;
    }
    if (!jpeg || jpeg.length > img.contents.length * 0.9) continue;
    const dict = d.clone(ctx);
    dict.set(PDFName.of("Width"), PDFNumber.of(tw));
    dict.set(PDFName.of("Height"), PDFNumber.of(th));
    dict.set(PDFName.of("Filter"), PDFName.of("DCTDecode"));
    dict.delete(PDFName.of("DecodeParms"));
    // The canvas writes colour JPEG: gray pictures become RGB ones; an RGB profile still applies.
    if (!(space.icc && space.channels === 3)) dict.set(PDFName.of("ColorSpace"), PDFName.of("DeviceRGB"));
    ctx.assign(ref, PDFRawStream.of(dict, jpeg));
    saved += img.contents.length - jpeg.length;
    count++;
  }
  return { images: count, saved };
}

/** All of it, in the order that saves the most: repeated files first, so each picture is redrawn once. */
export async function optimize(doc: PDFDocument, level: OptimizeLevel, codec: Codec): Promise<OptimizeReport> {
  let saved = dedupe(doc);
  const shrunk = await shrinkImages(doc, level, codec);
  saved += shrunk.saved;
  saved += compressPlain(doc);
  return { images: shrunk.images, saved };
}

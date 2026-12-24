/**
 * A document turned to shades of grey, in its data and not only in its look: the colours the pages
 * draw with, their pictures, the palettes of indexed pictures and the colours of annotations. What
 * cannot be rewritten (gradients, spot colours) is greyed by a last layer that keeps only lightness.
 */
import {
  PDFArray,
  PDFContentStream,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  decodePDFRawStream,
  type PDFObject,
  type PDFPage,
} from "pdf-lib";
import { Lexer, latin1, type Tok } from "../textedit/contentStream";
import { pageContentBytes } from "../textedit/pdfPage";
import { channelsOf, filterOf, rawPixels } from "../convert/optimize";

type Space = "gray" | "rgb" | "cmyk" | "other";

/** A JPEG made grey, the same size; null: left as it is. */
export type GrayJpeg = (jpeg: Uint8Array, width: number, height: number) => Promise<Uint8Array | null>;

const fmt = (v: number) => {
  const r = Math.round(Math.min(1, Math.max(0, v)) * 10000) / 10000;
  return r === 0 ? "0" : r === 1 ? "1" : r.toFixed(4).replace(/0+$/, "");
};
export const lumRgb = (r: number, g: number, b: number) => 0.3 * r + 0.59 * g + 0.11 * b;
export const lumCmyk = (c: number, m: number, y: number, k: number) => 1 - Math.min(1, 0.3 * c + 0.59 * m + 0.11 * y + k);

/** What kind of colour a colour space gives, from its value in a resources dictionary or its name. */
function spaceOf(doc: PDFDocument, v: PDFObject | undefined, depth = 0): Space {
  const o = v instanceof PDFRef ? doc.context.lookup(v) : v;
  if (o instanceof PDFName) {
    const n = o.decodeText();
    return n === "DeviceRGB" || n === "RGB" ? "rgb" : n === "DeviceCMYK" || n === "CMYK" ? "cmyk" : n === "DeviceGray" || n === "G" ? "gray" : "other";
  }
  if (o instanceof PDFArray && o.size() >= 1 && depth < 4) {
    const head = o.lookup(0);
    const kind = head instanceof PDFName ? head.decodeText() : "";
    if (kind === "CalRGB") return "rgb";
    if (kind === "CalGray") return "gray";
    if (kind === "ICCBased") {
      const profile = o.lookup(1);
      const n = profile instanceof PDFStream ? profile.dict.lookup(PDFName.of("N")) : undefined;
      const k = n instanceof PDFNumber ? n.asNumber() : 0;
      return k === 3 ? "rgb" : k === 4 ? "cmyk" : k === 1 ? "gray" : "other";
    }
  }
  return "other";
}

/** The colour spaces a stream's resources name, by name. */
function namedSpaces(doc: PDFDocument, resources: PDFDict | undefined): (name: string) => Space {
  const spaces = resources?.lookup(PDFName.of("ColorSpace"));
  return (name) => {
    const direct = spaceOf(doc, PDFName.of(name));
    if (direct !== "other") return direct;
    if (!(spaces instanceof PDFDict)) return "other";
    return spaceOf(doc, spaces.get(PDFName.of(name)));
  };
}

/**
 * The drawing of a content stream with its colours made grey; null when nothing changed. Colours
 * set by name, gradients and spot colours are left for the last layer.
 */
export function grayContent(bytes: Uint8Array, spaces: (name: string) => Space): Uint8Array | null {
  const lx = new Lexer(bytes);
  const parts: Uint8Array[] = [];
  const enc = new TextEncoder();
  let last = 0;
  let changed = false;
  let operands: Tok[] = [];
  let fill: Space = "gray";
  let stroke: Space = "gray";
  const stack: Array<[Space, Space]> = [];
  const replace = (from: number, to: number, text: string) => {
    parts.push(bytes.subarray(last, from), enc.encode(text));
    last = to;
    changed = true;
  };
  const nums = () => (operands.every((t) => t.t === "num") ? operands.map((t) => (t as { v: number }).v) : null);
  for (let tok = lx.next(); tok; tok = lx.next()) {
    if (tok.t !== "op") {
      operands.push(tok);
      continue;
    }
    const op = tok.v;
    const from = operands.length ? operands[0].s : tok.s;
    const v = nums();
    switch (op) {
      case "q":
        stack.push([fill, stroke]);
        break;
      case "Q":
        [fill, stroke] = stack.pop() ?? [fill, stroke];
        break;
      case "rg":
      case "RG":
        if (v?.length === 3) replace(from, tok.e, `${fmt(lumRgb(v[0], v[1], v[2]))} ${op === "rg" ? "g" : "G"}`);
        if (op === "rg") fill = "gray";
        else stroke = "gray";
        break;
      case "k":
      case "K":
        if (v?.length === 4) replace(from, tok.e, `${fmt(lumCmyk(v[0], v[1], v[2], v[3]))} ${op === "k" ? "g" : "G"}`);
        if (op === "k") fill = "gray";
        else stroke = "gray";
        break;
      case "g":
        fill = "gray";
        break;
      case "G":
        stroke = "gray";
        break;
      case "cs":
      case "CS": {
        const n = operands.length === 1 && operands[0].t === "name" ? spaces(operands[0].v) : "other";
        if (n === "rgb" || n === "cmyk") replace(from, tok.e, `/DeviceGray ${op}`);
        if (op === "cs") fill = n;
        else stroke = n;
        break;
      }
      case "sc":
      case "scn":
      case "SC":
      case "SCN": {
        const space = op === "sc" || op === "scn" ? fill : stroke;
        if (v && space === "rgb" && v.length === 3) replace(from, tok.e, `${fmt(lumRgb(v[0], v[1], v[2]))} ${op}`);
        else if (v && space === "cmyk" && v.length === 4) replace(from, tok.e, `${fmt(lumCmyk(v[0], v[1], v[2], v[3]))} ${op}`);
        break;
      }
      case "ID":
        lx.skipInlineImage();
        break;
    }
    operands = [];
  }
  if (!changed) return null;
  parts.push(bytes.subarray(last));
  const len = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** A stream's dictionary with new, compressed contents; the rest of its entries kept. */
function restream(doc: PDFDocument, old: PDFDict, bytes: Uint8Array, extra: Record<string, PDFObject | null> = {}) {
  const s = doc.context.flateStream(bytes);
  for (const [k, v] of old.entries()) {
    const key = k.decodeText();
    if (key === "Filter" || key === "DecodeParms" || key === "Length" || key in extra) continue;
    s.dict.set(k, v);
  }
  for (const [k, v] of Object.entries(extra)) if (v) s.dict.set(PDFName.of(k), v);
  return s;
}

function decoded(s: PDFStream): Uint8Array | null {
  try {
    if (s instanceof PDFRawStream) return decodePDFRawStream(s).decode();
    if (s instanceof PDFContentStream) return s.getUnencodedContents();
  } catch {
    return null;
  }
  return null;
}

function pageResources(page: PDFPage): PDFDict | undefined {
  let node: PDFDict | undefined = page.node;
  for (let i = 0; node && i < 32; i++) {
    const r = node.lookup(PDFName.of("Resources"));
    if (r instanceof PDFDict) return r;
    const parent: PDFObject | undefined = node.lookup(PDFName.of("Parent"));
    node = parent instanceof PDFDict ? parent : undefined;
  }
  return undefined;
}

/** A colour array of an annotation (/C, /IC, /BG, /BC): three or four numbers made grey. */
function grayArray(doc: PDFDocument, arr: PDFObject | undefined): PDFArray | null {
  if (!(arr instanceof PDFArray)) return null;
  const v = arr.asArray().map((n) => (n instanceof PDFNumber ? n.asNumber() : NaN));
  if (v.some(Number.isNaN)) return null;
  if (v.length === 3) {
    const y = Number(fmt(lumRgb(v[0], v[1], v[2])));
    return doc.context.obj([y, y, y]);
  }
  if (v.length === 4) return doc.context.obj([0, 0, 0, Number(fmt(1 - lumCmyk(v[0], v[1], v[2], v[3])))]);
  return null;
}

function grayPalette(base: Space, bytes: Uint8Array): Uint8Array | null {
  const out = Uint8Array.from(bytes);
  if (base === "rgb") {
    for (let i = 0; i + 2 < out.length; i += 3) out[i] = out[i + 1] = out[i + 2] = Math.round(lumRgb(out[i], out[i + 1], out[i + 2]));
    return out;
  }
  if (base === "cmyk") {
    for (let i = 0; i + 3 < out.length; i += 4) {
      const k = Math.round(255 * (1 - lumCmyk(out[i] / 255, out[i + 1] / 255, out[i + 2] / 255, out[i + 3] / 255)));
      out[i] = out[i + 1] = out[i + 2] = 0;
      out[i + 3] = k;
    }
    return out;
  }
  return null;
}

export type GrayReport = { streams: number; images: number };

export async function toGrayscale(doc: PDFDocument, jpeg?: GrayJpeg): Promise<GrayReport> {
  // Pictures embedded but not yet written (pdf-lib writes them on save) are written now, to be made grey.
  await doc.flush();
  const ctx = doc.context;
  let streams = 0;
  let images = 0;
  // What the pages draw.
  const pageContents = new Set<PDFRef>();
  for (const page of doc.getPages()) {
    const contents = page.node.get(PDFName.of("Contents"));
    if (contents instanceof PDFRef) pageContents.add(contents);
    else if (contents instanceof PDFArray) for (const c of contents.asArray()) if (c instanceof PDFRef) pageContents.add(c);
    const bytes = pageContentBytes(page);
    const out = grayContent(bytes, namedSpaces(doc, pageResources(page)));
    if (out) {
      page.node.set(PDFName.of("Contents"), ctx.register(ctx.flateStream(out)));
      streams++;
    }
  }
  // Drawings kept apart: form XObjects (annotations' looks among them) and tiling patterns.
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFStream) || pageContents.has(ref)) continue;
    const d = obj.dict;
    const subtype = d.lookup(PDFName.of("Subtype"));
    const kind = subtype instanceof PDFName ? subtype.decodeText() : "";
    const pattern = d.lookup(PDFName.of("PatternType"));
    if (kind === "Form" || (pattern instanceof PDFNumber && pattern.asNumber() === 1)) {
      const bytes = decoded(obj);
      if (!bytes) continue;
      const res = d.lookup(PDFName.of("Resources"));
      const out = grayContent(bytes, namedSpaces(doc, res instanceof PDFDict ? res : undefined));
      if (out) {
        ctx.assign(ref, restream(doc, d, out));
        streams++;
      }
      continue;
    }
    if (kind !== "Image" || !(obj instanceof PDFRawStream)) continue;
    if (d.get(PDFName.of("ImageMask")) || d.get(PDFName.of("Decode"))) continue;
    const bpc = d.lookup(PDFName.of("BitsPerComponent"));
    if (!(bpc instanceof PDFNumber) || bpc.asNumber() !== 8) continue;
    const cs = ctx.lookup(d.get(PDFName.of("ColorSpace")));
    // Indexed: the palette is made grey, the picture's indices stay.
    if (cs instanceof PDFArray && cs.size() === 4 && String(cs.lookup(0)) === "/Indexed") {
      const base = spaceOf(doc, cs.get(1));
      const lookup = cs.lookup(3);
      const bytes = lookup instanceof PDFString || lookup instanceof PDFHexString ? lookup.asBytes() : lookup instanceof PDFStream ? decoded(lookup) : null;
      const gray = bytes ? grayPalette(base, bytes) : null;
      if (!gray) continue;
      const next = ctx.obj([cs.get(0), cs.get(1), cs.get(2), PDFHexString.of([...gray].map((b) => b.toString(16).padStart(2, "0")).join(""))]);
      d.set(PDFName.of("ColorSpace"), next);
      images++;
      continue;
    }
    const w = (d.lookup(PDFName.of("Width")) as PDFNumber | undefined)?.asNumber() ?? 0;
    const h = (d.lookup(PDFName.of("Height")) as PDFNumber | undefined)?.asNumber() ?? 0;
    const filter = filterOf(d);
    const space = channelsOf(doc, d);
    if (space?.channels === 3 && (filter === "" || filter === "FlateDecode")) {
      const px = rawPixels(doc, obj, 3);
      if (!px) continue;
      const gray = new Uint8Array(w * h);
      for (let i = 0, j = 0; i < gray.length; i++, j += 3) gray[i] = Math.round(lumRgb(px[j], px[j + 1], px[j + 2]));
      ctx.assign(ref, restream(doc, d, gray, { ColorSpace: PDFName.of("DeviceGray") }));
      images++;
    } else if (space?.channels === 3 && filter === "DCTDecode" && jpeg) {
      const out = await jpeg(obj.contents, w, h).catch(() => null);
      if (!out) continue;
      ctx.assign(ref, PDFRawStream.of(d.clone(ctx), out));
      images++;
    } else if (!space && spaceOf(doc, d.get(PDFName.of("ColorSpace"))) === "cmyk" && (filter === "" || filter === "FlateDecode")) {
      const px = rawPixels(doc, obj, 4);
      if (!px) continue;
      const gray = new Uint8Array(w * h);
      for (let i = 0, j = 0; i < gray.length; i++, j += 4) gray[i] = Math.round(255 * lumCmyk(px[j] / 255, px[j + 1] / 255, px[j + 2] / 255, px[j + 3] / 255));
      ctx.assign(ref, restream(doc, d, gray, { ColorSpace: PDFName.of("DeviceGray") }));
      images++;
    }
  }
  // Annotations: their colours, and the colour their text is set in, for readers that redraw them.
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    for (let i = 0; i < (annots?.size() ?? 0); i++) {
      const a = annots!.lookup(i);
      if (!(a instanceof PDFDict)) continue;
      for (const key of ["C", "IC"]) {
        const g = grayArray(doc, a.lookup(PDFName.of(key)));
        if (g) a.set(PDFName.of(key), g);
      }
      const mk = a.lookup(PDFName.of("MK"));
      if (mk instanceof PDFDict)
        for (const key of ["BG", "BC"]) {
          const g = grayArray(doc, mk.lookup(PDFName.of(key)));
          if (g) mk.set(PDFName.of(key), g);
        }
      const da = a.lookup(PDFName.of("DA"));
      if (da instanceof PDFString || da instanceof PDFHexString) {
        const out = grayContent(da.asBytes(), () => "other");
        if (out) a.set(PDFName.of("DA"), PDFString.of(latin1(out)));
      }
    }
  }
  // The last layer: over each page, only the lightness of what is under it is kept.
  const gs = ctx.obj({ Type: "ExtGState", BM: "Saturation", ca: 1, CA: 1 });
  const gsRef = ctx.register(gs);
  for (const page of doc.getPages()) {
    const box = page.getCropBox();
    const name = page.node.newExtGState("GSGray", gsRef);
    const n = (v: number) => (Math.abs(v) < 1e-6 ? "0" : v.toFixed(3));
    const ops = `\nq /Artifact BMC /${name.decodeText()} gs 1 g ${n(box.x)} ${n(box.y)} ${n(box.width)} ${n(box.height)} re f EMC Q\n`;
    const end = ctx.register(ctx.flateStream(ops));
    const contents = page.node.get(PDFName.of("Contents"));
    if (contents instanceof PDFArray) contents.push(end);
    else page.node.set(PDFName.of("Contents"), ctx.obj(contents ? [contents, end] : [end]));
  }
  return { streams, images };
}

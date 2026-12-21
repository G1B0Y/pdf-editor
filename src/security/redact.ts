import {
  PDFArray,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFStream,
  concatTransformationMatrix,
  drawObject,
  popGraphicsState,
  pushGraphicsState,
  type PDFDocument,
  type PDFObject,
  type PDFPage,
} from "pdf-lib";
import type { Box } from "../annotations/types";
import type { Matrix } from "../textedit/contentStream";
import { pageContentBytes, pageFonts, userToPage } from "../textedit/pdfPage";
import type { TextLine } from "../textedit/lines";
import { redactContent, type XObjectKind } from "./redactContent";

/** A page drawn as a picture, with its areas already blacked out, and the text it keeps outside them. */
export type Raster = { bytes: Uint8Array; mime: "image/png" | "image/jpeg"; lines: TextLine[] };

export type PageRedaction = {
  glyphs: number;
  paths: number;
  annots: number;
  /** Why the page has to become a picture, or null. */
  raster: "image" | "form" | "text" | null;
  /** Form fields with a box under an area: the whole field goes, its value with it. */
  fields: Set<string>;
};

const touch = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export const touchesAny = (b: Box, areas: Box[]) => areas.some((a) => touch(a, b));

function pageXObjects(page: PDFPage) {
  const res = page.node.Resources();
  const dict = res?.lookup(PDFName.of("XObject"));
  return (name: string): XObjectKind => {
    if (!(dict instanceof PDFDict)) return null;
    const x = dict.lookup(PDFName.of(name));
    if (!(x instanceof PDFStream)) return null;
    const sub = x.dict.lookup(PDFName.of("Subtype"));
    if (sub === PDFName.of("Image")) return { kind: "image" };
    if (sub !== PDFName.of("Form")) return null;
    const nums = (k: string, fallback: number[]) => {
      const a = x.dict.lookup(PDFName.of(k));
      return a instanceof PDFArray ? a.asArray().map((v) => (x.dict.context.lookup(v) as PDFNumber).asNumber?.() ?? 0) : fallback;
    };
    return { kind: "form", bbox: nums("BBox", [0, 0, 0, 0]) as [number, number, number, number], matrix: nums("Matrix", [1, 0, 0, 1, 0, 0]) as Matrix };
  };
}

/** The field a widget belongs to: the top of its /Parent chain. */
function fieldRoot(page: PDFPage, ref: PDFRef) {
  let root = ref;
  let dict = page.node.context.lookup(ref);
  while (dict instanceof PDFDict) {
    const p = dict.get(PDFName.of("Parent"));
    if (!(p instanceof PDFRef)) break;
    root = p;
    dict = page.node.context.lookup(p);
  }
  return root.toString();
}

/**
 * Redacts one page in place: its content (unless it has to become a picture) and every
 * annotation, link or form box that touches an area. `areas` are in page space.
 */
export function redactPage(page: PDFPage, rotate: number, areas: Box[]): PageRedaction {
  const toPage = userToPage(page.getCropBox(), rotate);
  const ctx = page.node.context;
  const res = redactContent(pageContentBytes(page), pageFonts(page), pageXObjects(page), toPage, areas);
  if (res.changed && !res.raster) page.node.set(PDFName.of("Contents"), ctx.register(ctx.flateStream(res.bytes)));

  // Annotations: links, comments and form boxes under an area go, with their popups.
  const fields = new Set<string>();
  let annots = 0;
  const list = page.node.Annots();
  if (list) {
    const gone = new Set<string>();
    for (let i = list.size() - 1; i >= 0; i--) {
      const ref = list.get(i);
      const a = ref instanceof PDFRef ? ctx.lookup(ref) : ref;
      if (!(a instanceof PDFDict)) continue;
      const r = a.lookup(PDFName.of("Rect"));
      if (!(r instanceof PDFArray) || r.size() < 4) continue;
      const [x0, y0, x1, y1] = r.asArray().map((v) => (ctx.lookup(v) as PDFNumber).asNumber?.() ?? 0);
      const [px0, py0] = toPage(x0, y0);
      const [px1, py1] = toPage(x1, y1);
      const box = { x: Math.min(px0, px1), y: Math.min(py0, py1), w: Math.abs(px1 - px0), h: Math.abs(py1 - py0) };
      if (!touchesAny(box, areas)) continue;
      if (a.get(PDFName.of("Subtype")) === PDFName.of("Widget") && ref instanceof PDFRef) fields.add(fieldRoot(page, ref));
      if (ref instanceof PDFRef) gone.add(ref.toString());
      list.remove(i);
      annots++;
    }
    for (let i = list.size() - 1; i >= 0; i--) {
      const a = ctx.lookup(list.get(i));
      const parent = a instanceof PDFDict ? a.get(PDFName.of("Parent")) : null;
      if (parent instanceof PDFRef && gone.has(parent.toString()) && a instanceof PDFDict && a.get(PDFName.of("Subtype")) === PDFName.of("Popup")) list.remove(i);
    }
  }
  // A thumbnail would still show what was under the areas.
  page.node.delete(PDFName.of("Thumb"));
  return { glyphs: res.glyphs, paths: res.paths, annots, raster: res.raster, fields };
}

/** Takes every box of the given form fields off every page, so the fields (and their values) leave the file. */
export function dropFields(doc: PDFDocument, roots: Set<string>) {
  if (!roots.size) return;
  for (const page of doc.getPages()) {
    const list = page.node.Annots();
    if (!list) continue;
    for (let i = list.size() - 1; i >= 0; i--) {
      const ref = list.get(i);
      if (ref instanceof PDFRef && roots.has(fieldRoot(page, ref))) list.remove(i);
    }
  }
}

/**
 * Replaces everything drawn on a page by a picture of it (taken with the areas blacked out).
 * Fonts, images and drawings of the old page leave with their resources.
 */
export async function replaceWithPicture(doc: PDFDocument, page: PDFPage, matrix: Matrix, pic: Raster, W: number, H: number) {
  const ctx = doc.context;
  page.node.set(PDFName.of("Contents"), ctx.obj([]));
  page.node.set(PDFName.of("Resources"), ctx.obj({}));
  const img = pic.mime === "image/jpeg" ? await doc.embedJpg(pic.bytes) : await doc.embedPng(pic.bytes);
  const name = page.node.newXObject("Pic", img.ref);
  page.pushOperators(
    pushGraphicsState(),
    concatTransformationMatrix(...matrix),
    concatTransformationMatrix(W, 0, 0, H, 0, 0),
    drawObject(name),
    popGraphicsState(),
  );
}

/**
 * pdf-lib writes every object it holds, even those nothing points to any more: the old content of
 * an edited or redacted page would still be inside the file. This drops what cannot be reached.
 */
export function dropUnreachable(doc: PDFDocument) {
  const ctx = doc.context;
  const keep = new Set<string>();
  const stack: PDFObject[] = [];
  const t = ctx.trailerInfo;
  for (const r of [t.Root, t.Info, t.Encrypt]) if (r) stack.push(r as PDFObject);
  while (stack.length) {
    const o = stack.pop()!;
    if (o instanceof PDFRef) {
      const k = o.toString();
      if (keep.has(k)) continue;
      keep.add(k);
      const v = ctx.lookup(o);
      if (v) stack.push(v);
    } else if (o instanceof PDFDict) {
      for (const [, v] of o.entries()) stack.push(v);
    } else if (o instanceof PDFArray) {
      for (const v of o.asArray()) stack.push(v);
    } else if (o instanceof PDFStream) {
      stack.push(o.dict);
    }
  }
  for (const [ref] of ctx.enumerateIndirectObjects()) if (!keep.has(ref.toString())) ctx.delete(ref);
}

/**
 * Lines of hidden text (OCR) with the words under the areas taken out. Characters are taken as
 * equally wide, which is how the hidden text is stretched over the scan.
 */
export function cutLines(lines: TextLine[], areas: Box[]): TextLine[] {
  const out: TextLine[] = [];
  for (const l of lines) {
    const chars = [...l.text];
    const cw = (l.x1 - l.x0) / Math.max(1, chars.length);
    const top = l.y - l.size * 0.8;
    const h = l.size;
    let run: { from: number; text: string } | null = null;
    const push = (end: number) => {
      if (run && run.text.trim()) out.push({ ...l, id: `${l.id}-${run.from}`, text: run.text, x0: l.x0 + run.from * cw, x1: l.x0 + end * cw });
      run = null;
    };
    chars.forEach((ch, i) => {
      const hit = touchesAny({ x: l.x0 + i * cw + cw * 0.2, y: top, w: cw * 0.6, h }, areas);
      if (hit) push(i);
      else if (run) run.text += ch;
      else run = { from: i, text: ch };
    });
    push(chars.length);
  }
  return out;
}

import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRef, PDFStream, type PDFDocument, type PDFPage } from "pdf-lib";
import { apply, mul, type Matrix } from "../textedit/contentStream";

/**
 * Flattening: annotations become part of the page. Each one's appearance (what a reader draws for
 * it) is drawn into the page's content where the annotation sits, and the annotation is taken out,
 * so nobody can move, change or delete it. Links stay (they lead somewhere, they draw nothing) and so
 * do form fields, which the form's own flattening handles.
 */

/** Kinds left alone: fields, links, the pop-up windows of comments (which go with their comment). */
const KEEP = new Set(["Widget", "Link"]);

/** Annotation flags: hidden, and not shown on screen. */
const HIDDEN = 1 << 1;
const NO_VIEW = 1 << 5;

const num = (o: unknown) => (o instanceof PDFNumber ? o.asNumber() : NaN);

function numbers(a: unknown, n: number): number[] | null {
  if (!(a instanceof PDFArray) || a.size() < n) return null;
  const v = Array.from({ length: n }, (_, i) => num(a.lookup(i)));
  return v.some(Number.isNaN) ? null : v;
}

/** The appearance a reader would draw for an annotation: its normal one, in its current state. */
function appearance(d: PDFDict): { stream: PDFStream; ref: PDFRef | null } | null {
  const ap = d.lookup(PDFName.of("AP"));
  if (!(ap instanceof PDFDict)) return null;
  let raw = ap.get(PDFName.of("N"));
  let n = ap.lookup(PDFName.of("N"));
  if (n instanceof PDFDict && !(n instanceof PDFStream)) {
    const as = d.lookup(PDFName.of("AS"));
    if (!(as instanceof PDFName)) return null;
    raw = n.get(as);
    n = n.lookup(as);
  }
  if (!(n instanceof PDFStream)) return null;
  return { stream: n, ref: raw instanceof PDFRef ? raw : null };
}

/** The annotations of a page that flattening would fix in place. */
export function flattenable(page: PDFPage): number {
  const list = page.node.lookup(PDFName.of("Annots"));
  if (!(list instanceof PDFArray)) return 0;
  let n = 0;
  for (let i = 0; i < list.size(); i++) {
    const d = list.lookup(i);
    if (!(d instanceof PDFDict)) continue;
    const sub = d.lookup(PDFName.of("Subtype"));
    if (sub instanceof PDFName && (KEEP.has(sub.decodeText()) || sub.decodeText() === "Popup")) continue;
    n++;
  }
  return n;
}

/**
 * Draws each annotation's appearance into the page and takes the annotation out. Returns how many
 * were fixed in place. Hidden annotations, and those with nothing to draw, just go.
 */
export function flattenAnnotations(page: PDFPage): number {
  const list = page.node.lookup(PDFName.of("Annots"));
  if (!(list instanceof PDFArray)) return 0;
  const ctx = page.node.context;
  const ops: string[] = [];
  let drawn = 0;
  for (let i = list.size() - 1; i >= 0; i--) {
    const d = list.lookup(i);
    if (!(d instanceof PDFDict)) continue;
    const sub = d.lookup(PDFName.of("Subtype"));
    const kind = sub instanceof PDFName ? sub.decodeText() : "";
    if (KEEP.has(kind)) continue;
    list.remove(i);
    if (kind === "Popup") continue;
    const flags = num(d.lookup(PDFName.of("F")));
    if (!Number.isNaN(flags) && flags & (HIDDEN | NO_VIEW)) continue;
    const ap = appearance(d);
    const rect = numbers(d.lookup(PDFName.of("Rect")), 4);
    if (!ap || !rect) continue;
    const bbox = numbers(ap.stream.dict.lookup(PDFName.of("BBox")), 4);
    if (!bbox) continue;
    const m = (numbers(ap.stream.dict.lookup(PDFName.of("Matrix")), 6) ?? [1, 0, 0, 1, 0, 0]) as Matrix;
    // The appearance's box, through its own matrix, is fitted onto the annotation's rectangle.
    const corners = [apply(m, bbox[0], bbox[1]), apply(m, bbox[2], bbox[1]), apply(m, bbox[0], bbox[3]), apply(m, bbox[2], bbox[3])];
    const xs = corners.map((c) => c[0]);
    const ys = corners.map((c) => c[1]);
    const bx = Math.min(...xs);
    const by = Math.min(...ys);
    const bw = Math.max(...xs) - bx;
    const bh = Math.max(...ys) - by;
    const [x0, y0, x1, y1] = [Math.min(rect[0], rect[2]), Math.min(rect[1], rect[3]), Math.max(rect[0], rect[2]), Math.max(rect[1], rect[3])];
    const sx = bw > 1e-6 ? (x1 - x0) / bw : 1;
    const sy = bh > 1e-6 ? (y1 - y0) / bh : 1;
    const fit = mul([1, 0, 0, 1, -bx, -by], [sx, 0, 0, sy, x0, y0]);
    // A form XObject needs its type said; some writers leave it out of appearances.
    ap.stream.dict.set(PDFName.of("Type"), PDFName.of("XObject"));
    ap.stream.dict.set(PDFName.of("Subtype"), PDFName.of("Form"));
    const ref = ap.ref ?? ctx.register(ap.stream);
    const name = page.node.newXObject("Flat", ref);
    ops.unshift(`q ${fit.map((v) => +v.toFixed(5)).join(" ")} cm ${name.toString()} Do Q`);
    drawn++;
  }
  if (!list.size()) page.node.delete(PDFName.of("Annots"));
  if (ops.length) {
    // On top of everything, in a state of its own: as a reader draws annotations over the page.
    // The page's own content is closed in a state of its own first, so whatever it leaves set does not move them.
    page.node.wrapContentStreams(ctx.register(ctx.stream("q\n")), ctx.register(ctx.stream("\nQ\n")));
    page.node.addContentStream(ctx.register(ctx.flateStream(`q\n${ops.join("\n")}\nQ\n`)));
  }
  return drawn;
}

/** How many annotations the open files bring that flattening would fix (fields and links aside). */
export function countFlattenable(doc: PDFDocument, indices: number[]): number {
  return indices.reduce((n, i) => n + flattenable(doc.getPage(i)), 0);
}

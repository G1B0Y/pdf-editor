import { PDFDict, PDFName, PDFNumber, PDFRef, PDFStream, type PDFPage } from "pdf-lib";
import type { Box } from "../annotations/types";
import { IDENTITY, Lexer, apply, mul, type Matrix, type Tok } from "../textedit/contentStream";
import { pageContentBytes, userToPage } from "../textedit/pdfPage";

/**
 * The pictures a page draws itself (not inside a form object), found in its content in drawing
 * order, and the rewriting of that content when one is moved, resized or taken out. The picture
 * stays the same object of the file: only where it is drawn changes.
 */

export type PageImage = {
  /** Its place among the pictures the page draws, counting from 0: what an edit names it by. */
  n: number;
  /** The XObject's resource name; null for a picture written inside the content (inline). */
  name: string | null;
  /** Where its drawing operator starts and ends in the content. */
  s: number;
  e: number;
  /** User space at the moment it is drawn: the unit square maps onto the picture. */
  matrix: Matrix;
  /** Its corners in page space (top-left origin): bottom-left, bottom-right, top-right, top-left of the picture. */
  quad: [number, number][];
  /** The box around it in page space. */
  box: Box;
  /** Size of the picture in pixels. */
  width: number;
  height: number;
};

/** What to do with one picture: put it in a new box of the page, or take it out. */
export type ImageEdit = { n: number; to: Box } | { n: number; remove: true };

/** The affine map a function of the plane is, read from three points. */
function affine(f: (x: number, y: number) => [number, number]): Matrix {
  const [e, g] = f(0, 0);
  const [a1, b1] = f(1, 0);
  const [c1, d1] = f(0, 1);
  return [a1 - e, b1 - g, c1 - e, d1 - g, e, g];
}

export function invert([a, b, c, d, e, f]: Matrix): Matrix {
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-12) return IDENTITY;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}

/** User space to page space (the page as seen with its own rotation, in points from the top-left). */
export function pageMatrix(page: PDFPage, rotate: number): Matrix {
  return affine(userToPage(page.getCropBox(), rotate));
}

const num = (v: unknown) => (v instanceof PDFNumber ? v.asNumber() : 0);

function xobjectOf(page: PDFPage, name: string): PDFDict | null {
  const res = page.node.Resources();
  const xo = res?.lookup(PDFName.of("XObject"));
  if (!(xo instanceof PDFDict)) return null;
  const obj = xo.lookup(PDFName.of(name));
  // A stream's dictionary is what tells what it is.
  return obj instanceof PDFStream ? obj.dict : null;
}

function bounds(quad: [number, number][]): Box {
  const xs = quad.map((p) => p[0]);
  const ys = quad.map((p) => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

/** The pictures the page draws, in the order it draws them. */
export function pageImages(page: PDFPage, rotate: number, bytes = pageContentBytes(page)): PageImage[] {
  const toPage = pageMatrix(page, rotate);
  const out: PageImage[] = [];
  const lx = new Lexer(bytes);
  const stack: Matrix[] = [];
  let ctm: Matrix = IDENTITY;
  let operands: Tok[] = [];
  let inlineStart = -1;
  const place = (m: Matrix, name: string | null, s: number, e: number, width: number, height: number) => {
    const full = mul(m, toPage);
    const quad = ([[0, 0], [1, 0], [1, 1], [0, 1]] as const).map(([x, y]) => apply(full, x, y) as [number, number]);
    const box = bounds(quad);
    // Too small to see or to pick: a pixel of a pattern, or a picture drawn outside the page.
    if (box.w < 0.5 || box.h < 0.5) return;
    out.push({ n: out.length, name, s, e, matrix: m, quad, box, width, height });
  };
  for (let tk = lx.next(); tk; tk = lx.next()) {
    if (tk.t !== "op") {
      operands.push(tk);
      continue;
    }
    switch (tk.v) {
      case "q":
        stack.push(ctm);
        break;
      case "Q":
        ctm = stack.pop() ?? IDENTITY;
        break;
      case "cm": {
        const v = operands.filter((o) => o.t === "num").map((o) => (o as { v: number }).v);
        if (v.length === 6) ctm = mul(v as Matrix, ctm);
        break;
      }
      case "Do": {
        const name = operands.find((o) => o.t === "name") as (Tok & { t: "name" }) | undefined;
        const dict = name ? xobjectOf(page, name.v) : null;
        if (name && dict && dict.lookup(PDFName.of("Subtype")) === PDFName.of("Image"))
          place(ctm, name.v, name.s, tk.e, num(dict.lookup(PDFName.of("Width"))), num(dict.lookup(PDFName.of("Height"))));
        break;
      }
      case "BI":
        inlineStart = tk.s;
        break;
      case "ID": {
        // The picture's own dictionary: /W (or /Width) and /H (or /Height) give its size.
        let w = 0;
        let h = 0;
        for (let i = 0; i + 1 < operands.length; i++) {
          const k = operands[i];
          const v = operands[i + 1];
          if (k.t === "name" && v.t === "num") {
            if (k.v === "W" || k.v === "Width") w = v.v;
            if (k.v === "H" || k.v === "Height") h = v.v;
          }
        }
        lx.skipInlineImage();
        if (inlineStart >= 0) place(ctm, null, inlineStart, lx.i, w, h);
        inlineStart = -1;
        break;
      }
    }
    operands = [];
  }
  return out;
}

const fmt = (v: number) => (Math.abs(v) < 1e-7 ? "0" : String(Math.round(v * 10000) / 10000));

/**
 * The content with the edits made: a moved picture is drawn inside `q … cm … Q` with the change of
 * place, so nothing around it is touched; a removed one leaves nothing behind.
 */
export function rewriteImages(bytes: Uint8Array, images: PageImage[], edits: ImageEdit[], toPage: Matrix): Uint8Array {
  const byN = new Map(edits.map((e) => [e.n, e]));
  const fromPage = invert(toPage);
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  let at = 0;
  for (const img of images) {
    const ed = byN.get(img.n);
    if (!ed || img.s < at) continue;
    parts.push(bytes.subarray(at, img.s));
    if (!("remove" in ed)) {
      const b = img.box;
      const sx = b.w ? ed.to.w / b.w : 1;
      const sy = b.h ? ed.to.h / b.h : 1;
      // The change in page space: the old box onto the new one.
      const t: Matrix = [sx, 0, 0, sy, ed.to.x - b.x * sx, ed.to.y - b.y * sy];
      // The same change in user space, then as a step before the picture's own matrix.
      const u = mul(mul(toPage, t), fromPage);
      const x = mul(mul(img.matrix, u), invert(img.matrix));
      parts.push(enc.encode(` q ${x.map(fmt).join(" ")} cm `), bytes.subarray(img.s, img.e), enc.encode(" Q "));
    } else parts.push(enc.encode(" "));
    at = img.e;
  }
  parts.push(bytes.subarray(at));
  const out = new Uint8Array(parts.reduce((k, p) => k + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** Makes the edits on a page of a document being written. Returns how many pictures changed. */
export function editPageImages(page: PDFPage, rotate: number, edits: ImageEdit[]): number {
  if (!edits.length) return 0;
  const bytes = pageContentBytes(page);
  const images = pageImages(page, rotate, bytes);
  const known = edits.filter((e) => images.some((i) => i.n === e.n));
  if (!known.length) return 0;
  const next = rewriteImages(bytes, images, known, pageMatrix(page, rotate));
  const ctx = page.node.context;
  page.node.set(PDFName.of("Contents"), ctx.register(ctx.flateStream(next)));
  return known.length;
}

/** The XObject of a picture the page draws, to read its pixels. */
export function imageStream(page: PDFPage, name: string) {
  const res = page.node.Resources();
  const xo = res?.lookup(PDFName.of("XObject"));
  if (!(xo instanceof PDFDict)) return null;
  const ref = xo.get(PDFName.of(name));
  return ref instanceof PDFRef ? page.node.context.lookup(ref) : (xo.lookup(PDFName.of(name)) ?? null);
}


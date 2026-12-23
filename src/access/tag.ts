/**
 * Tags a PDF so screen readers can read it: what each page says becomes paragraphs and headings in
 * reading order, pictures become figures with their description (or are set aside as decoration),
 * and links, form fields and comments are listed where they are. What only decorates the page
 * (lines, fills, page numbers, watermarks) is marked as such and skipped by readers.
 *
 * The page's own drawing is not changed: marks are only added around what it draws.
 */
import {
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  decodePDFRawStream,
  type PDFDocument,
  type PDFPage,
} from "pdf-lib";
import { IDENTITY, Lexer, apply, mul, readContent, type Matrix, type ShowOp, type Tok } from "../textedit/contentStream";
import { pageContentBytes, pageFonts } from "../textedit/pdfPage";

/** What a picture says, by its key (see imageKey); null when it only decorates. */
export type Alts = Record<string, string | null>;

export type TagReport = {
  paragraphs: number;
  headings: number;
  figures: number;
  /** Figures still without a description. */
  figuresWithoutAlt: number;
  links: number;
  fields: number;
  annots: number;
  bookmarks: number;
  /** Fonts, descriptions and title all there: the file meets PDF/UA and says so. Set by the caller. */
  conforms?: boolean;
};

/** A short, stable name for a picture: its size and a hash of its bytes, the same in every copy of the file. */
export function imageKey(stream: PDFStream): string {
  const d = stream.dict;
  const w = d.lookup(PDFName.of("Width"));
  const h = d.lookup(PDFName.of("Height"));
  const bytes = stream instanceof PDFRawStream ? stream.contents : stream.getContents();
  let hash = 0x811c9dc5;
  const step = Math.max(1, Math.floor(bytes.length / 65536));
  for (let i = 0; i < bytes.length; i += step) hash = Math.imul(hash ^ bytes[i], 0x01000193);
  hash = Math.imul(hash ^ bytes.length, 0x01000193);
  return `${w instanceof PDFNumber ? w.asNumber() : 0}x${h instanceof PDFNumber ? h.asNumber() : 0}-${(hash >>> 0).toString(36)}`;
}

type Kind = "P" | "H1" | "H2";
type Elem = { tag: Kind | "Figure" | "Link" | "Form" | "Annot"; page: number; mcids: number[]; alt?: string; bbox?: number[]; objr?: PDFRef; text?: string };

/** One page read for tagging: its pieces of text, pictures and the rest, with where they are in the content. */
export type Piece =
  | { t: "text"; s: number; e: number; runs: ShowOp[]; artifact: boolean }
  | { t: "image"; s: number; e: number; key: string; bbox: number[]; artifact: boolean; full: boolean }
  | { t: "form"; s: number; e: number; text: boolean; artifact: boolean }
  | { t: "art"; s: number; e: number }
  | { t: "mark"; s: number; e: number; keep: boolean };

const PATH_START = new Set(["m", "re"]);
const PATH_GO = new Set(["l", "c", "v", "y", "h"]);
const PAINT = new Set(["S", "s", "f", "F", "f*", "B", "B*", "b", "b*"]);

function streamBytes(s: PDFStream): Uint8Array {
  return s instanceof PDFRawStream ? decodePDFRawStream(s).decode() : s.getContents();
}

/** Whether a form draws any text, looking into the forms it draws too. */
function formHasText(form: PDFStream, seen = new Set<PDFStream>()): boolean {
  if (seen.has(form)) return false;
  seen.add(form);
  let bytes: Uint8Array;
  try {
    bytes = streamBytes(form);
  } catch {
    return false;
  }
  const lx = new Lexer(bytes);
  const res = form.dict.lookup(PDFName.of("Resources"));
  const xo = res instanceof PDFDict ? res.lookup(PDFName.of("XObject")) : null;
  let last: Tok | null = null;
  for (let tk = lx.next(); tk; tk = lx.next()) {
    if (tk.t === "op") {
      if (tk.v === "BT") return true;
      if (tk.v === "ID") lx.skipInlineImage();
      if (tk.v === "Do" && last?.t === "name" && xo instanceof PDFDict) {
        const inner = xo.lookup(PDFName.of(last.v));
        if (inner instanceof PDFStream && inner.dict.lookup(PDFName.of("Subtype")) === PDFName.of("Form") && formHasText(inner, seen)) return true;
      }
    }
    last = tk;
  }
  return false;
}

/** Splits a page's content into what it shows: text objects, pictures, drawings, and marks already there. */
export function readPieces(page: PDFPage, bytes: Uint8Array = pageContentBytes(page)): Piece[] {
  const shows = readContent(bytes, pageFonts(page));
  const res = page.node.Resources();
  const xo = res?.lookup(PDFName.of("XObject"));
  const box = page.getCropBox();
  const pageArea = box.width * box.height;
  const pieces: Piece[] = [];
  const lx = new Lexer(bytes);
  let operands: Tok[] = [];
  let ctm: Matrix = IDENTITY;
  const stack: Matrix[] = [];
  /** Marks already in the content, open now: kept (layers, decoration) or dropped (old tags). */
  const marks: Array<{ keep: boolean; artifact: boolean }> = [];
  const inArtifact = () => marks.some((m) => m.artifact);
  let bt: number | null = null;
  let path: number | null = null;
  let bi: number | null = null;
  let si = 0;
  for (let tk = lx.next(); tk; tk = lx.next()) {
    if (tk.t !== "op") {
      operands.push(tk);
      continue;
    }
    const start = operands[0]?.s ?? tk.s;
    const op = tk.v;
    if (op === "BI") bi = start;
    else if (op === "ID") {
      lx.skipInlineImage();
      if (bi !== null && !inArtifact() && bt === null) pieces.push({ t: "art", s: bi, e: lx.i });
      bi = null;
    } else if (op === "BT") bt = start;
    else if (op === "ET" && bt !== null) {
      const runs: ShowOp[] = [];
      while (si < shows.length && shows[si].s < tk.e) {
        if (shows[si].s >= bt) runs.push(shows[si]);
        si++;
      }
      pieces.push({ t: "text", s: bt, e: tk.e, runs, artifact: inArtifact() });
      bt = null;
    } else if (op === "BDC" || op === "BMC") {
      const tag = operands[0]?.t === "name" ? operands[0].v : "";
      const keep = tag === "OC" || tag === "Artifact";
      marks.push({ keep, artifact: tag === "Artifact" });
      pieces.push({ t: "mark", s: start, e: tk.e, keep });
    } else if (op === "EMC") {
      const m = marks.pop();
      pieces.push({ t: "mark", s: start, e: tk.e, keep: m?.keep ?? true });
    } else if (bt === null) {
      if (op === "q") stack.push(ctm);
      else if (op === "Q") ctm = stack.pop() ?? IDENTITY;
      else if (op === "cm" && operands.length >= 6) {
        const n = operands.slice(-6).map((o) => (o.t === "num" ? o.v : 0)) as Matrix;
        ctm = mul(n, ctm);
      } else if (PATH_START.has(op) || (PATH_GO.has(op) && path === null)) {
        if (path === null) path = start;
      } else if (path !== null && (PAINT.has(op) || op === "n")) {
        if (op !== "n" && !inArtifact()) pieces.push({ t: "art", s: path, e: tk.e });
        path = null;
      } else if (op === "W" || op === "W*") {
        /* clipping: part of the path */
      } else if (op === "sh") {
        if (!inArtifact()) pieces.push({ t: "art", s: start, e: tk.e });
      } else if (op === "Do" && operands[0]?.t === "name" && xo instanceof PDFDict) {
        const obj = xo.lookup(PDFName.of(operands[0].v));
        if (obj instanceof PDFStream) {
          const sub = obj.dict.lookup(PDFName.of("Subtype"));
          if (sub === PDFName.of("Image")) {
            const pts = [
              [0, 0],
              [1, 0],
              [0, 1],
              [1, 1],
            ].map(([x, y]) => apply(ctm, x, y));
            const xs = pts.map((p) => p[0]);
            const ys = pts.map((p) => p[1]);
            const bbox = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
            const area = (bbox[2] - bbox[0]) * (bbox[3] - bbox[1]);
            // A hairline or a dot is drawing, not a picture.
            const tiny = bbox[2] - bbox[0] < 3 || bbox[3] - bbox[1] < 3;
            if (tiny) {
              if (!inArtifact()) pieces.push({ t: "art", s: start, e: tk.e });
            } else pieces.push({ t: "image", s: start, e: tk.e, key: imageKey(obj), bbox, artifact: inArtifact(), full: area >= pageArea * 0.8 });
          } else if (sub === PDFName.of("Form")) pieces.push({ t: "form", s: start, e: tk.e, text: formHasText(obj), artifact: inArtifact() });
        }
      }
    }
    operands = [];
  }
  return pieces;
}

/** The content with text put in at places and stretches taken out; what is put at one place keeps its order. */
function rewrite(bytes: Uint8Array, inserts: Array<{ at: number; text: string; order: number }>, drops: Array<[number, number]>) {
  const edits = [...inserts.map((i) => ({ at: i.at, end: i.at, text: i.text, order: i.order })), ...drops.map(([s, e], k) => ({ at: s, end: e, text: "", order: 1e9 + k }))];
  edits.sort((a, b) => a.at - b.at || a.order - b.order);
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  let at = 0;
  for (const ed of edits) {
    if (ed.at > at) parts.push(bytes.subarray(at, ed.at));
    at = Math.max(at, ed.at);
    if (ed.text) parts.push(enc.encode(` ${ed.text}`));
    at = Math.max(at, ed.end);
  }
  parts.push(bytes.subarray(at));
  const out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of parts) {
    out.set(x, o);
    o += x.length;
  }
  return out;
}

/** How big the words of a run are, in points, to tell headings from the rest. */
const runSize = (r: ShowOp) => Math.round(r.size * 10) / 10;

/** The size most of the document's words are set in. */
function bodySize(all: Piece[][]): number {
  const count = new Map<number, number>();
  for (const pieces of all)
    for (const p of pieces) if (p.t === "text" && !p.artifact) for (const r of p.runs) count.set(runSize(r), (count.get(runSize(r)) ?? 0) + Math.max(1, Math.abs(r.x1 - r.x0)));
  let best = 0;
  let size = 12;
  for (const [s, n] of count) if (n > best) [best, size] = [n, s];
  return size;
}

function kindOf(size: number, body: number): Kind {
  if (size >= body * 1.6) return "H1";
  if (size >= body * 1.2) return "H2";
  return "P";
}

/** A readable description of a link, from where it goes. */
function linkText(annot: PDFDict, pageOf: (ref: PDFRef) => number): string {
  const a = annot.lookup(PDFName.of("A"));
  if (a instanceof PDFDict) {
    const uri = a.lookup(PDFName.of("URI"));
    if (uri instanceof PDFString || uri instanceof PDFHexString) return uri.decodeText();
    const d = a.lookup(PDFName.of("D"));
    if (d instanceof PDFArray && d.get(0) instanceof PDFRef) return `Ir a la página ${pageOf(d.get(0) as PDFRef) + 1}`;
  }
  const dest = annot.lookup(PDFName.of("Dest"));
  if (dest instanceof PDFArray && dest.get(0) instanceof PDFRef) return `Ir a la página ${pageOf(dest.get(0) as PDFRef) + 1}`;
  return "Enlace";
}

/** A field's name as a person would say it: "nombre_completo" → "Nombre completo". */
export function fieldLabel(name: string) {
  const last = name.split(".").pop() ?? name;
  const words = last
    .replace(/([a-záéíóúñ])([A-ZÁÉÍÓÚÑ])/g, "$1 $2")
    .replace(/[_\-.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return words ? words[0].toUpperCase() + words.slice(1).toLowerCase() : "Campo";
}

const textOf = (o: unknown) => (o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : "");

/**
 * Tags the whole document. A document that already has tags of its own is not tagged again;
 * this one is built by Pliego, so tags from the original files did not survive and are rebuilt.
 */
export function tagDocument(doc: PDFDocument, opts: { alts: Alts; lang: string }): TagReport {
  const ctx = doc.context;
  const pages = doc.getPages();
  const report: TagReport = { paragraphs: 0, headings: 0, figures: 0, figuresWithoutAlt: 0, links: 0, fields: 0, annots: 0, bookmarks: 0 };
  const contents = pages.map((p) => pageContentBytes(p));
  const all = pages.map((p, i) => readPieces(p, contents[i]));
  const body = bodySize(all);
  const pageIndex = new Map(pages.map((p, i) => [p.ref.toString(), i]));
  const pageOf = (ref: PDFRef) => pageIndex.get(ref.toString()) ?? 0;
  const elems: Elem[] = [];
  const parentTree: PDFRef[][] = [];

  pages.forEach((page, pi) => {
    const bytes = contents[pi];
    const pieces = all[pi];
    // Words drawn invisibly over a scan (recognized text): the scan itself is then the page's background.
    const scanned = pieces.some((p) => p.t === "text" && p.runs.some((r) => r.render === 3));
    const inserts: Array<{ at: number; text: string; order: number }> = [];
    const drops: Array<[number, number]> = [];
    let mcid = 0;
    let order = 0;
    const put = (at: number, text: string) => inserts.push({ at, text, order: order++ });
    const pageElems: Elem[] = [];
    let current: (Elem & { last?: ShowOp; size?: number }) | null = null;

    const newElem = (tag: Elem["tag"]): Elem => {
      const e: Elem = { tag, page: pi, mcids: [] };
      pageElems.push(e);
      return e;
    };
    for (const p of pieces) {
      if (p.t === "mark") {
        if (!p.keep) drops.push([p.s, p.e]);
        continue;
      }
      if (p.t === "art") {
        put(p.s, "/Artifact BMC\n");
        put(p.e, "\nEMC\n");
        continue;
      }
      if (p.t === "image") {
        if (p.artifact) continue;
        const alt = opts.alts[p.key];
        if (alt === null || (scanned && p.full)) {
          put(p.s, "/Artifact BMC\n");
          put(p.e, "\nEMC\n");
          continue;
        }
        const e = newElem("Figure");
        e.mcids.push(mcid);
        e.bbox = p.bbox;
        if (alt) e.alt = alt;
        put(p.s, `/Figure <</MCID ${mcid++}>> BDC\n`);
        put(p.e, "\nEMC\n");
        current = null;
        continue;
      }
      if (p.t === "form") {
        if (p.artifact) continue;
        if (!p.text) {
          put(p.s, "/Artifact BMC\n");
          put(p.e, "\nEMC\n");
          continue;
        }
        const e = newElem("P");
        e.mcids.push(mcid);
        put(p.s, `/P <</MCID ${mcid++}>> BDC\n`);
        put(p.e, "\nEMC\n");
        current = null;
        continue;
      }
      // Text: runs of words in the same paragraph share one marked piece.
      if (p.artifact) continue;
      const runs = p.runs.filter((r) => r.e <= p.e);
      if (!runs.length) continue;
      // Marks kept inside the text object (layers) break a piece, so pieces nest inside them.
      const breaks = pieces.filter((q) => q.t === "mark" && q.keep && q.s > p.s && q.e < p.e).map((q) => q.s);
      let open = false;
      let prev: ShowOp | null = null;
      for (const r of runs) {
        const kind = kindOf(runSize(r), body);
        const last = current?.last;
        let same = !!current && current.tag === kind && !!last;
        if (same && last) {
          // Next to the previous words, or on the next line of the same paragraph.
          const dx = last.x1 - last.x0;
          const dy = last.y1 - last.y;
          const len = Math.hypot(dx, dy) || 1;
          const [ux, uy] = [dx / len, dy / len];
          const across = (r.x0 - last.x0) * -uy + (r.y - last.y) * ux;
          const size = Math.max(r.size, last.size, 1);
          same = Math.abs(across) <= size * 1.75 && Math.abs(runSize(r) - runSize(last)) < 0.5 * size;
        }
        const broken = prev !== null && breaks.some((b) => b > prev!.e && b < r.s);
        if (!same || broken || !open) {
          if (open && prev) put(prev.e, "\nEMC\n");
          if (!same) {
            current = newElem(kind) as Elem & { last?: ShowOp };
          }
          current!.mcids.push(mcid);
          put(r.s, `/${current!.tag} <</MCID ${mcid++}>> BDC\n`);
          open = true;
        }
        current!.last = r;
        prev = r;
      }
      if (open && prev) put(prev.e, "\nEMC\n");
    }

    // The content again, with the marks put in and old tags taken out.
    if (inserts.length || drops.length) page.node.set(PDFName.of("Contents"), ctx.register(ctx.flateStream(rewrite(bytes, inserts, drops))));

    // Links, fields and comments, each in its place among the page's elements.
    const annots = page.node.lookup(PDFName.of("Annots"));
    if (annots instanceof PDFArray) {
      for (const ref of annots.asArray()) {
        if (!(ref instanceof PDFRef)) continue;
        const a = ctx.lookup(ref);
        if (!(a instanceof PDFDict)) continue;
        const sub = a.lookup(PDFName.of("Subtype"));
        const f = a.lookup(PDFName.of("F"));
        if (f instanceof PDFNumber && f.asNumber() & 2) continue;
        let tag: Elem["tag"] = "Annot";
        if (sub === PDFName.of("Popup")) {
          // The window a comment opens in says what the comment says.
          const parent = a.lookup(PDFName.of("Parent"));
          const said = parent instanceof PDFDict ? textOf(parent.lookup(PDFName.of("Contents"))) : "";
          if (!textOf(a.lookup(PDFName.of("Contents"))).trim()) a.set(PDFName.of("Contents"), PDFHexString.fromText(said.trim() || "Nota"));
        } else
        if (sub === PDFName.of("Link")) {
          tag = "Link";
          report.links++;
          if (!textOf(a.lookup(PDFName.of("Contents"))).trim()) a.set(PDFName.of("Contents"), PDFHexString.fromText(linkText(a, pageOf)));
        } else if (sub === PDFName.of("Widget")) {
          tag = "Form";
          report.fields++;
          // The field's description: what a reader says when it reaches it.
          let field: PDFDict | null = a;
          let name = "";
          for (let k = 0; field && k < 10; k++) {
            const t = textOf(field.lookup(PDFName.of("T")));
            if (t) name = name ? `${t}.${name}` : t;
            if (textOf(field.lookup(PDFName.of("TU"))).trim()) {
              name = "";
              break;
            }
            const parent: unknown = field.lookup(PDFName.of("Parent"));
            field = parent instanceof PDFDict ? parent : null;
          }
          if (name) {
            const owner = a.has(PDFName.of("T")) ? a : ((a.lookup(PDFName.of("Parent")) as PDFDict | undefined) ?? a);
            owner.set(PDFName.of("TU"), PDFHexString.fromText(fieldLabel(name)));
          }
        } else if (sub !== PDFName.of("Popup")) {
          report.annots++;
          if (!textOf(a.lookup(PDFName.of("Contents"))).trim()) {
            const name = sub instanceof PDFName ? sub.decodeText() : "Anotación";
            a.set(PDFName.of("Contents"), PDFHexString.fromText(name === "Stamp" ? "Sello" : name === "Ink" ? "Dibujo" : "Anotación"));
          }
        }
        const e = newElem(tag);
        e.objr = ref;
      }
      // Moving with Tab follows the order of the structure.
      page.node.set(PDFName.of("Tabs"), PDFName.of("S"));
    }
    elems.push(...pageElems);
  });

  // Headings start at the first level and do not skip one: before the first big heading, the others are the first level.
  const firstH1 = elems.findIndex((e) => e.tag === "H1");
  elems.forEach((e, i) => {
    if (e.tag === "H2" && (firstH1 < 0 || i < firstH1)) e.tag = "H1";
  });

  // The structure: a Document with every element in reading order.
  const rootRef = ctx.nextRef();
  const docRef = ctx.nextRef();
  const kids: PDFRef[] = [];
  const nums: Array<number | PDFRef | PDFArray> = [];
  const byPage: PDFRef[][] = pages.map(() => []);
  let nextKey = pages.length;
  for (const e of elems) {
    const ref = ctx.nextRef();
    const page = pages[e.page];
    const dict = ctx.obj({ Type: "StructElem", S: e.tag, P: docRef, Pg: page.ref });
    if (e.objr) {
      dict.set(PDFName.of("K"), ctx.obj({ Type: "OBJR", Obj: e.objr, Pg: page.ref }));
      const annot = ctx.lookup(e.objr) as PDFDict;
      annot.set(PDFName.of("StructParent"), PDFNumber.of(nextKey));
      nums.push(nextKey++, ref);
    } else {
      dict.set(PDFName.of("K"), e.mcids.length === 1 ? PDFNumber.of(e.mcids[0]) : ctx.obj(e.mcids));
      for (const m of e.mcids) byPage[e.page][m] = ref;
    }
    if (e.tag === "Figure") {
      report.figures++;
      if (e.alt) dict.set(PDFName.of("Alt"), PDFHexString.fromText(e.alt));
      else report.figuresWithoutAlt++;
      if (e.bbox) dict.set(PDFName.of("A"), ctx.obj({ O: "Layout", BBox: e.bbox.map((n) => Math.round(n * 100) / 100) }));
    }
    if (e.tag === "P") report.paragraphs++;
    if (e.tag === "H1" || e.tag === "H2") report.headings++;
    ctx.assign(ref, dict);
    kids.push(ref);
  }
  pages.forEach((p, i) => {
    p.node.set(PDFName.of("StructParents"), PDFNumber.of(i));
    parentTree[i] = byPage[i];
  });
  const pageNums: Array<number | PDFArray> = [];
  parentTree.forEach((list, i) => pageNums.push(i, ctx.obj(Array.from(list, (r) => r ?? null)) as PDFArray));
  ctx.assign(docRef, ctx.obj({ Type: "StructElem", S: "Document", P: rootRef, K: kids }));
  const parentTreeRef = ctx.register(ctx.obj({ Nums: [...pageNums, ...nums] }));
  ctx.assign(rootRef, ctx.obj({ Type: "StructTreeRoot", K: docRef, ParentTree: parentTreeRef, ParentTreeNextKey: nextKey }));
  doc.catalog.set(PDFName.of("StructTreeRoot"), rootRef);
  doc.catalog.set(PDFName.of("MarkInfo"), ctx.obj({ Marked: true }));
  if (opts.lang) doc.setLanguage(opts.lang);
  else if (!doc.catalog.has(PDFName.of("Lang"))) doc.setLanguage("es");
  return report;
}

/** For tests and the checker: the text of a content stream's marked pieces, in order. */
export function markedTags(bytes: Uint8Array): string[] {
  const out: string[] = [];
  const lx = new Lexer(bytes);
  let ops: Tok[] = [];
  for (let tk = lx.next(); tk; tk = lx.next()) {
    if (tk.t !== "op") {
      ops.push(tk);
      continue;
    }
    if ((tk.v === "BDC" || tk.v === "BMC") && ops[0]?.t === "name") out.push(ops[0].v);
    if (tk.v === "ID") lx.skipInlineImage();
    ops = [];
  }
  return out;
}

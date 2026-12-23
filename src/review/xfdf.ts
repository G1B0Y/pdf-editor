/**
 * Comments in and out as XFDF, the XML that Acrobat and other PDF readers use to pass comments
 * from one copy of a file to another. Everything is written in PDF space (points from the bottom
 * left of the page, before its rotation), page numbers counting from 0.
 */
import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNumber, PDFRef, PDFString, type PDFDocument, type PDFObject } from "pdf-lib";
import type { Ann, Box, InkAnn, MarkerAnn, Reply, Review, ReviewState, Thread } from "../annotations/types";
import { NOTE_SIZE, STAMPS } from "../annotations/types";
import { calloutKnee, measureLabel, type Pt } from "../annotations/shapes";
import { invert, pageMatrix } from "../imageedit/content";
import { apply, type Matrix } from "../textedit/contentStream";
import type { PageRef, SourceDoc } from "../store";
import { joinThreads, parsePdfDate, pdfDate, REVIEW_PDF, type FileComment } from "./threads";
import { find, parseXml, xml, type XmlNode } from "./xml";

/* ---------- Shared ---------- */

/** PDF names of the annotation kinds, as XFDF writes them (lower case). */
const ELEMENTS: Record<string, string> = {
  text: "Text",
  freetext: "FreeText",
  line: "Line",
  square: "Square",
  circle: "Circle",
  polygon: "Polygon",
  polyline: "PolyLine",
  highlight: "Highlight",
  underline: "Underline",
  squiggly: "Squiggly",
  strikeout: "StrikeOut",
  stamp: "Stamp",
  caret: "Caret",
  ink: "Ink",
  fileattachment: "FileAttachment",
  sound: "Sound",
  redact: "Redact",
};
const TAG_OF = Object.fromEntries(Object.entries(ELEMENTS).map(([k, v]) => [v, k]));

/** Pliego's stamps and the standard stamps other readers know, both ways. */
const STAMP_ICONS: Record<string, string> = {
  Aprobado: "Approved",
  Rechazado: "NotApproved",
  Borrador: "Draft",
  Confidencial: "Confidential",
  Final: "Final",
  Copia: "AsIs",
};
const ICON_LABELS: Record<string, string> = {
  ...Object.fromEntries(Object.entries(STAMP_ICONS).map(([k, v]) => [v, k])),
  Experimental: "Experimental",
  Expired: "Vencido",
  NotForPublicRelease: "No publicar",
  ForPublicRelease: "Para publicar",
  ForComment: "Para comentar",
  TopSecret: "Secreto",
  Departmental: "Interno",
  Sold: "Vendido",
};

const n2 = (v: number) => String(Math.round(v * 1000) / 1000);
const pt = (p: number[]) => `${n2(p[0])},${n2(p[1])}`;

function toHex(c: number[]): string | null {
  const h = (v: number) =>
    Math.round(Math.max(0, Math.min(1, v)) * 255)
      .toString(16)
      .padStart(2, "0");
  if (c.length === 3) return `#${c.map(h).join("")}`;
  if (c.length === 1) return `#${h(c[0]).repeat(3)}`;
  if (c.length === 4) return `#${c.slice(0, 3).map((x) => h((1 - x) * (1 - c[3]))).join("")}`;
  return null;
}
const rgbOf = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
};

/** The bounds of points, as XFDF writes a rectangle: left, bottom, right, top. */
function bounds(points: number[][], pad = 0): [number, number, number, number] {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad];
}
const corners = (b: Box) => [
  [b.x, b.y],
  [b.x + b.w, b.y],
  [b.x, b.y + b.h],
  [b.x + b.w, b.y + b.h],
];

/** A name for a comment of the file that has none of its own, the same every time the file is opened. */
export function fileCommentName(c: FileComment, docName: string) {
  return c.name || `${docName.replace(/[^\w.-]+/g, "_")}#${c.ref}`;
}

/* ---------- Out ---------- */

type El = { tag: string; attrs: Record<string, string | number | undefined>; children: string[] };

function render(el: El) {
  const attrs = Object.entries(el.attrs)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => ` ${k}="${xml(String(v))}"`)
    .join("");
  if (!el.children.length) return `  <${el.tag}${attrs}/>`;
  return `  <${el.tag}${attrs}>${el.children.join("")}</${el.tag}>`;
}
const contents = (s: string | undefined) => (s ? `<contents>${xml(s)}</contents>` : "");

/** The answers and status of a comment, each an annotation of its own that points at it. */
function threadEls(t: Thread, parent: string, page: number, rect: string, fallbackAuthor: string): El[] {
  const out: El[] = [];
  for (const r of t.replies ?? [])
    out.push({
      tag: "text",
      attrs: { page, rect, name: r.id, inreplyto: parent, replyType: "reply", title: r.author, date: pdfDate(r.date), creationdate: pdfDate(r.date), flags: "print,nozoom,norotate", icon: "Comment" },
      children: [contents(r.text)],
    });
  if (t.review)
    out.push({
      tag: "text",
      attrs: { page, rect, name: `${parent}>review`, inreplyto: parent, state: REVIEW_PDF[t.review.state], statemodel: "Review", title: t.review.author, date: pdfDate(t.review.date), flags: "hidden,print,nozoom,norotate" },
      children: [],
    });
  if (t.checked !== undefined)
    out.push({
      tag: "text",
      attrs: { page, rect, name: `${parent}>marked`, inreplyto: parent, state: t.checked ? "Marked" : "Unmarked", statemodel: "Marked", title: fallbackAuthor, flags: "hidden,print,nozoom,norotate" },
      children: [],
    });
  return out;
}

const lineEnding = (o: PDFObject | undefined) => (o instanceof PDFName ? o.decodeText() : "");
const text = (o: PDFObject | undefined) => (o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : o instanceof PDFName ? o.decodeText() : "");
const nums = (o: PDFObject | undefined) => (o instanceof PDFArray ? o.asArray().map((v) => (v instanceof PDFNumber ? v.asNumber() : 0)) : []);

const FLAG_NAMES = ["invisible", "hidden", "print", "nozoom", "norotate", "noview", "readonly", "locked", "togglenoview"];
const flagsOf = (f: number) => FLAG_NAMES.filter((_, i) => f & (1 << i)).join(",");

/** A comment of the file, copied from its object: its look stays what the file says. */
function fileEl(dict: PDFDict, name: string, page: number): El | null {
  const subtype = text(dict.lookup(PDFName.of("Subtype")));
  const tag = TAG_OF[subtype];
  if (!tag) return null;
  const get = (k: string) => dict.lookup(PDFName.of(k));
  const rect = nums(get("Rect"));
  const c = nums(get("C"));
  const ic = nums(get("IC"));
  const bs = get("BS");
  const width = bs instanceof PDFDict ? nums(bs.lookup(PDFName.of("W")))[0] : undefined;
  const border = nums(get("Border"));
  const be = get("BE");
  const ca = get("CA");
  const f = get("F");
  const attrs: El["attrs"] = {
    page,
    rect: rect.length >= 4 ? bounds([rect.slice(0, 2), rect.slice(2, 4)]).map(n2).join(",") : undefined,
    name,
    title: text(get("T")),
    subject: text(get("Subj")),
    date: text(get("M")),
    creationdate: text(get("CreationDate")),
    color: c.length ? (toHex(c) ?? undefined) : undefined,
    "interior-color": ic.length ? (toHex(ic) ?? undefined) : undefined,
    opacity: ca instanceof PDFNumber ? n2(ca.asNumber()) : undefined,
    flags: f instanceof PDFNumber ? flagsOf(f.asNumber()) : undefined,
    width: width ?? (border.length >= 3 ? border[2] : undefined),
    icon: tag === "text" || tag === "stamp" ? text(get("Name")) : undefined,
    intent: text(get("IT")),
  };
  if (be instanceof PDFDict && text(be.lookup(PDFName.of("S"))) === "C") {
    attrs.style = "cloudy";
    attrs.intensity = nums(be.lookup(PDFName.of("I")))[0] ?? 1;
  }
  const rd = nums(get("RD"));
  if (rd.length === 4) attrs.fringe = rd.map(n2).join(",");
  const qp = nums(get("QuadPoints"));
  if (qp.length) attrs.coords = qp.map(n2).join(",");
  const l = nums(get("L"));
  if (l.length === 4) {
    attrs.start = pt(l.slice(0, 2));
    attrs.end = pt(l.slice(2));
  }
  const le = get("LE");
  if (le instanceof PDFArray) {
    attrs.head = lineEnding(le.lookup(0)) || undefined;
    attrs.tail = lineEnding(le.lookup(1)) || undefined;
  }
  const cl = nums(get("CL"));
  if (cl.length >= 4) attrs.callout = cl.map(n2).join(",");
  const children = [contents(text(get("Contents")))];
  const vertices = nums(get("Vertices"));
  if (vertices.length) children.push(`<vertices>${pairs(vertices)}</vertices>`);
  const ink = get("InkList");
  if (ink instanceof PDFArray)
    children.push(`<inklist>${ink.asArray().map((_, i) => `<gesture>${pairs(nums(ink.lookup(i)))}</gesture>`).join("")}</inklist>`);
  const da = text(get("DA"));
  if (da) children.push(`<defaultappearance>${xml(da)}</defaultappearance>`);
  const ds = text(get("DS"));
  if (ds) children.push(`<defaultstyle>${xml(ds)}</defaultstyle>`);
  return { tag, attrs, children };
}
function pairs(v: number[]) {
  const out: string[] = [];
  for (let i = 0; i + 1 < v.length; i += 2) out.push(`${n2(v[i])},${n2(v[i + 1])}`);
  return out.join(";");
}

/** One of Pliego's annotations as XFDF, with its points taken to PDF space. Null for what is not a comment. */
function ownEl(a: Ann, page: number, toPdf: (p: number[]) => number[]): El | null {
  const P = (points: number[][]) => points.map(toPdf);
  const box = (b: Box, pad = 0) => bounds(P(corners(b)), pad).map(n2).join(",");
  const said = a.comment;
  const base = { page, name: a.id, color: "color" in a ? a.color : undefined, flags: "print", title: said?.author, date: said ? pdfDate(said.date) : undefined };
  const words = contents(said?.text);
  switch (a.kind) {
    case "note":
      return {
        tag: "text",
        attrs: { ...base, rect: box({ x: a.x, y: a.y, w: NOTE_SIZE, h: NOTE_SIZE }), title: a.author, date: pdfDate(a.date), creationdate: pdfDate(a.date), icon: "Comment", flags: "print,nozoom,norotate" },
        children: [contents(a.text)],
      };
    case "highlight":
    case "underline":
    case "strike": {
      const rects = a.rects?.length ? a.rects : [a];
      // Each line a quadrilateral: top left, top right, bottom left, bottom right, as seen.
      const coords = rects.flatMap((r) => P([[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]]).flat());
      const tag = a.kind === "strike" ? "strikeout" : a.kind;
      return { tag, attrs: { ...base, rect: box(a), coords: coords.map(n2).join(","), opacity: a.kind === "highlight" ? "0.5" : undefined }, children: [contents(said?.text || a.text)] };
    }
    case "rect":
    case "ellipse":
      return {
        tag: a.kind === "rect" ? "square" : "circle",
        attrs: { ...base, rect: box(a), width: a.fill ? 0 : a.width, "interior-color": a.fill ? a.color : undefined },
        children: [words],
      };
    case "line":
    case "arrow": {
      const [s, e] = P([
        [a.x1, a.y1],
        [a.x2, a.y2],
      ]);
      return {
        tag: "line",
        attrs: { ...base, rect: bounds([s, e], a.width * 4 + 4).map(n2).join(","), start: pt(s), end: pt(e), width: a.width, head: "None", tail: a.kind === "arrow" ? "OpenArrow" : "None" },
        children: [words],
      };
    }
    case "ink": {
      const strokes = a.paths.map(P);
      return {
        tag: "ink",
        attrs: { ...base, rect: bounds(strokes.flat(), a.width).map(n2).join(","), width: a.width },
        children: [words, `<inklist>${strokes.map((s) => `<gesture>${s.map(pt).join(";")}</gesture>`).join("")}</inklist>`],
      };
    }
    case "polygon":
    case "polyline":
    case "cloud": {
      const v = P(a.points);
      return {
        tag: a.kind === "polyline" ? "polyline" : "polygon",
        attrs: {
          ...base,
          rect: bounds(v, a.width * 3 + (a.kind === "cloud" ? 12 : 2)).map(n2).join(","),
          width: a.width,
          "interior-color": a.fill && a.kind !== "polyline" ? a.color : undefined,
          style: a.kind === "cloud" ? "cloudy" : undefined,
          intensity: a.kind === "cloud" ? 1 : undefined,
        },
        children: [words, `<vertices>${v.map(pt).join(";")}</vertices>`],
      };
    }
    case "measure": {
      const v = P(a.points);
      const label = measureLabel(a.mode, a.points as Pt[], a.scale);
      const tag = a.mode === "distance" ? "line" : a.mode === "area" ? "polygon" : "polyline";
      const attrs: El["attrs"] = { ...base, rect: bounds(v, a.width * 4 + 4).map(n2).join(","), width: a.width, subject: "Medida" };
      if (tag === "line") {
        attrs.start = pt(v[0]);
        attrs.end = pt(v[v.length - 1]);
        attrs.head = attrs.tail = "Butt";
      }
      return { tag, attrs, children: [contents(said?.text ? `${label}: ${said.text}` : label), tag === "line" ? "" : `<vertices>${v.map(pt).join(";")}</vertices>`] };
    }
    case "callout": {
      const knee = calloutKnee(a, a.tip);
      const inner = bounds(P(corners(a)));
      const outer = bounds([...P(corners(a)), toPdf(a.tip)], 1);
      const [r, g, b] = rgbOf(a.color);
      return {
        tag: "freetext",
        attrs: {
          ...base,
          color: undefined,
          rect: outer.map(n2).join(","),
          fringe: [inner[0] - outer[0], inner[1] - outer[1], outer[2] - inner[2], outer[3] - inner[3]].map(n2).join(","),
          intent: "FreeTextCallout",
          callout: [toPdf(a.tip), toPdf(knee)].flat().map(n2).join(","),
          head: "OpenArrow",
          width: 1,
        },
        children: [contents(a.text), `<defaultappearance>/Helv ${n2(a.size)} Tf ${[r, g, b].map(n2).join(" ")} rg</defaultappearance>`, `<defaultstyle>font: Helvetica ${n2(a.size)}pt; color: ${a.color}</defaultstyle>`],
      };
    }
    case "text": {
      // Words written over the page's own text are an edit of the page, not a comment.
      if (a.replace) return null;
      const lines = a.text.split("\n");
      const w = a.w ?? Math.max(...lines.map((l) => l.length)) * a.size * 0.55 + 4;
      const h = lines.length * a.size * (a.leading ?? 1.2) + 4;
      const [r, g, b] = rgbOf(a.color);
      const weight = a.bold ? "; font-weight: bold" : "";
      const style = a.italic ? "; font-style: italic" : "";
      return {
        tag: "freetext",
        attrs: { ...base, color: undefined, rect: box({ x: a.x, y: a.y, w, h }), width: 0 },
        children: [contents(a.text), `<defaultappearance>/Helv ${n2(a.size)} Tf ${[r, g, b].map(n2).join(" ")} rg</defaultappearance>`, `<defaultstyle>font: Helvetica ${n2(a.size)}pt; color: ${a.color}${weight}${style}</defaultstyle>`],
      };
    }
    case "stamp":
      return {
        tag: "stamp",
        attrs: { ...base, rect: box(a), icon: STAMP_ICONS[a.label] ?? "Draft", subject: a.label },
        children: [said ? words : contents(a.date ? `${a.label} ${a.date}` : a.label)],
      };
    default:
      // Pictures, links and redaction marks are part of the page, not comments.
      return null;
  }
}

export type XfdfOut = { text: string; count: number };

/**
 * Every comment of the pages as they are now, in their order: Pliego's own and the file's, each with its
 * answers and status, so another reader can add them to its copy of the same PDF.
 */
export async function writeXfdf(opts: {
  file: string;
  pages: PageRef[];
  docs: Record<string, SourceDoc>;
  anns: Ann[];
  fileComments: FileComment[];
  added?: Record<string, Thread>;
  author: string;
}): Promise<XfdfOut> {
  const { pages, docs, anns, fileComments, added = {}, author } = opts;
  const libs = new Map<string, PDFDocument>();
  for (const id of new Set(pages.map((p) => p.docId))) if (docs[id]) libs.set(id, await docs[id].lib);
  const matrices = new Map<string, Matrix>();
  const toPdfOf = (p: PageRef) => {
    let m = matrices.get(`${p.docId}:${p.index}`);
    if (!m) {
      const lib = libs.get(p.docId)!;
      m = invert(pageMatrix(lib.getPage(p.index), docs[p.docId].sizes[p.index].rotate));
      matrices.set(`${p.docId}:${p.index}`, m);
    }
    const mm = m;
    return (q: number[]) => apply(mm, q[0], q[1]) as number[];
  };
  const els: string[] = [];
  let count = 0;
  const pageIndex = new Map(pages.map((p, i) => [p.id, i]));
  for (const a of anns) {
    const i = pageIndex.get(a.pageId);
    if (i === undefined) continue;
    const el = ownEl(a, i, toPdfOf(pages[i]));
    if (!el) continue;
    count++;
    els.push(render(el));
    els.push(...threadEls(a, a.id, i, String(el.attrs.rect), author).map(render));
  }
  // The file's own comments, at the first place their page is now.
  const firstAt = new Map<string, number>();
  pages.forEach((p, i) => {
    if (!firstAt.has(`${p.docId}:${p.index}`)) firstAt.set(`${p.docId}:${p.index}`, i);
  });
  for (const c of fileComments) {
    const i = firstAt.get(`${c.docId}:${c.index}`);
    const lib = libs.get(c.docId);
    if (i === undefined || !lib) continue;
    const m = /^(\d+)R(\d*)$/.exec(c.ref);
    if (!m) continue;
    const dict = lib.context.lookup(PDFRef.of(Number(m[1]), Number(m[2] || 0)));
    if (!(dict instanceof PDFDict)) continue;
    const name = fileCommentName(c, docs[c.docId].name);
    const el = fileEl(dict, name, i);
    if (!el) continue;
    count++;
    els.push(render(el));
    // Answers keep names of their own, the same each time.
    const t = joinThreads(c.thread, added[c.key]);
    const replies = (t.replies ?? []).map((r) => ({ ...r, id: r.id.startsWith(`${c.key}>`) ? `${name}>${r.id.slice(c.key.length + 1)}` : r.id }));
    els.push(...threadEls({ ...t, replies }, name, i, String(el.attrs.rect), author).map(render));
  }
  const body = els.length ? `<annots>\n${els.join("\n")}\n</annots>` : "<annots/>";
  return {
    count,
    text: `<?xml version="1.0" encoding="UTF-8"?>\n<xfdf xmlns="http://ns.adobe.com/xfdf/" xml:space="preserve">\n${body}\n<f href="${xml(opts.file)}"/>\n</xfdf>\n`,
  };
}

/* ---------- In ---------- */

export class XfdfError extends Error {}

/** One annotation as an XFDF file lists it. */
export type XfdfAnnot = { tag: string; attrs: Record<string, string>; node: XmlNode };

/** The annotations of an XFDF file, in its order. */
export function readXfdf(source: string): XfdfAnnot[] {
  const doc = parseXml(source);
  const root = find(doc, "xfdf");
  if (!root) throw new XfdfError("No es un archivo XFDF.");
  const annots = find(root, "annots");
  if (!annots) return [];
  return annots.children.map((node) => ({ tag: node.name.toLowerCase(), attrs: lowerKeys(node.attrs), node }));
}
const lowerKeys = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k.toLowerCase(), v]));

const numList = (s: string | undefined) => (s ?? "").split(/[\s,;]+/).filter(Boolean).map(Number).filter((n) => Number.isFinite(n));
const pointList = (s: string) =>
  s
    .split(";")
    .map((p) => numList(p))
    .filter((p) => p.length >= 2)
    .map((p) => [p[0], p[1]]);

function childText(node: XmlNode, name: string): string | null {
  const c = node.children.find((x) => x.name.toLowerCase() === name);
  if (!c) return null;
  return deep(c);
}
const deep = (n: XmlNode): string => n.text + n.children.map((c) => (c.name === "p" || c.name === "br" ? "\n" : "") + deep(c)).join("");

/** What a comment says: its plain contents, or the words of its rich text. */
function bodyOf(node: XmlNode) {
  const plain = childText(node, "contents");
  if (plain !== null) return plain.replace(/\r\n?/g, "\n");
  const rich = childText(node, "contents-richtext");
  return rich === null ? "" : rich.replace(/^\n+/, "").replace(/\r\n?/g, "\n");
}

const colorAttr = (s: string | undefined) => (s && /^#[0-9a-f]{6}$/i.test(s.trim()) ? s.trim().toLowerCase() : null);

/** Size and colour of the words of a text box, from its appearance strings. */
function textLook(node: XmlNode): { size: number; color: string | null; bold: boolean; italic: boolean } {
  const da = childText(node, "defaultappearance") ?? "";
  const ds = childText(node, "defaultstyle") ?? "";
  const size = Number(/([\d.]+)\s+Tf/.exec(da)?.[1] ?? /font:[^;]*?([\d.]+)pt/.exec(ds)?.[1] ?? /font-size:\s*([\d.]+)/.exec(ds)?.[1] ?? 12);
  let color = /color:\s*(#[0-9a-f]{6})/i.exec(ds)?.[1]?.toLowerCase() ?? null;
  const rg = /([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+rg/.exec(da);
  if (!color && rg) color = toHex([Number(rg[1]), Number(rg[2]), Number(rg[3])]);
  const g = /([\d.]+)\s+g(?:\s|$)/.exec(da);
  if (!color && g) color = toHex([Number(g[1])]);
  return { size: Number.isFinite(size) && size > 0 ? size : 12, color, bold: /font-weight:\s*bold/i.test(ds), italic: /font-style:\s*italic/i.test(ds) };
}

const REVIEW_OF: Record<string, ReviewState> = Object.fromEntries(Object.entries(REVIEW_PDF).map(([k, v]) => [v.toLowerCase(), k as ReviewState]));

export type XfdfImport = {
  /** New annotations, on the pages as they are now. */
  anns: Ann[];
  /** Pliego's annotations that gained answers or a status. */
  updated: Ann[];
  /** What is added to the file's own comments. */
  threads: Record<string, Thread>;
  /** Comments already here (imported before, or the file's own). */
  known: number;
  /** Kinds Pliego does not keep as comments (sounds, attached files…), or on pages that are not here. */
  skipped: number;
};

/** Where each page of the PDF stands now, and how to take its points to the page as seen. */
export type PageSpace = { page: PageRef; toPage: (x: number, y: number) => [number, number] };

export async function pageSpaces(pages: PageRef[], docs: Record<string, SourceDoc>): Promise<PageSpace[]> {
  const out: PageSpace[] = [];
  for (const p of pages) {
    const lib = await docs[p.docId].lib;
    const m = pageMatrix(lib.getPage(p.index), docs[p.docId].sizes[p.index].rotate);
    out.push({ page: p, toPage: (x, y) => apply(m, x, y) as [number, number] });
  }
  return out;
}

/**
 * Turns the comments of an XFDF file into Pliego's: each on its page (counted as the pages are now), with
 * its answers and status. What is already here is not added twice; answers to it are added to it.
 */
export function importXfdf(
  list: XfdfAnnot[],
  spaces: PageSpace[],
  here: { anns: Ann[]; fileComments: FileComment[]; added?: Record<string, Thread>; docName: (docId: string) => string },
  newId: (prefix: string) => string,
): XfdfImport {
  const own = new Map(here.anns.map((a) => [a.id, a]));
  const fileByName = new Map(here.fileComments.map((c) => [fileCommentName(c, here.docName(c.docId)), c]));
  const used = new Set(here.anns.map((a) => a.id));
  const result: XfdfImport = { anns: [], updated: [], threads: {}, known: 0, skipped: 0 };

  const byName = new Map(list.filter((a) => a.attrs.name).map((a) => [a.attrs.name, a]));
  // The first comment of each conversation, following answers to answers.
  const rootOf = (a: XfdfAnnot) => {
    let at = a;
    for (let i = 0; i < 20 && at.attrs.inreplyto; i++) {
      const up = byName.get(at.attrs.inreplyto);
      if (!up) return at.attrs.inreplyto;
      at = up;
    }
    return at.attrs.name ?? "";
  };

  // Conversations, by the name of the comment they belong to.
  type Talk = { replies: Reply[]; review?: Review & { at: string }; marked?: { checked: boolean; at: string } };
  const talks = new Map<string, Talk>();
  for (const a of list) {
    if (!a.attrs.inreplyto) continue;
    const root = rootOf(a);
    const t = talks.get(root) ?? { replies: [] };
    talks.set(root, t);
    const date = parsePdfDate(a.attrs.date ?? a.attrs.creationdate ?? "");
    const state = a.attrs.state;
    if (state) {
      const model = (a.attrs.statemodel ?? "").toLowerCase();
      if (model === "marked" || /^(un)?marked$/i.test(state)) {
        if (!t.marked || date >= t.marked.at) t.marked = { checked: state.toLowerCase() === "marked", at: date };
      } else {
        const s = REVIEW_OF[state.toLowerCase()];
        if (s && (!t.review || date >= t.review.at)) t.review = { state: s, author: a.attrs.title ?? "", date, at: date };
      }
      continue;
    }
    if ((a.attrs.replytype ?? "").toLowerCase() === "group") continue;
    t.replies.push({ id: a.attrs.name || newId("r"), author: a.attrs.title ?? "", date, text: bodyOf(a.node) });
  }
  /** Adds a conversation to one already here: answers not seen before, the newer status. */
  const merge = (have: Thread, talk: Talk | undefined, base: Thread = {}): Thread | null => {
    if (!talk) return null;
    const seen = new Set([...(base.replies ?? []), ...(have.replies ?? [])].map((r) => `${r.author}\u0000${r.text}\u0000${r.date.slice(0, 16)}`));
    const fresh = talk.replies.filter((r) => !seen.has(`${r.author}\u0000${r.text}\u0000${r.date.slice(0, 16)}`));
    const current = have.review ?? base.review;
    const review = talk.review && (!current || talk.review.date > current.date) ? { state: talk.review.state, author: talk.review.author, date: talk.review.date } : undefined;
    const checked = talk.marked && talk.marked.checked !== (have.checked ?? base.checked ?? false) ? talk.marked.checked : undefined;
    if (!fresh.length && !review && checked === undefined) return null;
    const out: Thread = { ...have };
    if (fresh.length) out.replies = [...(have.replies ?? []), ...fresh];
    if (review) out.review = review;
    if (checked !== undefined) out.checked = checked;
    return out;
  };
  const threadOfTalk = (talk: Talk | undefined): Thread => {
    if (!talk) return {};
    const t: Thread = {};
    if (talk.replies.length) t.replies = talk.replies.sort((a, b) => a.date.localeCompare(b.date));
    if (talk.review) t.review = { state: talk.review.state, author: talk.review.author, date: talk.review.date };
    if (talk.marked) t.checked = talk.marked.checked;
    return t;
  };

  for (const a of list) {
    if (a.attrs.inreplyto) continue;
    const name = a.attrs.name ?? "";
    const talk = name ? talks.get(name) : undefined;
    // Already here: only its conversation can be new.
    const mine = name ? own.get(name) : undefined;
    if (mine) {
      result.known++;
      const t = merge(mine, talk);
      if (t) result.updated.push({ ...mine, ...t } as Ann);
      continue;
    }
    const theirs = name ? fileByName.get(name) : undefined;
    if (theirs) {
      result.known++;
      const t = merge(here.added?.[theirs.key] ?? {}, talk, theirs.thread);
      if (t) result.threads[theirs.key] = t;
      continue;
    }
    const space = spaces[Number(a.attrs.page ?? 0)];
    if (!space || !Number.isInteger(Number(a.attrs.page ?? 0))) {
      result.skipped++;
      continue;
    }
    const id = name && !used.has(name) ? name : newId("x");
    used.add(id);
    const ann = toAnn(a, id, space, threadOfTalk(talk));
    if (ann) result.anns.push(ann);
    else result.skipped++;
  }
  return result;
}

/** One XFDF comment as one of Pliego's annotations, in page space. Null for kinds Pliego does not keep. */
function toAnn(a: XfdfAnnot, id: string, { page, toPage }: PageSpace, thread: Thread): Ann | null {
  const at = a.attrs;
  const P = (points: number[][]) => points.map(([x, y]) => toPage(x, y));
  const boxOf = (points: number[][]): Box => {
    const [x0, y0, x1, y1] = bounds(P(points));
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  };
  const r = numList(at.rect);
  if (r.length < 4) return null;
  const rect = boxOf([
    [r[0], r[1]],
    [r[2], r[3]],
  ]);
  // A text box's own box is the rectangle less its margins.
  const fr = numList(at.fringe);
  const inner =
    fr.length === 4
      ? boxOf([
          [Math.min(r[0], r[2]) + fr[0], Math.min(r[1], r[3]) + fr[1]],
          [Math.max(r[0], r[2]) - fr[2], Math.max(r[1], r[3]) - fr[3]],
        ])
      : rect;
  const color = colorAttr(at.color);
  const fill = colorAttr(at["interior-color"]);
  const width = Number.isFinite(Number(at.width)) && at.width !== undefined ? Math.max(0, Number(at.width)) : 1;
  const author = at.title ?? "";
  const date = parsePdfDate(at.date ?? at.creationdate ?? "") || new Date().toISOString();
  const body = bodyOf(a.node);
  // What was written about a shape, a line or marked text.
  const said = body.trim() ? { comment: { text: body, author, date } } : {};
  const common = { id, pageId: page.id, ...thread };
  switch (a.tag) {
    case "text":
      return { ...common, kind: "note", x: rect.x, y: rect.y, text: body, color: color ?? "#f5c400", author, date };
    case "highlight":
    case "underline":
    case "squiggly":
    case "strikeout": {
      const q = numList(at.coords);
      const quads: number[][][] = [];
      for (let i = 0; i + 7 < q.length; i += 8)
        quads.push([
          [q[i], q[i + 1]],
          [q[i + 2], q[i + 3]],
          [q[i + 4], q[i + 5]],
          [q[i + 6], q[i + 7]],
        ]);
      const rects = quads.length ? quads.map(boxOf) : [rect];
      const [ox0, oy0, ox1, oy1] = bounds(rects.flatMap(corners));
      const outer = { x: ox0, y: oy0, w: ox1 - ox0, h: oy1 - oy0 };
      let dir: [number, number] | undefined;
      if (quads.length) {
        const [p0, p1] = P(quads[0].slice(0, 2));
        const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
        if (len > 0.01) dir = [(p1[0] - p0[0]) / len, (p1[1] - p0[1]) / len];
      }
      const kind: MarkerAnn["kind"] = a.tag === "highlight" ? "highlight" : a.tag === "strikeout" ? "strike" : "underline";
      const m: MarkerAnn = { ...common, ...said, kind, ...outer, color: color ?? (kind === "highlight" ? "#ffe14d" : "#c62828"), rects };
      if (dir && (Math.abs(dir[0] - 1) > 1e-3 || Math.abs(dir[1]) > 1e-3)) m.dir = dir;
      return m;
    }
    case "square":
    case "circle": {
      const b = fr.length === 4 ? inner : rect;
      return { ...common, ...said, kind: a.tag === "square" ? "rect" : "ellipse", ...b, color: fill ?? color ?? "#c62828", width: width || 1, fill: !!fill && (!color || color === fill || width === 0) };
    }
    case "line": {
      const s = numList(at.start);
      const e = numList(at.end);
      if (s.length < 2 || e.length < 2) return null;
      const arrowish = (v: string | undefined) => !!v && /arrow/i.test(v);
      let [p1, p2] = P([s, e]);
      // Pliego's arrows point at their end.
      if (arrowish(at.head) && !arrowish(at.tail)) [p1, p2] = [p2, p1];
      return { ...common, ...said, kind: arrowish(at.head) || arrowish(at.tail) ? "arrow" : "line", x1: p1[0], y1: p1[1], x2: p2[0], y2: p2[1], color: color ?? "#c62828", width: width || 1 };
    }
    case "ink": {
      const list = a.node.children.find((c) => c.name.toLowerCase() === "inklist");
      const paths = (list?.children ?? []).map((g) => P(pointList(g.text))).filter((p) => p.length > 0);
      if (!paths.length) return null;
      const ink: InkAnn = { ...common, ...said, kind: "ink", paths, color: color ?? "#1f1f1f", width: width || 1 };
      return ink;
    }
    case "polygon":
    case "polyline": {
      const points = P(pointList(childText(a.node, "vertices") ?? ""));
      if (points.length < 2) return null;
      const cloud = a.tag === "polygon" && (/cloud/i.test(at.style ?? "") || Number(at.intensity) > 0);
      return { ...common, ...said, kind: a.tag === "polyline" ? "polyline" : cloud ? "cloud" : "polygon", points, color: color ?? fill ?? "#c62828", width: width || 1, fill: a.tag === "polygon" && !!fill };
    }
    case "freetext": {
      const look = textLook(a.node);
      const cl = numList(at.callout);
      if (cl.length >= 4) {
        const [tip] = P([[cl[0], cl[1]]]);
        return { ...common, kind: "callout", ...inner, tip: [tip[0], tip[1]], text: body, size: look.size, color: look.color ?? color ?? "#1f1f1f" };
      }
      return { ...common, kind: "text", x: inner.x, y: inner.y, w: inner.w, text: body, font: "sans", size: look.size, bold: look.bold, italic: look.italic, color: look.color ?? "#1f1f1f" };
    }
    case "stamp": {
      const label = at.subject && at.subject.toLowerCase() !== "stamp" ? at.subject : (ICON_LABELS[at.icon ?? ""] ?? at.icon ?? "Sello");
      const known = STAMPS.find((s) => s.label === label);
      // The stamp's own words are not a comment on it.
      const comment = body.trim() && !body.startsWith(label) ? said : {};
      return { ...common, ...comment, kind: "stamp", ...rect, label, color: color ?? known?.color ?? "#c62828" };
    }
    default:
      return null;
  }
}

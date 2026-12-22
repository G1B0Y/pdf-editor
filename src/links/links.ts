import {
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFString,
  type PDFDocument,
  type PDFObject,
  type PDFPage,
} from "pdf-lib";
import type { Box } from "../annotations/types";
import { apply } from "../textedit/contentStream";
import { pageMatrix } from "../imageedit/content";

/**
 * The links of a PDF page (Link annotations): where they are and where they lead, a web address
 * or a page of the same file. Also what keeps them right when the file is written again.
 */

export type FileLink = {
  /** Its rectangle as the file has it, in the page's own coordinates: what tells it apart. */
  rect: [number, number, number, number];
  /** The same place in page space (top-left origin, the page's own rotation applied). */
  box: Box;
  /** A web address or e-mail ("mailto:…"). */
  url?: string;
  /** A page of the same file, by its index. */
  page?: number;
};

const text = (o: PDFObject | undefined) => (o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : o instanceof PDFName ? o.decodeText() : null);

/** A name in the file's name tree of destinations (or its older /Dests dictionary). */
function namedDest(doc: PDFDocument, name: string): PDFObject | undefined {
  const cat = doc.catalog;
  const old = cat.lookup(PDFName.of("Dests"));
  if (old instanceof PDFDict) {
    const d = old.lookup(PDFName.of(name));
    if (d) return d;
  }
  const names = cat.lookup(PDFName.of("Names"));
  const tree = names instanceof PDFDict ? names.lookup(PDFName.of("Dests")) : undefined;
  const seen = new Set<PDFDict>();
  const walk = (node: unknown): PDFObject | undefined => {
    if (!(node instanceof PDFDict) || seen.has(node)) return undefined;
    seen.add(node);
    const list = node.lookup(PDFName.of("Names"));
    if (list instanceof PDFArray) {
      for (let i = 0; i + 1 < list.size(); i += 2) if (text(list.lookup(i)) === name) return list.lookup(i + 1);
    }
    const kids = node.lookup(PDFName.of("Kids"));
    if (kids instanceof PDFArray) {
      for (let i = 0; i < kids.size(); i++) {
        const found = walk(kids.lookup(i));
        if (found) return found;
      }
    }
    return undefined;
  };
  return walk(tree);
}

/** The page a destination leads to, as an index of the file's pages; null when it leads nowhere known. */
export function destPage(doc: PDFDocument, dest: PDFObject | undefined, depth = 0): number | null {
  if (!dest || depth > 4) return null;
  const name = text(dest);
  if (name !== null) return destPage(doc, namedDest(doc, name), depth + 1);
  if (dest instanceof PDFDict) return destPage(doc, dest.lookup(PDFName.of("D")), depth + 1);
  if (!(dest instanceof PDFArray) || !dest.size()) return null;
  const first = dest.get(0);
  if (first instanceof PDFNumber) {
    const n = first.asNumber();
    return n >= 0 && n < doc.getPageCount() ? n : null;
  }
  if (first instanceof PDFRef) {
    const i = doc.getPages().findIndex((p) => p.ref === first || p.ref.toString() === first.toString());
    return i >= 0 ? i : null;
  }
  return null;
}

function annots(page: PDFPage): PDFArray | null {
  const a = page.node.lookup(PDFName.of("Annots"));
  return a instanceof PDFArray ? a : null;
}

function rectOf(d: PDFDict): [number, number, number, number] | null {
  const r = d.lookup(PDFName.of("Rect"));
  if (!(r instanceof PDFArray) || r.size() < 4) return null;
  const v = [0, 1, 2, 3].map((i) => {
    const n = r.lookup(i);
    return n instanceof PDFNumber ? n.asNumber() : NaN;
  });
  if (v.some(Number.isNaN)) return null;
  return [Math.min(v[0], v[2]), Math.min(v[1], v[3]), Math.max(v[0], v[2]), Math.max(v[1], v[3])];
}

/** Where a link leads, read from its action or destination. */
function targetOf(doc: PDFDocument, d: PDFDict): { url?: string; page?: number } {
  const a = d.lookup(PDFName.of("A"));
  if (a instanceof PDFDict) {
    const s = a.lookup(PDFName.of("S"));
    if (s === PDFName.of("URI")) {
      const uri = text(a.lookup(PDFName.of("URI")));
      return uri ? { url: uri } : {};
    }
    if (s === PDFName.of("GoTo")) {
      const p = destPage(doc, a.lookup(PDFName.of("D")));
      return p === null ? {} : { page: p };
    }
    return {};
  }
  const p = destPage(doc, d.lookup(PDFName.of("Dest")));
  return p === null ? {} : { page: p };
}

const sameRect = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]) < 0.01);

/** The links of a page of the file. */
export function readLinks(doc: PDFDocument, index: number, rotate: number): FileLink[] {
  const page = doc.getPage(index);
  const list = annots(page);
  if (!list) return [];
  const m = pageMatrix(page, rotate);
  const out: FileLink[] = [];
  for (let i = 0; i < list.size(); i++) {
    const d = list.lookup(i);
    if (!(d instanceof PDFDict) || d.lookup(PDFName.of("Subtype")) !== PDFName.of("Link")) continue;
    const rect = rectOf(d);
    if (!rect) continue;
    const pts = [apply(m, rect[0], rect[1]), apply(m, rect[2], rect[3])];
    const x = Math.min(pts[0][0], pts[1][0]);
    const y = Math.min(pts[0][1], pts[1][1]);
    const box = { x, y, w: Math.abs(pts[1][0] - pts[0][0]), h: Math.abs(pts[1][1] - pts[0][1]) };
    if (box.w < 0.5 || box.h < 0.5) continue;
    out.push({ rect, box, ...targetOf(doc, d) });
  }
  return out;
}

/** Page space to the page's own coordinates, as a PDF rectangle. */
export function pdfRect(page: PDFPage, rotate: number, b: Box): [number, number, number, number] {
  const m = pageMatrix(page, rotate);
  const [a, bb, c, d, e, f] = m;
  const det = a * d - bb * c;
  const inv = (x: number, y: number) => [(d * (x - e) - c * (y - f)) / det, (-bb * (x - e) + a * (y - f)) / det];
  const p = inv(b.x, b.y);
  const q = inv(b.x + b.w, b.y + b.h);
  return [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])];
}

/**
 * Puts each link of a written page right: one to a page leads to where that page is now (or goes,
 * if the page was left out), names become plain destinations, links taken out or changed go.
 * `pageFor` gives the written page for a page of the source file.
 */
export function settleLinks(
  page: PDFPage,
  links: FileLink[],
  drop: Array<FileLink["rect"]>,
  pageFor: (sourceIndex: number) => PDFRef | null,
): void {
  const list = annots(page);
  if (!list) return;
  const ctx = page.node.context;
  for (let i = list.size() - 1; i >= 0; i--) {
    const d = list.lookup(i);
    if (!(d instanceof PDFDict) || d.lookup(PDFName.of("Subtype")) !== PDFName.of("Link")) continue;
    const rect = rectOf(d);
    if (!rect) continue;
    if (drop.some((r) => sameRect(r, rect))) {
      list.remove(i);
      continue;
    }
    const known = links.find((l) => sameRect(l.rect, rect));
    const internal = d.lookup(PDFName.of("Dest")) || (d.lookup(PDFName.of("A")) as PDFDict | undefined)?.lookup?.(PDFName.of("S")) === PDFName.of("GoTo");
    if (!internal) continue;
    const target = known?.page !== undefined ? pageFor(known.page) : null;
    if (!target) {
      // Its page is not in this file: a link to nowhere would only mislead.
      list.remove(i);
      continue;
    }
    d.delete(PDFName.of("A"));
    d.set(PDFName.of("Dest"), ctx.obj([target, PDFName.of("Fit")]));
  }
}

/** Adds a link to a written page. */
export function addLink(page: PDFPage, rect: [number, number, number, number], target: { url: string } | { page: PDFRef }) {
  const ctx = page.node.context;
  const dict = ctx.obj({
    Type: "Annot",
    Subtype: "Link",
    Rect: rect,
    Border: [0, 0, 0],
    F: 4,
  }) as PDFDict;
  if ("url" in target) dict.set(PDFName.of("A"), ctx.obj({ S: "URI", URI: PDFString.of(target.url) }));
  else dict.set(PDFName.of("Dest"), ctx.obj([target.page, PDFName.of("Fit")]));
  const ref = ctx.register(dict);
  let list = annots(page);
  if (!list) {
    list = ctx.obj([]) as PDFArray;
    page.node.set(PDFName.of("Annots"), list);
  }
  list.push(ref);
}

/** A web address as people write it, made one a browser opens. */
export function normalizeUrl(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^mailto:/i.test(s)) return /^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/i.test(s) ? s : null;
  if (/^[^\s@/:]+@[^\s@]+\.[a-z]{2,}$/i.test(s)) return `mailto:${s}`;
  if (/^(https?|ftp):\/\/[^\s]+\.[^\s]+/i.test(s) || /^(https?):\/\/localhost/i.test(s)) return s;
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[^:]+:\d/.test(s)) return null;
  if (/^[^\s/]+\.[a-z]{2,}(\/[^\s]*)?$/i.test(s)) return `https://${s}`;
  return null;
}

/** Only addresses a browser can open safely leave Pliego as a link to follow. */
export const safeUrl = (url: string) => /^(https?|mailto|ftp):/i.test(url);

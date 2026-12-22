import type { PDFDocumentProxy } from "pdfjs-dist";
import { pageGlyphs, type Glyph } from "../annotations/highlightText";
import type { Box } from "../annotations/types";
import { openPdf, type PageSize } from "../lib/pdf";
import { compareWords, pageWords, sideBoxes, type Change, type Word } from "./diff";

export type CompareDoc = { name: string; proxy: PDFDocumentProxy; sizes: PageSize[]; glyphs: Glyph[][]; words: number };

/** Where a change is marked on one page of one document. */
export type Mark = { change: number; rects: Box[] };

export type Comparison = {
  a: CompareDoc;
  b: CompareDoc;
  changes: Change[];
  /** Marks by page: what the first document had (red) and what the second has (green). */
  marksA: Mark[][];
  marksB: Mark[][];
};

let serial = 0;

async function readDoc(bytes: Uint8Array, name: string): Promise<{ doc: CompareDoc; words: Word[] }> {
  const { proxy, sizes } = await openPdf(bytes);
  // A key of its own: the glyph cache must not mix it up with a document open in Pliego.
  const id = `compare-${++serial}`;
  const glyphs = await Promise.all(sizes.map((_, i) => pageGlyphs(id, proxy, i)));
  const words = glyphs.flatMap((g, i) => pageWords(g, i));
  return { doc: { name, proxy, sizes, glyphs, words: words.length }, words };
}

/** Opens both documents, reads their words and finds what changed from the first to the second. */
export async function compareDocs(a: { bytes: Uint8Array; name: string }, b: { bytes: Uint8Array; name: string }): Promise<Comparison> {
  const [A, B] = await Promise.all([readDoc(a.bytes, a.name), readDoc(b.bytes, b.name)]);
  const changes = compareWords(A.words, B.words);
  const marksA: Mark[][] = A.doc.sizes.map(() => []);
  const marksB: Mark[][] = B.doc.sizes.map(() => []);
  for (const c of changes) {
    for (const m of sideBoxes(c.a, (p) => A.doc.glyphs[p])) marksA[m.page].push({ change: c.id, rects: m.rects });
    for (const m of sideBoxes(c.b, (p) => B.doc.glyphs[p])) marksB[m.page].push({ change: c.id, rects: m.rects });
  }
  return { a: A.doc, b: B.doc, changes, marksA, marksB };
}

export function closeComparison(c: Comparison) {
  void c.a.proxy.loadingTask.destroy();
  void c.b.proxy.loadingTask.destroy();
}

/** Counts of each kind, for the summary. */
export function tally(changes: Change[]) {
  return {
    added: changes.filter((c) => c.kind === "added").length,
    removed: changes.filter((c) => c.kind === "removed").length,
    changed: changes.filter((c) => c.kind === "changed").length,
  };
}

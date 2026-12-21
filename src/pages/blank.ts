import { PDFDocument } from "pdf-lib";
import { openPdf } from "../lib/pdf";
import { loadWritable } from "../lib/decrypt";
import type { SourceDoc } from "../store";
import { isSpace, pageGlyphs, rangeText, sameLine, type Glyph } from "../annotations/highlightText";

/** A one-page PDF with nothing on it, of the size asked for, opened like any other file. */
export async function blankDoc(id: string, width: number, height: number): Promise<SourceDoc> {
  const pdf = await PDFDocument.create();
  pdf.addPage([Math.round(width * 100) / 100, Math.round(height * 100) / 100]);
  pdf.setProducer("Pliego");
  const bytes = await pdf.save();
  const { proxy, sizes } = await openPdf(bytes);
  return { id, name: "Página en blanco.pdf", bytes, proxy, sizes, lib: loadWritable(bytes), blank: true };
}

/** A name for a bookmark of a page: its biggest line of text (usually its title), if it has text. */
export async function pageTitle(doc: SourceDoc, index: number): Promise<string | null> {
  return titleOf(await pageGlyphs(doc.id, doc.proxy, index).catch(() => []));
}

/**
 * The line in the biggest type, the topmost of equals. Lines with hardly any letters
 * (a large page number, a bullet, a date in figures) are not titles.
 */
export function titleOf(glyphs: Glyph[]): string | null {
  let best: { text: string; size: number; top: number } | null = null;
  let from = 0;
  for (let i = 0; i <= glyphs.length; i++) {
    if (i < glyphs.length && (i === from || sameLine(glyphs[i - 1], glyphs[i]))) continue;
    // glyphs[from..i-1] is one line.
    const line = glyphs.slice(from, i).filter((g) => !isSpace(g));
    if (line.length) {
      const text = rangeText(glyphs, from, i - 1).replace(/\s+/g, " ").trim();
      const size = Math.max(...line.map((g) => g.size));
      const top = Math.min(...line.map((g) => g.top));
      const letters = (text.match(/\p{L}/gu) ?? []).length;
      if (letters >= 2 && (!best || size > best.size + 0.5 || (Math.abs(size - best.size) <= 0.5 && top < best.top - 1))) best = { text, size, top };
    }
    from = i;
  }
  if (!best) return null;
  return best.text.length > 80 ? `${best.text.slice(0, 79)}…` : best.text;
}

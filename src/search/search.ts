import { isSpace, rangeRects, rangeText, sameLine, touching, type Glyph } from "../annotations/highlightText";
import type { Box } from "../annotations/types";

/**
 * A page's text, ready to search: written the way it reads (a space between words and between lines),
 * folded so that "accion" finds "Acción", and each letter pointing back to its character on the page.
 */
export type PageText = { text: string; map: number[] };

/** Lower case, without accents or other marks, ligatures spelled out: "Ñandú" becomes "nandu", "ﬁ" "fi". */
export function fold(s: string) {
  return s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
}

export function indexPage(glyphs: Glyph[]): PageText {
  let text = "";
  const map: number[] = [];
  const space = () => {
    if (text && !text.endsWith(" ")) {
      text += " ";
      map.push(-1);
    }
  };
  glyphs.forEach((g, i) => {
    if (isSpace(g)) return space();
    const prev = glyphs[i - 1];
    if (prev && !isSpace(prev) && (!sameLine(prev, g) || !touching(prev, g))) space();
    // One character may fold into more than one ("ﬁ" into "fi"): each points to the same character.
    for (const ch of fold(g.ch)) {
      text += ch;
      map.push(i);
    }
  });
  return { text, map };
}

/** Every place the words appear, as ranges of the page's characters. Spaces in the query match any gap. */
export function findInPage(page: PageText, query: string): Array<[number, number]> {
  const q = fold(query).replace(/\s+/g, " ").trim();
  if (!q) return [];
  const found: Array<[number, number]> = [];
  let at = page.text.indexOf(q);
  while (at >= 0) {
    let from = at;
    let to = at + q.length - 1;
    while (from <= to && page.map[from] < 0) from++;
    while (to >= from && page.map[to] < 0) to--;
    if (from <= to) found.push([page.map[from], page.map[to]]);
    at = page.text.indexOf(q, at + q.length);
  }
  return found;
}

export type Hit = { pageId: string; rects: Box[]; text: string; dir: [number, number] };

/** The places found on one page, as boxes to show and mark. */
export function pageHits(pageId: string, glyphs: Glyph[], page: PageText, query: string): Hit[] {
  return rangeHits(pageId, glyphs, findInPage(page, query));
}

/** Ranges of a page's characters as hits. */
export function rangeHits(pageId: string, glyphs: Glyph[], ranges: Array<[number, number]>): Hit[] {
  return ranges.map(([i, j]) => {
    const g = glyphs[i];
    return { pageId, rects: rangeRects(glyphs, i, j), text: rangeText(glyphs, i, j), dir: [g.ux, g.uy] as [number, number] };
  });
}

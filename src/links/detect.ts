import { rangeRects, rangeText, type Glyph } from "../annotations/highlightText";
import type { Box } from "../annotations/types";
import type { PageText } from "../search/search";
import { normalizeUrl } from "./links";

/** Web addresses and e-mails written in a page's text, with where they are and where they lead. */
export type FoundLink = { rects: Box[]; text: string; url: string };

// On the folded text (lower case, no accents): an address starts after a space or a bracket.
const PATTERN = /(?<![\w@.-])(?:https?:\/\/[^\s<>"«»]+|www\.[^\s<>"«»]+|[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})/g;

/** What a sentence adds after an address is not part of it: a full stop, a comma, a closing bracket… */
function trimEnd(s: string) {
  let t = s.replace(/[.,;:!?'"»)\]]+$/, "");
  // A closing bracket stays when the address opened one (as in Wikipedia's addresses).
  if (s.slice(t.length).startsWith(")") && t.includes("(")) t += ")";
  return t;
}

export function findLinks(page: PageText, glyphs: Glyph[]): FoundLink[] {
  const out: FoundLink[] = [];
  for (const m of page.text.matchAll(PATTERN)) {
    const raw = trimEnd(m[0]);
    if (raw.length < 5) continue;
    let from = m.index;
    let to = m.index + raw.length - 1;
    while (from <= to && page.map[from] < 0) from++;
    while (to >= from && page.map[to] < 0) to--;
    if (from > to) continue;
    const i = page.map[from];
    const j = page.map[to];
    // The address as written on the page (the folded text has lost its capitals).
    const text = rangeText(glyphs, i, j).replace(/\s+/g, "");
    const url = normalizeUrl(text);
    if (!url) continue;
    out.push({ rects: rangeRects(glyphs, i, j), text, url });
  }
  return out;
}

import { isSpace, sameLine, touching, type Glyph } from "../annotations/highlightText";

/** A stretch of a page read in one go: its words, and the page's characters it covers. */
export type Phrase = { text: string; from: number; to: number };

/** Long enough to sound natural, short enough that the browser does not cut it off part way. */
const MAX = 220;

/**
 * A page's text in the order it reads, split into sentences to speak one at a time.
 * Words broken across lines with a hyphen are joined again ("contra-" "to" reads "contrato").
 * A sentence too long to speak at once is split where it pauses (a comma, a semicolon) or, failing that, between words.
 */
export function phrases(glyphs: Glyph[]): Phrase[] {
  // The words of the page, each with the characters it came from.
  type Word = { text: string; from: number; to: number; lineEnd: boolean };
  const words: Word[] = [];
  let cur: Word | null = null;
  glyphs.forEach((g, i) => {
    const prev = glyphs[i - 1];
    const newLine = !!prev && !sameLine(prev, g);
    if (cur && (isSpace(g) || newLine || (prev && !isSpace(prev) && !touching(prev, g)))) {
      cur.lineEnd = newLine;
      words.push(cur);
      cur = null;
    }
    if (isSpace(g)) return;
    if (cur) {
      cur.text += g.ch;
      cur.to = i;
    } else cur = { text: g.ch, from: i, to: i, lineEnd: false };
  });
  if (cur) words.push(cur);

  // Hyphenated at the end of a line and going on in lower case: one word.
  const joined: Word[] = [];
  for (const w of words) {
    const last = joined[joined.length - 1];
    if (last && last.lineEnd && /\p{L}[-\u00ad]$/u.test(last.text) && /^\p{Ll}/u.test(w.text)) {
      last.text = last.text.slice(0, -1) + w.text;
      last.to = w.to;
      last.lineEnd = w.lineEnd;
    } else joined.push({ ...w });
  }

  const out: Phrase[] = [];
  let run: Word[] = [];
  const flush = () => {
    if (run.length) out.push({ text: run.map((w) => w.text).join(" "), from: run[0].from, to: run[run.length - 1].to });
    run = [];
  };
  const length = () => run.reduce((n, w) => n + w.text.length + 1, 0);
  // A heading, or a new block after a gap, starts its own phrase even without a full stop before it.
  const newBlock = (a: Glyph, b: Glyph) =>
    Math.abs(a.size - b.size) > Math.max(a.size, b.size) * 0.15 || b.top - a.bottom > Math.max(a.size, b.size) * 0.9;
  for (const w of joined) {
    const last = run[run.length - 1];
    if (last?.lineEnd && newBlock(glyphs[last.to], glyphs[w.from])) flush();
    run.push(w);
    // A sentence ends at its full stop (not after a lone initial or a number like "3."), a question or an exclamation.
    if (/[.!?…]["»”’)\]]*$/u.test(w.text) && !/^(\p{Lu}|\d+|Sr|Sra|Dr|Dra|Lic|Ing|etc|pág|art|núm|No)\.$/u.test(w.text)) flush();
    else if (length() > MAX) {
      // Too long: back to its last pause, if there is one not too near the start.
      let cut = -1;
      for (let k = run.length - 2; k > 0; k--)
        if (/[,;:)]$/.test(run[k].text)) {
          cut = k;
          break;
        }
      const rest = cut > 2 ? run.splice(cut + 1) : run.splice(run.length - 1);
      flush();
      run = rest;
    }
  }
  flush();
  return out.filter((p) => /[\p{L}\p{N}]/u.test(p.text));
}

/** The voices to offer: those for the reader's language first, then the rest, each group by name. */
export function sortVoices<V extends { lang: string; name: string; default?: boolean }>(voices: V[], lang: string): V[] {
  const primary = lang.toLowerCase().split("-")[0];
  const rank = (v: V) => {
    const l = v.lang.toLowerCase().replace("_", "-");
    if (l === lang.toLowerCase()) return 0;
    if (l.split("-")[0] === primary) return 1;
    return 2;
  };
  return [...voices].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

export const RATES = [0.75, 1, 1.25, 1.5, 2] as const;

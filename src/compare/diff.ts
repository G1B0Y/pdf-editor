import { isSpace, rangeRects, sameLine, touching, type Glyph } from "../annotations/highlightText";
import type { Box } from "../annotations/types";

/**
 * Comparing two PDFs by their words: the text of each whole document, word after word, so a
 * paragraph that moved to the next page is still the same paragraph. What changed is told in
 * runs: words taken out of the first document, words put into the second, or both (changed).
 */

export type Word = {
  /** As written on the page. */
  text: string;
  /** What is compared: the same letters, whatever the spacing or Unicode form. */
  key: string;
  page: number;
  /** Its characters on the page, first and last. */
  from: number;
  to: number;
};

/** The words of a page, in reading order. */
export function pageWords(glyphs: Glyph[], page: number): Word[] {
  const words: Word[] = [];
  let start = -1;
  const flush = (end: number) => {
    if (start < 0) return;
    const text = glyphs
      .slice(start, end + 1)
      .map((g) => g.ch)
      .join("");
    const key = text.normalize("NFKC");
    if (key) words.push({ text, key, page, from: start, to: end });
    start = -1;
  };
  glyphs.forEach((g, i) => {
    if (isSpace(g)) return flush(i - 1);
    const prev = glyphs[i - 1];
    if (start >= 0 && prev && !isSpace(prev) && (!sameLine(prev, g) || !touching(prev, g))) flush(i - 1);
    if (start < 0) start = i;
  });
  flush(glyphs.length - 1);
  return words;
}

export type Op = { kind: "same" | "del" | "ins"; a: number; b: number; n: number };

/**
 * The shortest way from one list to another (Myers' algorithm), as runs of kept, deleted and
 * inserted items. Gives up past `limit` differences and returns null: the caller splits the work.
 */
export function diffKeys(a: string[], b: string[], limit = 2000): Op[] | null {
  // What both lists start and end with needs no search.
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const A = a.slice(pre, a.length - suf);
  const B = b.slice(pre, b.length - suf);
  const N = A.length;
  const M = B.length;
  const ops: Op[] = [];
  const push = (kind: Op["kind"], ai: number, bi: number) => {
    const last = ops[ops.length - 1];
    if (last && last.kind === kind && last.a + (kind === "ins" ? 0 : last.n) === ai && last.b + (kind === "del" ? 0 : last.n) === bi) last.n++;
    else ops.push({ kind, a: ai, b: bi, n: 1 });
  };
  if (pre) ops.push({ kind: "same", a: 0, b: 0, n: pre });
  if (N || M) {
    const max = N + M;
    const cap = Math.min(max, limit);
    const off = max + 1;
    const v = new Int32Array(2 * max + 3);
    // Each round keeps only the diagonals it can reach (about d² numbers in all, not d times the lists).
    const trace: Int32Array[] = [];
    const at = (d: number, k: number) => trace[d][k + d + 1];
    let found = -1;
    for (let d = 0; d <= cap && found < 0; d++) {
      trace.push(v.slice(off - d - 1, off + d + 2));
      for (let k = -d; k <= d; k += 2) {
        let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
        let y = x - k;
        while (x < N && y < M && A[x] === B[y]) {
          x++;
          y++;
        }
        v[off + k] = x;
        if (x >= N && y >= M) {
          found = d;
          break;
        }
      }
    }
    if (found < 0) return null;
    // Walk back through the saved fronts, from the end to the start.
    const steps: Array<[Op["kind"], number, number]> = [];
    let x = N;
    let y = M;
    for (let d = found; d > 0; d--) {
      const k = x - y;
      const down = k === -d || (k !== d && at(d, k - 1) < at(d, k + 1));
      const pk = down ? k + 1 : k - 1;
      const px = at(d, pk);
      const py = px - pk;
      while (x > px + (down ? 0 : 1) && y > py + (down ? 1 : 0)) {
        x--;
        y--;
        steps.push(["same", x, y]);
      }
      if (down) {
        y--;
        steps.push(["ins", x, y]);
      } else {
        x--;
        steps.push(["del", x, y]);
      }
    }
    while (x > 0 && y > 0) {
      x--;
      y--;
      steps.push(["same", x, y]);
    }
    for (let i = steps.length - 1; i >= 0; i--) {
      const [kind, sx, sy] = steps[i];
      push(kind, sx + pre, sy + pre);
    }
  }
  if (suf) {
    const last = ops[ops.length - 1];
    if (last?.kind === "same" && last.a + last.n === a.length - suf && last.b + last.n === b.length - suf) last.n += suf;
    else ops.push({ kind: "same", a: a.length - suf, b: b.length - suf, n: suf });
  }
  return ops;
}

export type Side = { words: Word[]; /** Where it sits when it holds no words: the page of the word before it. */ page: number };
export type Change = { id: number; kind: "added" | "removed" | "changed"; a: Side; b: Side };

/** Runs of words that differ, between the words of two documents. */
export function compareWords(a: Word[], b: Word[]): Change[] {
  let ops = diffKeys(
    a.map((w) => w.key),
    b.map((w) => w.key),
  );
  if (!ops) ops = byPages(a, b);
  const changes: Change[] = [];
  let pending: { del: Word[]; ins: Word[]; ai: number; bi: number } | null = null;
  const pageBefore = (list: Word[], i: number) => (i > 0 ? list[i - 1].page : (list[0]?.page ?? 0));
  const close = () => {
    if (!pending) return;
    const { del, ins, ai, bi } = pending;
    changes.push({
      id: changes.length,
      kind: del.length && ins.length ? "changed" : del.length ? "removed" : "added",
      a: { words: del, page: del[0]?.page ?? pageBefore(a, ai) },
      b: { words: ins, page: ins[0]?.page ?? pageBefore(b, bi) },
    });
    pending = null;
  };
  for (const op of ops) {
    if (op.kind === "same") {
      close();
      continue;
    }
    pending ??= { del: [], ins: [], ai: op.a, bi: op.b };
    if (op.kind === "del") pending.del.push(...a.slice(op.a, op.a + op.n));
    else pending.ins.push(...b.slice(op.b, op.b + op.n));
  }
  close();
  return changes;
}

/** When the documents differ too much to compare whole: page against page, and whole pages where even that is too much. */
function byPages(a: Word[], b: Word[]): Op[] {
  const pages = Math.max((a[a.length - 1]?.page ?? -1) + 1, (b[b.length - 1]?.page ?? -1) + 1);
  const ops: Op[] = [];
  let ai = 0;
  let bi = 0;
  for (let p = 0; p < pages; p++) {
    let aj = ai;
    while (aj < a.length && a[aj].page === p) aj++;
    let bj = bi;
    while (bj < b.length && b[bj].page === p) bj++;
    const part = diffKeys(
      a.slice(ai, aj).map((w) => w.key),
      b.slice(bi, bj).map((w) => w.key),
      1500,
    ) ?? [
      ...(aj > ai ? [{ kind: "del" as const, a: 0, b: 0, n: aj - ai }] : []),
      ...(bj > bi ? [{ kind: "ins" as const, a: aj - ai, b: 0, n: bj - bi }] : []),
    ];
    for (const op of part) ops.push({ ...op, a: op.a + ai, b: op.b + bi });
    ai = aj;
    bi = bj;
  }
  // Words out of page order, if any, are not lost.
  if (ai < a.length) ops.push({ kind: "del", a: ai, b: bi, n: a.length - ai });
  if (bi < b.length) ops.push({ kind: "ins", a: a.length, b: bi, n: b.length - bi });
  return ops;
}

/** A side's words as boxes on each page, for marking them. */
export function sideBoxes(side: Side, glyphsOf: (page: number) => Glyph[]): Array<{ page: number; rects: Box[] }> {
  const out: Array<{ page: number; rects: Box[] }> = [];
  let i = 0;
  const ws = side.words;
  while (i < ws.length) {
    // Words in a row on one page make one stretch: the spaces between them are marked too.
    let j = i;
    while (j + 1 < ws.length && ws[j + 1].page === ws[i].page && ws[j + 1].from > ws[j].to) j++;
    const glyphs = glyphsOf(ws[i].page);
    const rects = rangeRects(glyphs, ws[i].from, ws[j].to);
    const last = out[out.length - 1];
    if (last && last.page === ws[i].page) last.rects.push(...rects);
    else out.push({ page: ws[i].page, rects });
    i = j + 1;
  }
  return out;
}

/** A side's words in a line, cut short. */
export function sideText(side: Side, max = 80) {
  const t = side.words.map((w) => w.text).join(" ");
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

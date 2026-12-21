import type { Bookmark } from "./types";

/** A part of a split: the pages it takes, first and last, counted from 0. */
export type Part = { from: number; to: number; title?: string };

export type SplitMode =
  | { kind: "every"; n: number }
  | { kind: "ranges"; text: string }
  | { kind: "bookmarks" }
  | { kind: "single" };

/**
 * Reads ranges as people write them: "1-3, 5, 8-" (8 to the end), "-2" (up to 2).
 * Gives the parts or what is wrong, in words.
 */
export function parseRanges(text: string, total: number): { parts: Part[] } | { error: string } {
  const parts: Part[] = [];
  const chunks = text
    .split(/[,;]/)
    .map((c) => c.trim())
    .filter(Boolean);
  if (!chunks.length) return { error: "Escribe qué páginas van en cada parte, por ejemplo 1-3, 4-8." };
  for (const c of chunks) {
    const m = c.match(/^(\d*)\s*[-–]\s*(\d*)$|^(\d+)$/);
    if (!m) return { error: `«${c}» no es un rango. Usa números y guiones, por ejemplo 4-8.` };
    const one = m[3] !== undefined ? Number(m[3]) : null;
    const from = one ?? (m[1] ? Number(m[1]) : 1);
    const to = one ?? (m[2] ? Number(m[2]) : total);
    if (from < 1 || to < 1) return { error: `«${c}»: las páginas empiezan en 1.` };
    if (from > total || to > total) return { error: `«${c}»: el documento tiene ${total} ${total === 1 ? "página" : "páginas"}.` };
    if (from > to) return { error: `«${c}»: el rango va al revés. Escríbelo como ${to}-${from}.` };
    parts.push({ from: from - 1, to: to - 1 });
  }
  return { parts };
}

/** The parts a split makes, or what is wrong with how it was asked. */
export function splitParts(
  mode: SplitMode,
  total: number,
  bookmarks: Bookmark[] = [],
  pageIds: string[] = [],
): { parts: Part[] } | { error: string } {
  if (total < 1) return { error: "No hay páginas que dividir." };
  switch (mode.kind) {
    case "single":
      return { parts: Array.from({ length: total }, (_, i) => ({ from: i, to: i })) };
    case "every": {
      const n = Math.floor(mode.n);
      if (!Number.isFinite(n) || n < 1) return { error: "Escribe cuántas páginas lleva cada parte: 1 o más." };
      const parts: Part[] = [];
      for (let i = 0; i < total; i += n) parts.push({ from: i, to: Math.min(total, i + n) - 1 });
      return { parts };
    }
    case "ranges":
      return parseRanges(mode.text, total);
    case "bookmarks": {
      // Each top-level bookmark starts a part that runs until the next one; pages before the first are their own part.
      const order = new Map(pageIds.map((id, i) => [id, i]));
      const starts = new Map<number, string>();
      for (const b of bookmarks) {
        const at = order.get(b.pageId);
        if (b.level === 0 && at !== undefined && !starts.has(at)) starts.set(at, b.title);
      }
      if (!starts.size) return { error: "El documento no tiene marcadores de primer nivel. Añádelos en Marcadores o elige otra forma." };
      const sorted = [...starts.keys()].sort((a, b) => a - b);
      if (sorted[0] !== 0) sorted.unshift(0);
      return {
        parts: sorted.map((from, i) => ({ from, to: (sorted[i + 1] ?? total) - 1, title: starts.get(from) })),
      };
    }
  }
}

/** A part's file name: the document's name and the part's number, or its bookmark title. */
export function partName(base: string, part: Part, i: number, count: number) {
  const digits = String(count).length;
  const n = String(i + 1).padStart(digits, "0");
  const title = part.title?.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  return title ? `${n} ${title}.pdf` : `${base} (parte ${n}).pdf`;
}

/** "páginas 1–3" or "página 4". */
export function partLabel(p: Part) {
  return p.from === p.to ? `página ${p.from + 1}` : `páginas ${p.from + 1}–${p.to + 1}`;
}

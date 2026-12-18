import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Highlighter, X } from "lucide-react";
import type { Ocr, PageRef, SourceDoc } from "../store";
import { canvasMeasure, glyphsFromLines, pageGlyphs, type Glyph } from "../annotations/highlightText";
import { indexPage, pageHits, type Hit, type PageText } from "./search";

type Props = {
  open: boolean;
  /** Asks the field to take focus again (Ctrl F while open). */
  focusKey: number;
  pages: PageRef[];
  docs: Record<string, SourceDoc>;
  ocr: Ocr;
  onResults: (hits: Hit[], current: number) => void;
  onMarkAll: (hits: Hit[]) => void;
  onClose: () => void;
};

type Indexed = { glyphs: Glyph[]; text: PageText };
/** Pages read once for searching: by document, page and the OCR lines in use. */
const indexed = new WeakMap<object, Map<string, Promise<Indexed>>>();

function pageIndex(doc: SourceDoc, index: number, ocr: Ocr) {
  const lines = ocr[`${doc.id}:${index}`];
  let byDoc = indexed.get(doc);
  if (!byDoc) indexed.set(doc, (byDoc = new Map()));
  const key = `${index}:${lines?.length ?? 0}:${lines?.[0]?.id ?? ""}`;
  let p = byDoc.get(key);
  if (!p) {
    p = pageGlyphs(doc.id, doc.proxy, index)
      .catch(() => [] as Glyph[])
      .then((g) => {
        const glyphs = lines?.length ? [...g, ...glyphsFromLines(lines, canvasMeasure)] : g;
        return { glyphs, text: indexPage(glyphs) };
      });
    byDoc.set(key, p);
  }
  return p;
}

/** Finds words in every page of the document, the scanned ones too once their text was read. */
export function SearchBar({ open, focusKey, pages, docs, ocr, onResults, onMarkAll, onClose }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [current, setCurrent] = useState(0);
  const [searching, setSearching] = useState<{ done: number; total: number } | null>(null);
  const run = useRef(0);

  useEffect(() => {
    if (open) {
      input.current?.focus();
      input.current?.select();
    }
  }, [open, focusKey]);

  // Searching starts a moment after typing stops; a newer search makes an older one stop.
  useEffect(() => {
    if (!open) return;
    const id = ++run.current;
    const q = query.trim();
    if (!q) {
      setHits([]);
      setSearching(null);
      return;
    }
    const t = setTimeout(async () => {
      const found: Hit[] = [];
      for (let i = 0; i < pages.length; i++) {
        const p = pages[i];
        if (i % 8 === 0 && pages.length > 16) setSearching({ done: i, total: pages.length });
        const { glyphs, text } = await pageIndex(docs[p.docId], p.index, ocr);
        if (run.current !== id) return;
        found.push(...pageHits(p.id, glyphs, text, q));
      }
      setSearching(null);
      setHits(found);
      setCurrent(0);
    }, 180);
    return () => clearTimeout(t);
  }, [query, open, pages, docs, ocr]);

  useEffect(() => onResults(open ? hits : [], current), [hits, current, open]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null;
  const step = (d: 1 | -1) => hits.length && setCurrent((c) => (c + d + hits.length) % hits.length);
  const status = searching
    ? `Buscando… ${Math.round((searching.done / searching.total) * 100)} %`
    : !query.trim()
      ? ""
      : hits.length
        ? `${current + 1} de ${hits.length}`
        : "Sin resultados";

  return (
    <div className="searchbar" role="search">
      <input
        ref={input}
        className="search-input"
        type="search"
        aria-label="Buscar en el documento"
        placeholder="Buscar en el documento"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            step(e.shiftKey ? -1 : 1);
          } else if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
        }}
      />
      <span className="search-status" role="status" data-empty={!!query.trim() && !searching && !hits.length}>
        {status}
      </span>
      <button type="button" className="icon-btn" aria-label="Resultado anterior" disabled={!hits.length} onClick={() => step(-1)}>
        <ChevronUp size={16} aria-hidden="true" />
      </button>
      <button type="button" className="icon-btn" aria-label="Siguiente resultado" disabled={!hits.length} onClick={() => step(1)}>
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      <button type="button" className="pb-text search-mark" disabled={!hits.length} onClick={() => onMarkAll(hits)}>
        <Highlighter size={16} aria-hidden="true" />
        Resaltar todos
      </button>
      <button type="button" className="icon-btn" aria-label="Cerrar la búsqueda" onClick={onClose}>
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

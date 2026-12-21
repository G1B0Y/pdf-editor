import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, EyeOff, Highlighter, X } from "lucide-react";
import type { Ocr, PageRef, SourceDoc } from "../store";
import { canvasMeasure, glyphsFromLines, pageGlyphs, type Glyph } from "../annotations/highlightText";
import { indexPage, pageHits, rangeHits, type Hit, type PageText } from "./search";
import { findPersonal, PERSONAL_KINDS, type PersonalKind } from "./personal";

type Props = {
  open: boolean;
  /** Asks the field to take focus again (Ctrl F while open). */
  focusKey: number;
  pages: PageRef[];
  docs: Record<string, SourceDoc>;
  ocr: Ocr;
  onResults: (hits: Hit[], current: number) => void;
  onMarkAll: (hits: Hit[], how: "highlight" | "redact") => void;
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
  /** Words typed, or one kind of personal data (or all of them). */
  const [mode, setMode] = useState<"text" | "personal" | PersonalKind>("text");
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
    const kinds = mode === "text" ? null : mode === "personal" ? PERSONAL_KINDS.map((k) => k.kind) : [mode];
    if (!q && !kinds) {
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
        found.push(...(kinds ? rangeHits(p.id, glyphs, findPersonal(text, kinds)) : pageHits(p.id, glyphs, text, q)));
      }
      setSearching(null);
      setHits(found);
      setCurrent(0);
    }, kinds ? 0 : 180);
    return () => clearTimeout(t);
  }, [query, mode, open, pages, docs, ocr]);

  useEffect(() => onResults(open ? hits : [], current), [hits, current, open]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null;
  const step = (d: 1 | -1) => hits.length && setCurrent((c) => (c + d + hits.length) % hits.length);
  const asked = mode !== "text" || !!query.trim();
  const status = searching
    ? `Buscando… ${Math.round((searching.done / searching.total) * 100)} %`
    : !asked
      ? ""
      : hits.length
        ? `${current + 1} de ${hits.length}`
        : "Sin resultados";

  return (
    <div className="searchbar" role="search">
      <select
        className="search-mode"
        aria-label="Qué buscar"
        value={mode}
        onChange={(e) => {
          setMode(e.target.value as typeof mode);
          if (e.target.value === "text") requestAnimationFrame(() => input.current?.focus());
        }}
      >
        <option value="text">Texto</option>
        <option value="personal">Datos personales</option>
        {PERSONAL_KINDS.map((k) => (
          <option key={k.kind} value={k.kind}>
            {k.label}
          </option>
        ))}
      </select>
      <input
        ref={input}
        className="search-input"
        type="search"
        aria-label="Buscar en el documento"
        placeholder="Buscar en el documento"
        value={query}
        hidden={mode !== "text"}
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
      <span className="search-status" role="status" data-empty={asked && !searching && !hits.length}>
        {status}
      </span>
      <button type="button" className="icon-btn" aria-label="Resultado anterior" disabled={!hits.length} onClick={() => step(-1)}>
        <ChevronUp size={16} aria-hidden="true" />
      </button>
      <button type="button" className="icon-btn" aria-label="Siguiente resultado" disabled={!hits.length} onClick={() => step(1)}>
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="pb-text search-mark"
        aria-label="Resaltar todos"
        title="Resaltar todos"
        disabled={!hits.length}
        onClick={() => onMarkAll(hits, "highlight")}
      >
        <Highlighter size={16} aria-hidden="true" />
        <span className="search-mark-label">Resaltar todos</span>
      </button>
      <button
        type="button"
        className="pb-text search-mark"
        aria-label="Censurar todos"
        title="Censurar todos"
        disabled={!hits.length}
        onClick={() => onMarkAll(hits, "redact")}
      >
        <EyeOff size={16} aria-hidden="true" />
        <span className="search-mark-label">Censurar todos</span>
      </button>
      <button type="button" className="icon-btn" aria-label="Cerrar la búsqueda" onClick={onClose}>
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

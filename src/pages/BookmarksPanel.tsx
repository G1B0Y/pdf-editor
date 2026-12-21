import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, BookmarkPlus, IndentDecrease, IndentIncrease, Trash2, X } from "lucide-react";
import type { PageRef } from "../store";
import type { Bookmark } from "./types";

/** Deepest a bookmark can sit: deeper lists are hard to read in any reader. */
export const MAX_LEVEL = 4;

/** The bookmarks whose page is still in the document, each with its page number. */
export function visibleBookmarks(list: Bookmark[], pages: PageRef[]) {
  const order = new Map(pages.map((p, i) => [p.id, i]));
  return list.flatMap((b) => (order.has(b.pageId) ? [{ b, page: order.get(b.pageId)! }] : []));
}

/** Moves a bookmark one place up or down among those shown, keeping hidden ones where they are. */
export function moveBookmark(list: Bookmark[], pages: PageRef[], id: string, dir: -1 | 1): Bookmark[] {
  const shown = visibleBookmarks(list, pages).map((x) => x.b.id);
  const at = shown.indexOf(id);
  const other = shown[at + dir];
  if (at < 0 || !other) return list;
  const i = list.findIndex((b) => b.id === id);
  const j = list.findIndex((b) => b.id === other);
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  return fixLevels(next, pages);
}

/** Every bookmark at most one level deeper than the one shown before it; the first at the top level. */
export function fixLevels(list: Bookmark[], pages: PageRef[]): Bookmark[] {
  const ids = new Set(pages.map((p) => p.id));
  let prev = -1;
  return list.map((b) => {
    if (!ids.has(b.pageId)) return b;
    const level = Math.max(0, Math.min(b.level, prev + 1, MAX_LEVEL));
    prev = level;
    return level === b.level ? b : { ...b, level };
  });
}

/** Where a new bookmark for a page goes: after the last one of that page or of an earlier one. */
export function insertBookmark(list: Bookmark[], pages: PageRef[], b: Bookmark): Bookmark[] {
  const order = new Map(pages.map((p, i) => [p.id, i]));
  const at = order.get(b.pageId) ?? 0;
  let pos = 0;
  list.forEach((x, i) => {
    const p = order.get(x.pageId);
    if (p !== undefined && p <= at) pos = i + 1;
  });
  return [...list.slice(0, pos), b, ...list.slice(pos)];
}

type Props = {
  open: boolean;
  bookmarks: Bookmark[];
  pages: PageRef[];
  /** The page being read, which a new bookmark points at. */
  current: number;
  /** A bookmark just added: its name is written right away. */
  focusId: string | null;
  onAdd: () => void;
  onChange: (list: Bookmark[]) => void;
  onGo: (pageId: string) => void;
  onClose: () => void;
};

/** The document's table of contents: what readers show beside the pages to jump to a part. */
export function BookmarksPanel({ open, bookmarks, pages, current, focusId, onAdd, onChange, onGo, onClose }: Props) {
  if (!open) return null;
  const shown = visibleBookmarks(bookmarks, pages);
  const update = (id: string, patch: Partial<Bookmark>) => onChange(fixLevels(bookmarks.map((b) => (b.id === id ? { ...b, ...patch } : b)), pages));

  return (
    <aside className="comments bookmarks" aria-label="Marcadores">
      <header className="comments-head">
        <h2>
          Marcadores <span className="comments-count">{shown.length}</span>
        </h2>
        <button type="button" className="icon-btn" aria-label="Cerrar marcadores" onClick={onClose}>
          <X size={16} aria-hidden="true" />
        </button>
      </header>
      <div className="bm-add">
        <button type="button" className="btn btn-quiet" onClick={onAdd} disabled={!pages.length}>
          <BookmarkPlus size={16} aria-hidden="true" />
          Añadir marcador en la página {current + 1}
        </button>
      </div>
      {shown.length === 0 ? (
        <p className="comments-empty">
          Sin marcadores. Los marcadores forman el índice del PDF: en cualquier lector llevan a cada parte con un clic.
        </p>
      ) : (
        <ol className="comments-list bm-list">
          {shown.map(({ b, page }, i) => (
            <BookmarkItem
              key={b.id}
              b={b}
              page={page + 1}
              first={i === 0}
              last={i === shown.length - 1}
              canIndent={i > 0 && b.level <= shown[i - 1].b.level && b.level < MAX_LEVEL}
              focus={b.id === focusId}
              onTitle={(title) => update(b.id, { title })}
              onLevel={(d) => update(b.id, { level: b.level + d })}
              onMove={(d) => onChange(moveBookmark(bookmarks, pages, b.id, d))}
              onDelete={() => onChange(fixLevels(bookmarks.filter((x) => x.id !== b.id), pages))}
              onGo={() => onGo(b.pageId)}
            />
          ))}
        </ol>
      )}
    </aside>
  );
}

function BookmarkItem({
  b,
  page,
  first,
  last,
  canIndent,
  focus,
  onTitle,
  onLevel,
  onMove,
  onDelete,
  onGo,
}: {
  b: Bookmark;
  page: number;
  first: boolean;
  last: boolean;
  canIndent: boolean;
  focus: boolean;
  onTitle: (t: string) => void;
  onLevel: (d: 1 | -1) => void;
  onMove: (d: 1 | -1) => void;
  onDelete: () => void;
  onGo: () => void;
}) {
  const [draft, setDraft] = useState(b.title);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => setDraft(b.title), [b.title]);
  useEffect(() => {
    if (focus) {
      input.current?.focus();
      input.current?.select();
    }
  }, [focus]);
  const commit = () => {
    const t = draft.replace(/\s+/g, " ").trim();
    if (!t) setDraft(b.title);
    else if (t !== b.title) onTitle(t);
  };
  const name = b.title || `página ${page}`;

  return (
    <li className="bm" data-level={b.level} style={{ "--level": b.level } as React.CSSProperties}>
      <div className="bm-main">
        <input
          ref={input}
          className="bm-title"
          aria-label={`Nombre del marcador de la página ${page}`}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
              onGo();
            } else if (e.key === "Escape") {
              e.preventDefault();
              setDraft(b.title);
              (e.target as HTMLInputElement).blur();
            }
          }}
        />
        <button type="button" className="bm-page" onClick={onGo} aria-label={`Ir a la página ${page} (${name})`}>
          {page}
        </button>
      </div>
      <div className="bm-tools" role="group" aria-label={`Ordenar «${name}»`}>
        <button type="button" className="icon-btn" aria-label={`Subir «${name}»`} disabled={first} onClick={() => onMove(-1)}>
          <ArrowUp size={14} aria-hidden="true" />
        </button>
        <button type="button" className="icon-btn" aria-label={`Bajar «${name}»`} disabled={last} onClick={() => onMove(1)}>
          <ArrowDown size={14} aria-hidden="true" />
        </button>
        <button type="button" className="icon-btn" aria-label={`Sacar «${name}» un nivel`} disabled={b.level === 0} onClick={() => onLevel(-1)}>
          <IndentDecrease size={14} aria-hidden="true" />
        </button>
        <button type="button" className="icon-btn" aria-label={`Meter «${name}» dentro del anterior`} disabled={!canIndent} onClick={() => onLevel(1)}>
          <IndentIncrease size={14} aria-hidden="true" />
        </button>
        <button type="button" className="icon-btn comment-del" aria-label={`Borrar el marcador «${name}»`} onClick={onDelete}>
          <Trash2 size={14} aria-hidden="true" />
        </button>
      </div>
    </li>
  );
}

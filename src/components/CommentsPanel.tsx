import { useEffect, useRef, useState } from "react";
import { SquareX, Highlighter, MessageSquareText, Strikethrough, Trash2, Underline, X } from "lucide-react";
import type { Ann, MarkerAnn, NoteAnn } from "../annotations/types";
import { isMark } from "../annotations/types";
import type { PageRef } from "../store";
import { bbox } from "../annotations/geometry";

type Item = { ann: NoteAnn | MarkerAnn; page: number };

const KIND = {
  note: { label: "Nota", Icon: MessageSquareText },
  highlight: { label: "Resaltado", Icon: Highlighter },
  underline: { label: "Subrayado", Icon: Underline },
  strike: { label: "Tachado", Icon: Strikethrough },
  redact: { label: "Censurado", Icon: SquareX },
} as const;

const when = new Intl.DateTimeFormat("es", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Notes and marked text of the whole document, in page order, to read, write and jump to. */
export function commentItems(anns: Ann[], pages: PageRef[]): Item[] {
  const order = new Map(pages.map((p, i) => [p.id, i]));
  const items: Item[] = [];
  for (const a of anns) {
    const page = order.get(a.pageId);
    if (page === undefined) continue;
    if (a.kind === "note" || (isMark(a) && a.rects && a.text)) items.push({ ann: a as NoteAnn | MarkerAnn, page });
  }
  return items.sort((a, b) => {
    if (a.page !== b.page) return a.page - b.page;
    const ba = bbox(a.ann);
    const bb = bbox(b.ann);
    return ba.y - bb.y || ba.x - bb.x;
  });
}

type Props = {
  open: boolean;
  anns: Ann[];
  pages: PageRef[];
  selectedId: string | null;
  /** A note to write in right away (just placed, or opened from the page). */
  focusId: string | null;
  author: string;
  onAuthor: (name: string) => void;
  onSelect: (id: string) => void;
  onNoteText: (id: string, text: string) => void;
  onDelete: (id: string) => void;
  onClose: () => void;
};

export function CommentsPanel({ open, anns, pages, selectedId, focusId, author, onAuthor, onSelect, onNoteText, onDelete, onClose }: Props) {
  const items = commentItems(anns, pages);
  if (!open) return null;
  return (
    <aside className="comments" aria-label="Comentarios">
      <header className="comments-head">
        <h2>
          Comentarios <span className="comments-count">{items.length}</span>
        </h2>
        <button type="button" className="icon-btn" aria-label="Cerrar comentarios" onClick={onClose}>
          <X size={16} aria-hidden="true" />
        </button>
      </header>
      <label className="comments-author">
        <span>Tu nombre en las notas</span>
        <input value={author} onChange={(e) => onAuthor(e.target.value)} placeholder="Sin nombre" autoComplete="name" />
      </label>
      {items.length === 0 ? (
        <p className="comments-empty">
          Aún no hay comentarios. Pon una nota con la herramienta Nota (N), o selecciona texto de la página y elige Comentar.
        </p>
      ) : (
        <ol className="comments-list">
          {items.map(({ ann, page }) => (
            <CommentItem
              key={ann.id}
              ann={ann}
              page={page + 1}
              selected={ann.id === selectedId}
              focus={ann.id === focusId}
              onSelect={() => onSelect(ann.id)}
              onText={(t) => onNoteText(ann.id, t)}
              onDelete={() => onDelete(ann.id)}
            />
          ))}
        </ol>
      )}
    </aside>
  );
}

function CommentItem({
  ann,
  page,
  selected,
  focus,
  onSelect,
  onText,
  onDelete,
}: {
  ann: NoteAnn | MarkerAnn;
  page: number;
  selected: boolean;
  focus: boolean;
  onSelect: () => void;
  onText: (t: string) => void;
  onDelete: () => void;
}) {
  const { label, Icon } = KIND[ann.kind];
  const note = ann.kind === "note" ? ann : null;
  const quote = note ? note.quote : ann.text;
  // The note is written here; the document changes once, when the field is left.
  const [draft, setDraft] = useState(note?.text ?? "");
  const area = useRef<HTMLTextAreaElement>(null);
  const li = useRef<HTMLLIElement>(null);
  useEffect(() => setDraft(note?.text ?? ""), [note?.text]);
  useEffect(() => {
    if (focus) area.current?.focus();
  }, [focus]);
  useEffect(() => {
    if (selected) li.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  return (
    <li ref={li} className="comment" data-selected={selected} data-kind={ann.kind}>
      <div className="comment-top">
        <button type="button" className="comment-go" onClick={onSelect} aria-label={`${label}, página ${page}: ir a la página`}>
          <span className="comment-icon" style={{ color: ann.color }}>
            <Icon size={14} aria-hidden="true" />
          </span>
          <span className="comment-kind">{label}</span>
          <span className="comment-page">Página {page}</span>
        </button>
        <button type="button" className="icon-btn comment-del" aria-label={`Borrar ${label.toLowerCase()} de la página ${page}`} onClick={onDelete}>
          <Trash2 size={14} aria-hidden="true" />
        </button>
      </div>
      {quote && <blockquote className="comment-quote">{quote}</blockquote>}
      {note && (
        <>
          <textarea
            ref={area}
            className="comment-text"
            aria-label={`Texto de la nota de la página ${page}`}
            placeholder="Escribe tu comentario"
            value={draft}
            rows={Math.min(8, Math.max(2, draft.split("\n").length))}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => draft !== note.text && onText(draft)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                (e.target as HTMLTextAreaElement).blur();
              }
            }}
          />
          <p className="comment-meta">
            {note.author || "Sin nombre"}, {when.format(new Date(note.date))}
          </p>
        </>
      )}
    </li>
  );
}

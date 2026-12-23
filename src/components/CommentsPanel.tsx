import { useEffect, useId, useRef, useState } from "react";
import { CornerDownRight, Highlighter, MessageSquareText, MessagesSquare, SquareX, Strikethrough, Trash2, Underline, X } from "lucide-react";
import type { Ann, Reply, Review, ReviewState, Thread } from "../annotations/types";
import { isMark } from "../annotations/types";
import type { PageRef } from "../store";
import { bbox } from "../annotations/geometry";
import { COMMENT_KINDS, REVIEW_LABEL, REVIEW_STATES, hasThread, joinThreads, type FileComment } from "../review/threads";
import type { SummaryEntry } from "../review/summary";

const KIND = {
  note: { label: "Nota", Icon: MessageSquareText },
  highlight: { label: "Resaltado", Icon: Highlighter },
  underline: { label: "Subrayado", Icon: Underline },
  strike: { label: "Tachado", Icon: Strikethrough },
  redact: { label: "Censurado", Icon: SquareX },
} as const;
/** Other things on the page that can carry words and a conversation. */
const OTHER: Partial<Record<Ann["kind"], string>> = {
  rect: "Rectángulo",
  ellipse: "Elipse",
  line: "Línea",
  arrow: "Flecha",
  ink: "Dibujo",
  polygon: "Polígono",
  polyline: "Línea quebrada",
  cloud: "Nube",
  callout: "Llamada",
  text: "Texto",
  stamp: "Sello",
  measure: "Medida",
};
const kindOf = (a: Ann) => (a.kind in KIND ? KIND[a.kind as keyof typeof KIND] : { label: OTHER[a.kind] ?? "Comentario", Icon: MessagesSquare });

/** Whether one of Pliego's annotations is listed with the comments. */
export const isComment = (a: Ann) =>
  a.kind === "note" || (isMark(a) && !!a.rects && !!(a.text || a.comment)) || (a.kind in OTHER && (!!a.comment || hasThread(a)) && !(a.kind === "text" && a.replace));

const when = new Intl.DateTimeFormat("es", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const whenText = (iso: string) => (iso && !isNaN(new Date(iso).getTime()) ? when.format(new Date(iso)) : "");

/** A comment of the list: one written here, or one the file brought. */
export type CommentItem =
  | { from: "own"; ann: Ann; page: number; pageId: string }
  | { from: "file"; comment: FileComment; page: number; pageId: string };

export const itemId = (i: CommentItem) => (i.from === "own" ? i.ann.id : i.comment.key);

/** Notes and marked text of the whole document, and the file's own comments, in page order. */
export function commentItems(anns: Ann[], pages: PageRef[], file: FileComment[] = []): CommentItem[] {
  const order = new Map(pages.map((p, i) => [p.id, i]));
  const items: Array<CommentItem & { y: number; x: number }> = [];
  for (const a of anns) {
    const page = order.get(a.pageId);
    if (page === undefined) continue;
    if (isComment(a)) {
      const b = bbox(a);
      items.push({ from: "own", ann: a, page, pageId: a.pageId, y: b.y, x: b.x });
    }
  }
  // A page of the file shown more than once lists its comments once, where it first appears.
  const firstOf = new Map<string, number>();
  pages.forEach((p, i) => {
    const k = `${p.docId}:${p.index}`;
    if (!firstOf.has(k)) firstOf.set(k, i);
  });
  for (const c of file) {
    const page = firstOf.get(`${c.docId}:${c.index}`);
    if (page === undefined) continue;
    items.push({ from: "file", comment: c, page, pageId: pages[page].id, y: c.box.y, x: c.box.x });
  }
  return items.sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x);
}

/** The conversation of an item as it stands now. */
export function threadOf(i: CommentItem, added: Record<string, Thread> | undefined): Thread {
  return i.from === "own" ? i.ann : joinThreads(i.comment.thread, added?.[i.comment.key]);
}

/** A comment as the summary lists it. */
export function summaryEntry(i: CommentItem, added: Record<string, Thread> | undefined): SummaryEntry {
  const thread = threadOf(i, added);
  if (i.from === "file") {
    const c = i.comment;
    return { kind: COMMENT_KINDS[c.subtype] ?? "Comentario", author: c.author, date: c.date, text: c.text, thread, color: c.color ?? "#5b6170", at: { x: c.box.x, y: c.box.y } };
  }
  const a = i.ann;
  const b = bbox(a);
  const base = { kind: kindOf(a).label, thread, color: "color" in a ? a.color : "#5b6170", at: { x: b.x, y: b.y } };
  if (a.kind === "note") return { ...base, author: a.author, date: a.date, text: a.text, quote: a.quote };
  const words = a.comment?.text ?? (a.kind === "text" || a.kind === "callout" ? a.text : "");
  return { ...base, author: a.comment?.author ?? "", date: a.comment?.date ?? "", text: words, quote: isMark(a) ? a.text : undefined };
}

/** Which comments are shown, by their status. */
export type CommentFilter = "all" | "open" | ReviewState | "checked" | "unchecked";
const FILTERS: Array<[CommentFilter, string]> = [
  ["all", "Todos"],
  ["open", "Sin estado"],
  ["accepted", "Aceptados"],
  ["rejected", "Rechazados"],
  ["cancelled", "Cancelados"],
  ["completed", "Completados"],
  ["checked", "Marcados"],
  ["unchecked", "Sin marcar"],
];

export function passes(t: Thread, f: CommentFilter) {
  const state = t.review?.state ?? "none";
  switch (f) {
    case "all":
      return true;
    case "open":
      return state === "none";
    case "checked":
      return !!t.checked;
    case "unchecked":
      return !t.checked;
    default:
      return state === f;
  }
}

type Props = {
  open: boolean;
  items: CommentItem[];
  /** What was added here to the file's comments, by comment key. */
  added: Record<string, Thread> | undefined;
  selectedId: string | null;
  /** A note to write in right away (just placed, or opened from the page). */
  focusId: string | null;
  author: string;
  onAuthor: (name: string) => void;
  onSelect: (item: CommentItem) => void;
  onNoteText: (id: string, text: string) => void;
  onDelete: (id: string) => void;
  /** The conversation of one of Pliego's comments, or what is added to one of the file's. */
  onThread: (item: CommentItem, thread: Thread) => void;
  /** Extra actions for the whole list (summary, export, import). */
  tools?: React.ReactNode;
  onClose: () => void;
};

export function CommentsPanel({ open, items, added, selectedId, focusId, author, onAuthor, onSelect, onNoteText, onDelete, onThread, tools, onClose }: Props) {
  const [filter, setFilter] = useState<CommentFilter>("all");
  const filterId = useId();
  if (!open) return null;
  const shown = items.filter((i) => passes(threadOf(i, added), filter));
  return (
    <aside className="comments" aria-label="Comentarios">
      <header className="comments-head">
        <h2>
          Comentarios <span className="comments-count">{items.length}</span>
        </h2>
        {tools}
        <button type="button" className="icon-btn" aria-label="Cerrar comentarios" onClick={onClose}>
          <X size={16} aria-hidden="true" />
        </button>
      </header>
      <label className="comments-author">
        <span>Tu nombre en las notas</span>
        <input value={author} onChange={(e) => onAuthor(e.target.value)} placeholder="Sin nombre" autoComplete="name" />
      </label>
      {items.length > 0 && (
        <div className="comments-filter">
          <label htmlFor={filterId}>Mostrar</label>
          <select id={filterId} value={filter} onChange={(e) => setFilter(e.target.value as CommentFilter)}>
            {FILTERS.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
          {filter !== "all" && (
            <span className="comments-shown" aria-live="polite">
              {shown.length} de {items.length}
            </span>
          )}
        </div>
      )}
      {items.length === 0 ? (
        <p className="comments-empty">
          Aún no hay comentarios. Pon una nota con la herramienta Nota (N), o selecciona texto de la página y elige Comentar.
        </p>
      ) : shown.length === 0 ? (
        <p className="comments-empty">
          Ningún comentario está así.{" "}
          <button type="button" className="link-btn" onClick={() => setFilter("all")}>
            Mostrar todos
          </button>
        </p>
      ) : (
        <ol className="comments-list">
          {shown.map((item) => (
            <CommentRow
              key={itemId(item)}
              item={item}
              thread={threadOf(item, added)}
              own={item.from === "own" ? undefined : added?.[item.comment.key]}
              author={author}
              selected={itemId(item) === selectedId}
              focus={itemId(item) === focusId}
              onSelect={() => onSelect(item)}
              onText={(t) => item.from === "own" && onNoteText(item.ann.id, t)}
              onDelete={item.from === "own" ? () => onDelete(item.ann.id) : undefined}
              onThread={(t) => onThread(item, t)}
            />
          ))}
        </ol>
      )}
    </aside>
  );
}

function CommentRow({
  item,
  thread,
  own,
  author,
  selected,
  focus,
  onSelect,
  onText,
  onDelete,
  onThread,
}: {
  item: CommentItem;
  /** The whole conversation, as shown. */
  thread: Thread;
  /** For the file's comments: what was added here (only that can be taken back). */
  own: Thread | undefined;
  author: string;
  selected: boolean;
  focus: boolean;
  onSelect: () => void;
  onText: (t: string) => void;
  onDelete?: () => void;
  onThread: (t: Thread) => void;
}) {
  const page = item.page + 1;
  const ann = item.from === "own" ? item.ann : null;
  const note = ann?.kind === "note" ? ann : null;
  const { label, Icon } = ann ? kindOf(ann) : { label: COMMENT_KINDS[item.from === "file" ? item.comment.subtype : "Text"] ?? "Comentario", Icon: MessagesSquare };
  const color = ann && "color" in ann ? ann.color : item.from === "file" ? (item.comment.color ?? "#5b6170") : "#5b6170";
  const quote = note ? note.quote : ann && isMark(ann) ? ann.text : null;
  const said = ann && !note ? ann.comment : undefined;
  const file = item.from === "file" ? item.comment : null;
  // The note is written here; the document changes once, when the field is left.
  const [draft, setDraft] = useState(note?.text ?? "");
  const [replying, setReplying] = useState(false);
  const [answer, setAnswer] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);
  const li = useRef<HTMLLIElement>(null);
  const stateId = useId();
  useEffect(() => setDraft(note?.text ?? ""), [note?.text]);
  useEffect(() => {
    if (focus) area.current?.focus();
  }, [focus]);
  useEffect(() => {
    if (selected) li.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  // Changes go to Pliego's comment itself, or to what is added to the file's.
  const change = (patch: Thread) => {
    if (item.from === "own") onThread({ replies: thread.replies, review: thread.review, checked: thread.checked, ...patch });
    else {
      const mine = own ?? {};
      const next: Thread = { ...mine };
      if ("replies" in patch) next.replies = patch.replies!.filter((r) => !(file!.thread.replies ?? []).some((f) => f.id === r.id));
      if ("review" in patch) next.review = patch.review;
      if ("checked" in patch) next.checked = patch.checked;
      onThread(next);
    }
  };
  const mineReply = (r: Reply) => (item.from === "own" ? true : !!own?.replies?.some((x) => x.id === r.id));
  const send = () => {
    const text = answer.trim();
    if (!text) return;
    const reply: Reply = { id: `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, author, date: new Date().toISOString(), text };
    change({ replies: [...(thread.replies ?? []), reply] });
    setAnswer("");
    setReplying(false);
  };
  const setState = (state: ReviewState) => {
    const review: Review | undefined = state === "none" && !thread.review ? undefined : { state, author, date: new Date().toISOString() };
    change({ review });
  };
  const status = thread.review && thread.review.state !== "none" ? thread.review : null;
  const where = `${label.toLowerCase()} de la página ${page}`;

  return (
    <li ref={li} className="comment" data-selected={selected} data-kind={ann?.kind ?? "file"} data-state={status?.state}>
      <div className="comment-top">
        <button type="button" className="comment-go" onClick={onSelect} aria-label={`${label}, página ${page}: ir a la página`}>
          <span className="comment-icon" style={{ color }}>
            <Icon size={14} aria-hidden="true" />
          </span>
          <span className="comment-kind">{label}</span>{" "}
          <span className="comment-page">Página {page}</span>
        </button>
        <label className="comment-check" title="Marca solo para ti: lo que ya revisaste">
          <input type="checkbox" checked={!!thread.checked} onChange={(e) => change({ checked: e.target.checked })} aria-label={`Marcar ${where}`} />
        </label>
        {onDelete && (
          <button type="button" className="icon-btn comment-del" aria-label={`Borrar ${where}`} onClick={onDelete}>
            <Trash2 size={14} aria-hidden="true" />
          </button>
        )}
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
      {said && (
        <>
          {said.text && <p className="comment-body">{said.text}</p>}
          <p className="comment-meta">{[said.author || "Sin nombre", whenText(said.date)].filter(Boolean).join(", ")}</p>
        </>
      )}
      {file && (
        <>
          {file.text && <p className="comment-body">{file.text}</p>}
          <p className="comment-meta">{[file.author || "Sin nombre", whenText(file.date)].filter(Boolean).join(", ")}</p>
        </>
      )}
      {status && (
        <p className="comment-status" data-state={status.state}>
          {REVIEW_LABEL[status.state]}
          {status.author && <span> por {status.author}</span>}
        </p>
      )}
      {!!thread.replies?.length && (
        <ul className="comment-replies" aria-label={`Respuestas a ${where}`}>
          {thread.replies.map((r) => (
            <li key={r.id} className="comment-reply">
              <CornerDownRight size={13} aria-hidden="true" className="comment-reply-icon" />
              <div>
                <p className="comment-reply-text">{r.text}</p>
                <p className="comment-meta">{[r.author || "Sin nombre", whenText(r.date)].filter(Boolean).join(", ")}</p>
              </div>
              {mineReply(r) && (
                <button
                  type="button"
                  className="icon-btn comment-del"
                  aria-label={`Borrar la respuesta de ${r.author || "Sin nombre"}`}
                  onClick={() => change({ replies: thread.replies!.filter((x) => x.id !== r.id) })}
                >
                  <Trash2 size={13} aria-hidden="true" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {replying ? (
        <div className="comment-answer">
          <textarea
            className="comment-text"
            aria-label={`Respuesta a ${where}`}
            placeholder="Escribe tu respuesta"
            value={answer}
            autoFocus
            rows={2}
            onChange={(e) => setAnswer(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                send();
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setReplying(false);
                setAnswer("");
              }
            }}
          />
          <div className="comment-answer-actions">
            <button type="button" className="btn btn-quiet btn-small" onClick={() => (setReplying(false), setAnswer(""))}>
              Cancelar
            </button>
            <button type="button" className="btn btn-primary btn-small" disabled={!answer.trim()} onClick={send}>
              Responder
            </button>
          </div>
        </div>
      ) : (
        <div className="comment-actions">
          <button type="button" className="btn btn-quiet btn-small" onClick={() => setReplying(true)} aria-label={`Responder a ${where}`}>
            Responder
          </button>
          <label className="comment-state" htmlFor={stateId}>
            Estado
          </label>
          <select id={stateId} className="comment-state-select" value={thread.review?.state ?? "none"} onChange={(e) => setState(e.target.value as ReviewState)} aria-label={`Estado de ${where}`}>
            {REVIEW_STATES.map((s) => (
              <option key={s} value={s}>
                {REVIEW_LABEL[s]}
              </option>
            ))}
          </select>
        </div>
      )}
    </li>
  );
}

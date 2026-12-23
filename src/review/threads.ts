import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNumber, PDFRef, PDFString, type PDFDocument, type PDFObject } from "pdf-lib";
import type { Box, Reply, Review, ReviewState, Thread } from "../annotations/types";
import { pageMatrix } from "../imageedit/content";
import { apply } from "../textedit/contentStream";
import { refId } from "../view/layers";

/** A comment the file brought, as other readers wrote it, with its conversation. */
export type FileComment = {
  /** The file and the comment's object: "docId:12R". */
  key: string;
  docId: string;
  /** The page of the file it is on. */
  index: number;
  /** Its object in the file, as pdf.js names it ("12R"). */
  ref: string;
  /** Its kind as the PDF names it: Text, Highlight, Square… */
  subtype: string;
  author: string;
  /** ISO 8601, or empty when the file does not say. */
  date: string;
  text: string;
  color: string | null;
  /** Where it is, in page space. */
  box: Box;
  /** What the file says of it: its answers, the last review status and check mark. */
  thread: Thread;
  /** It brings its own look; without one (some programs write none) a note is drawn by Pliego. */
  drawn: boolean;
  /** Its unique name in the file (/NM), if it has one. */
  name: string;
};

/** Kinds of comment readers list, by the PDF's name, with how Pliego names them. */
export const COMMENT_KINDS: Record<string, string> = {
  Text: "Nota",
  FreeText: "Texto",
  Highlight: "Resaltado",
  Underline: "Subrayado",
  Squiggly: "Subrayado ondulado",
  StrikeOut: "Tachado",
  Square: "Rectángulo",
  Circle: "Elipse",
  Line: "Línea",
  Polygon: "Polígono",
  PolyLine: "Línea quebrada",
  Ink: "Dibujo",
  Stamp: "Sello",
  Caret: "Inserción",
  FileAttachment: "Archivo adjunto",
  Sound: "Sonido",
  Redact: "Para censurar",
};

export const REVIEW_STATES: ReviewState[] = ["none", "accepted", "rejected", "cancelled", "completed"];
export const REVIEW_LABEL: Record<ReviewState, string> = {
  none: "Ninguno",
  accepted: "Aceptado",
  rejected: "Rechazado",
  cancelled: "Cancelado",
  completed: "Completado",
};
/** As the PDF writes them (/State /Accepted). */
export const REVIEW_PDF: Record<ReviewState, string> = {
  none: "None",
  accepted: "Accepted",
  rejected: "Rejected",
  cancelled: "Cancelled",
  completed: "Completed",
};
const FROM_PDF = Object.fromEntries(Object.entries(REVIEW_PDF).map(([k, v]) => [v.toLowerCase(), k as ReviewState]));

const str = (o: PDFObject | undefined) => (o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : o instanceof PDFName ? o.decodeText() : "");

/** A PDF date (D:20240315143000-05'00') as ISO 8601; empty if it cannot be read. */
export function parsePdfDate(s: string): string {
  const m = /^(?:D:)?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?\s*([Zz+-])?\s*(\d{2})?'?(\d{2})?'?/.exec(s.trim());
  if (!m) return "";
  const [, y, mo = "01", d = "01", h = "00", mi = "00", se = "00", sign, oh = "00", om = "00"] = m;
  const zone = !sign || sign.toUpperCase() === "Z" ? "Z" : `${sign}${oh}:${om}`;
  const date = new Date(`${y}-${mo}-${d}T${h}:${mi}:${se}${zone}`);
  return isNaN(date.getTime()) ? "" : date.toISOString();
}

function colorOf(d: PDFDict): string | null {
  const c = d.lookup(PDFName.of("C"));
  if (!(c instanceof PDFArray)) return null;
  const v = c.asArray().map((n) => (n instanceof PDFNumber ? n.asNumber() : 0));
  const hex = (n: number) =>
    Math.round(Math.max(0, Math.min(1, n)) * 255)
      .toString(16)
      .padStart(2, "0");
  if (v.length === 3) return `#${v.map(hex).join("")}`;
  if (v.length === 1) return `#${hex(v[0]).repeat(3)}`;
  if (v.length === 4) {
    const [cc, m, y, k] = v;
    return `#${[cc, m, y].map((x) => hex((1 - x) * (1 - k))).join("")}`;
  }
  return null;
}

function rectOf(d: PDFDict): [number, number, number, number] | null {
  const r = d.lookup(PDFName.of("Rect"));
  if (!(r instanceof PDFArray) || r.size() < 4) return null;
  const v = r.asArray().map((n) => (n instanceof PDFNumber ? n.asNumber() : NaN));
  if (v.some(Number.isNaN)) return null;
  return [Math.min(v[0], v[2]), Math.min(v[1], v[3]), Math.max(v[0], v[2]), Math.max(v[1], v[3])];
}

/** A date as PDFs write it: D:YYYYMMDDHHmmSSZ. */
export function pdfDate(iso: string) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return undefined;
  const two = (n: number) => String(n).padStart(2, "0");
  return `D:${d.getUTCFullYear()}${two(d.getUTCMonth() + 1)}${two(d.getUTCDate())}${two(d.getUTCHours())}${two(d.getUTCMinutes())}${two(d.getUTCSeconds())}Z`;
}

const dateOf = (d: PDFDict) => parsePdfDate(str(d.lookup(PDFName.of("M"))) || str(d.lookup(PDFName.of("CreationDate"))));

/**
 * The comments on a page of a file, each with its answers and status. Answers (annotations "in reply to"
 * another) and status marks are not comments of their own: they go with the one they answer.
 */
export function readComments(doc: PDFDocument, docId: string, index: number, rotate: number): FileComment[] {
  const page = doc.getPage(index);
  const list = page.node.lookup(PDFName.of("Annots"));
  if (!(list instanceof PDFArray)) return [];
  const m = pageMatrix(page, rotate);
  type Raw = { ref: string; dict: PDFDict; irt: string | null };
  const raws: Raw[] = [];
  for (const item of list.asArray()) {
    if (!(item instanceof PDFRef)) continue;
    const dict = doc.context.lookup(item);
    if (!(dict instanceof PDFDict)) continue;
    const irt = dict.get(PDFName.of("IRT"));
    raws.push({ ref: refId(item), dict, irt: irt instanceof PDFRef ? refId(irt) : null });
  }
  const comments = new Map<string, FileComment>();
  for (const { ref, dict, irt } of raws) {
    const subtype = str(dict.lookup(PDFName.of("Subtype")));
    if (irt || !(subtype in COMMENT_KINDS)) continue;
    // Hidden from view in the file: not listed either.
    const f = dict.lookup(PDFName.of("F"));
    if (f instanceof PDFNumber && f.asNumber() & ((1 << 1) | (1 << 5))) continue;
    const rect = rectOf(dict);
    if (!rect) continue;
    const a = apply(m, rect[0], rect[1]);
    const b = apply(m, rect[2], rect[3]);
    const x = Math.min(a[0], b[0]);
    const y = Math.min(a[1], b[1]);
    comments.set(ref, {
      key: `${docId}:${ref}`,
      docId,
      index,
      ref,
      subtype,
      author: str(dict.lookup(PDFName.of("T"))),
      date: dateOf(dict),
      text: str(dict.lookup(PDFName.of("Contents"))),
      color: colorOf(dict),
      box: { x, y, w: Math.abs(b[0] - a[0]), h: Math.abs(b[1] - a[1]) },
      thread: {},
      drawn: dict.lookup(PDFName.of("AP")) instanceof PDFDict,
      name: str(dict.lookup(PDFName.of("NM"))),
    });
  }
  // Answers to answers belong to the first comment of the conversation.
  const parentOf = new Map(raws.map((r) => [r.ref, r.irt]));
  const root = (ref: string) => {
    let at = ref;
    for (let i = 0; i < 20; i++) {
      const up = parentOf.get(at);
      if (!up) return at;
      at = up;
    }
    return at;
  };
  // Status marks: the latest of each model counts.
  const latest = new Map<string, { review?: Review; marked?: { checked: boolean; date: string } }>();
  for (const { ref, dict, irt } of raws) {
    if (!irt) continue;
    const top = comments.get(root(irt));
    if (!top) continue;
    const model = str(dict.lookup(PDFName.of("StateModel")));
    const state = str(dict.lookup(PDFName.of("State")));
    const author = str(dict.lookup(PDFName.of("T")));
    const date = dateOf(dict);
    if (state) {
      const seen = latest.get(top.ref) ?? {};
      if (model === "Marked" || state === "Marked" || state === "Unmarked") {
        if (!seen.marked || date >= seen.marked.date) seen.marked = { checked: state === "Marked", date };
      } else {
        const review = FROM_PDF[state.toLowerCase()];
        if (review && (!seen.review || date >= seen.review.date)) seen.review = { state: review, author, date };
      }
      latest.set(top.ref, seen);
      continue;
    }
    // A group (RT /Group) is part of the comment, not an answer.
    if (str(dict.lookup(PDFName.of("RT"))) === "Group") continue;
    const reply: Reply = { id: `${top.key}>${ref}`, author, date, text: str(dict.lookup(PDFName.of("Contents"))) };
    (top.thread.replies ??= []).push(reply);
  }
  for (const c of comments.values()) {
    c.thread.replies?.sort((a, b) => a.date.localeCompare(b.date));
    const seen = latest.get(c.ref);
    if (seen?.review) c.thread.review = seen.review;
    if (seen?.marked) c.thread.checked = seen.marked.checked;
  }
  return [...comments.values()];
}

/** The conversation as it stands: the file's, with what was added here after it. */
export function joinThreads(file: Thread, added: Thread | undefined): Thread {
  if (!added) return file;
  return {
    replies: [...(file.replies ?? []), ...(added.replies ?? [])],
    review: added.review ?? file.review,
    checked: added.checked ?? file.checked,
  };
}

/** Whether a conversation has anything to show or write. */
export const hasThread = (t: Thread | undefined) => !!t && (!!t.replies?.length || !!t.review || t.checked !== undefined);

/** A comment's status as read out ("Aceptado por Ana"). */
export function reviewText(r: Review): string {
  const label = REVIEW_LABEL[r.state];
  return r.author ? `${label} por ${r.author}` : label;
}

import { PDFArray, PDFDict, PDFHexString, PDFName, PDFRef, PDFString, type PDFContext, type PDFPage } from "pdf-lib";
import type { Reply, Review, Thread } from "../annotations/types";
import { REVIEW_LABEL, REVIEW_PDF, pdfDate } from "./threads";

/** One appearance that draws nothing, shared by the answers and status marks of a file: they are listed, never drawn. */
const blanks = new WeakMap<PDFContext, PDFRef>();
export function blankAppearance(ctx: PDFContext): PDFRef {
  let ref = blanks.get(ctx);
  if (!ref) {
    ref = ctx.register(ctx.stream("", { Type: "XObject", Subtype: "Form", BBox: [0, 0, 1, 1], Resources: {} }));
    blanks.set(ctx, ref);
  }
  return ref;
}

function base(page: PDFPage, parent: PDFRef, rect: PDFArray, id: string, author: string, date: string) {
  const ctx = page.doc.context;
  const dict = ctx.obj({
    Type: "Annot",
    Subtype: "Text",
    Rect: rect,
    IRT: parent,
    P: page.ref,
    Name: "Comment",
    AP: { N: blankAppearance(ctx) },
  });
  dict.set(PDFName.of("NM"), PDFHexString.fromText(id));
  if (author) dict.set(PDFName.of("T"), PDFHexString.fromText(author));
  const when = pdfDate(date);
  if (when) {
    dict.set(PDFName.of("M"), PDFString.of(when));
    dict.set(PDFName.of("CreationDate"), PDFString.of(when));
  }
  return dict;
}

/** An answer, as Acrobat writes one: a note "in reply to" the comment, shown in the list of comments, not on the page. */
function replyDict(page: PDFPage, parent: PDFRef, rect: PDFArray, r: Reply) {
  const dict = base(page, parent, rect, r.id, r.author, r.date);
  dict.set(PDFName.of("RT"), PDFName.of("R"));
  // Printed, but at no size and turned with nothing: like Acrobat's own answers.
  dict.set(PDFName.of("F"), page.doc.context.obj(28));
  dict.set(PDFName.of("Contents"), PDFHexString.fromText(r.text));
  return dict;
}

/** A status mark: a hidden note in reply, of the Review or Marked model. */
function stateDict(page: PDFPage, parent: PDFRef, rect: PDFArray, id: string, model: "Review" | "Marked", state: string, author: string, date: string, contents: string) {
  const dict = base(page, parent, rect, id, author, date);
  dict.set(PDFName.of("StateModel"), PDFString.of(model));
  dict.set(PDFName.of("State"), PDFString.of(state));
  // Hidden, printed, no zoom, no rotation (30), as Acrobat marks them.
  dict.set(PDFName.of("F"), page.doc.context.obj(30));
  dict.set(PDFName.of("Contents"), PDFHexString.fromText(contents));
  return dict;
}

/**
 * Writes a comment's conversation into the page: its answers, then its status and check mark, each an
 * annotation "in reply to" it, so other readers show them under the comment.
 */
export function writeThread(page: PDFPage, parent: PDFRef, thread: Thread, fallbackAuthor = "") {
  const ctx = page.doc.context;
  const dict = ctx.lookup(parent);
  if (!(dict instanceof PDFDict)) return 0;
  const r = dict.lookup(PDFName.of("Rect"));
  const rect = r instanceof PDFArray ? r : ctx.obj([0, 0, 0, 0]);
  let n = 0;
  const add = (d: PDFDict) => {
    page.node.addAnnot(ctx.register(d));
    n++;
  };
  for (const reply of thread.replies ?? []) add(replyDict(page, parent, rect, reply));
  const review: Review | undefined = thread.review;
  if (review) {
    const contents = `${REVIEW_LABEL[review.state]}${review.author ? ` por ${review.author}` : ""}`;
    add(stateDict(page, parent, rect, `${parent.toString()}-review-${review.date}`, "Review", REVIEW_PDF[review.state], review.author, review.date, contents));
  }
  if (thread.checked !== undefined) {
    const now = new Date().toISOString();
    const label = thread.checked ? "Marcado" : "Sin marcar";
    add(stateDict(page, parent, rect, `${parent.toString()}-mark-${now}`, "Marked", thread.checked ? "Marked" : "Unmarked", fallbackAuthor, now, label));
  }
  return n;
}

/** Whether an annotation is still on the page (cleaning or redaction may have taken it out). */
export function onPage(page: PDFPage, ref: PDFRef) {
  const list = page.node.lookup(PDFName.of("Annots"));
  if (!(list instanceof PDFArray)) return false;
  const id = ref.toString();
  return list.asArray().some((r) => r instanceof PDFRef && r.toString() === id);
}

/** Each annotation of a page by its object in the file the page was copied from, matched by place in the list. */
export function annotRefMap(source: PDFPage, copy: PDFPage): Map<string, PDFRef> {
  const a = source.node.lookup(PDFName.of("Annots"));
  const b = copy.node.lookup(PDFName.of("Annots"));
  const map = new Map<string, PDFRef>();
  if (!(a instanceof PDFArray) || !(b instanceof PDFArray)) return map;
  const from = a.asArray();
  const to = b.asArray();
  for (let i = 0; i < Math.min(from.length, to.length); i++) {
    const x = from[i];
    const y = to[i];
    if (x instanceof PDFRef && y instanceof PDFRef) map.set(x.generationNumber ? `${x.objectNumber}R${x.generationNumber}` : `${x.objectNumber}R`, y);
  }
  return map;
}

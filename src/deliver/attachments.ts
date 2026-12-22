import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFRawStream,
  PDFStream,
  PDFString,
  type PDFDocument,
  type PDFObject,
} from "pdf-lib";

/**
 * Files carried inside a PDF: attached to the document as a whole (its list of embedded files), or
 * to a spot of a page (a paper clip). Those of the document are read when a file is opened and
 * written again on download; those of a page travel with their page.
 */

export type Attachment = {
  id: string;
  name: string;
  description: string;
  mime: string;
  bytes: Uint8Array;
  modified?: Date;
  /** For a paper clip on a page: the page's index in its file. Such files go with the page. */
  page?: number;
};

const text = (o: PDFObject | undefined) => (o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : null);

/** The bytes of a file specification's embedded file, uncompressed. */
function fileOf(spec: PDFDict): { bytes: Uint8Array; mime: string; modified?: Date } | null {
  const ef = spec.lookup(PDFName.of("EF"));
  if (!(ef instanceof PDFDict)) return null;
  const s = ef.lookup(PDFName.of("UF")) ?? ef.lookup(PDFName.of("F"));
  if (!(s instanceof PDFStream)) return null;
  let bytes: Uint8Array;
  try {
    bytes = s instanceof PDFRawStream ? decodePDFRawStream(s).decode() : s.getContents();
  } catch {
    return null;
  }
  const sub = s.dict.lookup(PDFName.of("Subtype"));
  const mime = sub instanceof PDFName ? sub.decodeText().replace(/#2F/gi, "/") : "";
  const params = s.dict.lookup(PDFName.of("Params"));
  const mod = params instanceof PDFDict ? text(params.lookup(PDFName.of("ModDate"))) : null;
  return { bytes, mime: mime || guessMime(""), modified: mod ? pdfDateToDate(mod) : undefined };
}

function nameOf(spec: PDFDict) {
  return (text(spec.lookup(PDFName.of("UF"))) ?? text(spec.lookup(PDFName.of("F"))) ?? "adjunto").split(/[\\/]/).pop() || "adjunto";
}

/** D:YYYYMMDDHHmmSS to a date; null parts are taken as the start. */
function pdfDateToDate(s: string): Date | undefined {
  const m = s.match(/^D?:?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?/);
  if (!m) return undefined;
  const [, y, mo = "01", d = "01", h = "00", mi = "00", se = "00"] = m;
  const date = new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +se));
  return Number.isNaN(date.getTime()) ? undefined : date;
}

const MIMES: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  txt: "text/plain",
  csv: "text/csv",
  xml: "application/xml",
  json: "application/json",
  zip: "application/zip",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

export function guessMime(name: string) {
  return MIMES[name.split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream";
}

let seq = 0;
const nextId = () => `att${++seq}`;

/** The files attached to a PDF: those of the document, then the paper clips of its pages. */
export function readAttachments(doc: PDFDocument): Attachment[] {
  const out: Attachment[] = [];
  const names = doc.catalog.lookup(PDFName.of("Names"));
  const tree = names instanceof PDFDict ? names.lookup(PDFName.of("EmbeddedFiles")) : undefined;
  const seen = new Set<PDFDict>();
  const walk = (node: unknown, depth: number) => {
    if (!(node instanceof PDFDict) || seen.has(node) || depth > 32) return;
    seen.add(node);
    const list = node.lookup(PDFName.of("Names"));
    if (list instanceof PDFArray) {
      for (let i = 0; i + 1 < list.size(); i += 2) {
        const spec = list.lookup(i + 1);
        if (!(spec instanceof PDFDict)) continue;
        const f = fileOf(spec);
        if (!f) continue;
        const name = nameOf(spec) || text(list.lookup(i)) || "adjunto";
        out.push({ id: nextId(), name, description: text(spec.lookup(PDFName.of("Desc"))) ?? "", ...f, mime: f.mime === "application/octet-stream" ? guessMime(name) : f.mime });
      }
    }
    const kids = node.lookup(PDFName.of("Kids"));
    if (kids instanceof PDFArray) for (let i = 0; i < kids.size(); i++) walk(kids.lookup(i), depth + 1);
  };
  walk(tree, 0);
  doc.getPages().forEach((page, index) => {
    const annots = page.node.lookup(PDFName.of("Annots"));
    if (!(annots instanceof PDFArray)) return;
    for (let i = 0; i < annots.size(); i++) {
      const a = annots.lookup(i);
      if (!(a instanceof PDFDict) || a.lookup(PDFName.of("Subtype")) !== PDFName.of("FileAttachment")) continue;
      const spec = a.lookup(PDFName.of("FS"));
      if (!(spec instanceof PDFDict)) continue;
      const f = fileOf(spec);
      if (!f) continue;
      const name = nameOf(spec);
      out.push({
        id: nextId(),
        name,
        description: text(a.lookup(PDFName.of("Contents"))) ?? text(spec.lookup(PDFName.of("Desc"))) ?? "",
        ...f,
        mime: f.mime === "application/octet-stream" ? guessMime(name) : f.mime,
        page: index,
      });
    }
  });
  return out;
}

/** Two attachments are one when they have the same name and the same bytes. */
export function sameFile(a: Attachment, b: Attachment) {
  if (a.name !== b.name || a.bytes.length !== b.bytes.length) return false;
  for (let i = 0; i < a.bytes.length; i++) if (a.bytes[i] !== b.bytes[i]) return false;
  return true;
}

/** A name not yet taken: "informe.xlsx", then "informe (2).xlsx". */
export function freeName(name: string, taken: string[]) {
  if (!taken.includes(name)) return name;
  const dot = name.lastIndexOf(".");
  const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  for (let n = 2; ; n++) {
    const c = `${base} (${n})${ext}`;
    if (!taken.includes(c)) return c;
  }
}

/** Writes the document's attachments into a new PDF (on flush, by pdf-lib). */
export async function writeAttachments(out: PDFDocument, list: Attachment[]) {
  for (const a of list) {
    await out.attach(a.bytes, a.name, {
      mimeType: a.mime,
      description: a.description || undefined,
      creationDate: a.modified,
      modificationDate: a.modified,
    });
  }
}

/** The document attachments of several files, as one list: the same file twice is kept once, names do not clash. */
export function mergeAttachments(lists: Attachment[][]): Attachment[] {
  const out: Attachment[] = [];
  for (const a of lists.flat()) {
    if (a.page !== undefined || out.some((b) => sameFile(a, b))) continue;
    out.push({ ...a, name: freeName(a.name, out.map((b) => b.name)) });
  }
  return out;
}

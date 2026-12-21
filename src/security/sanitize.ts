import { PDFArray, PDFDict, PDFName, PDFRef, PDFStream, type PDFPage } from "pdf-lib";
import { pageContentBytes, pageFonts, userToPage } from "../textedit/pdfPage";
import { redactContent } from "./redactContent";
import type { Meta } from "../pages/types";

/**
 * Data a PDF carries that nobody sees on its pages: the file's properties, comments and attachments
 * left by whoever had it before, scripts and actions that run on their own, invisible text, and
 * the private data programs store in pages (edit history, thumbnails, XMP packets).
 */
export type HiddenKind = "comments" | "attachments" | "scripts" | "hiddenText" | "private";
export type Findings = Record<HiddenKind, number>;
/** What is taken out on download. `meta` also means: no title taken from the file name, no dates. */
export type Cleanup = Record<HiddenKind, boolean> & { meta: boolean };

export const NO_FINDINGS: Findings = { comments: 0, attachments: 0, scripts: 0, hiddenText: 0, private: 0 };

/** Comments and marks made in a PDF reader (not links, not form boxes). */
const COMMENTS = new Set([
  "Text",
  "FreeText",
  "Line",
  "Square",
  "Circle",
  "Polygon",
  "PolyLine",
  "Highlight",
  "Underline",
  "Squiggly",
  "StrikeOut",
  "Stamp",
  "Caret",
  "Ink",
  "Popup",
  "Sound",
  "Redact",
]);
/** Actions that do something other than move around the document or open a web page. */
const RISKY = new Set(["JavaScript", "Launch", "ImportData", "SubmitForm", "Rendition", "GoToE", "GoToR"]);
/** Where programs keep their own data in a page. */
const PRIVATE_KEYS = ["PieceInfo", "Metadata", "Thumb", "LastModified", "SeparationInfo"];

const nameOf = (d: PDFDict, key: string) => {
  const v = d.lookup(PDFName.of(key));
  return v instanceof PDFName ? v.decodeText() : null;
};

function riskyAction(a: unknown): boolean {
  if (!(a instanceof PDFDict)) return false;
  const s = nameOf(a, "S");
  if (s && RISKY.has(s)) return true;
  const next = a.lookup(PDFName.of("Next"));
  if (next instanceof PDFDict) return riskyAction(next);
  if (next instanceof PDFArray) return next.asArray().some((n) => riskyAction(a.context.lookup(n)));
  return false;
}

/** A widget's field and the fields above it: where form scripts (format, keystroke, calculate) live. */
function chain(d: PDFDict) {
  const out: PDFDict[] = [];
  let cur: unknown = d;
  for (let i = 0; cur instanceof PDFDict && i < 32; i++) {
    out.push(cur);
    cur = cur.lookup(PDFName.of("Parent"));
  }
  return out;
}

function annots(page: PDFPage) {
  const list = page.node.Annots();
  if (!list) return [];
  return list.asArray().flatMap((ref) => {
    const d = page.node.context.lookup(ref);
    return d instanceof PDFDict ? [{ ref, d, subtype: nameOf(d, "Subtype") ?? "" }] : [];
  });
}

/** XObjects of the page, one level down: images and forms can carry their own private data. */
function xobjects(page: PDFPage) {
  const dict = page.node.Resources()?.lookup(PDFName.of("XObject"));
  if (!(dict instanceof PDFDict)) return [];
  return dict.values().flatMap((v) => {
    const x = page.node.context.lookup(v);
    return x instanceof PDFStream ? [x.dict] : [];
  });
}

/** What one page hides. */
export function inspectPage(page: PDFPage, rotate: number): Findings {
  const f = { ...NO_FINDINGS };
  for (const { d, subtype } of annots(page)) {
    if (subtype === "FileAttachment") f.attachments++;
    else if (COMMENTS.has(subtype)) f.comments += subtype === "Popup" ? 0 : 1;
    if (riskyAction(d.lookup(PDFName.of("A")))) f.scripts++;
    for (const n of chain(d)) if (n.has(PDFName.of("AA"))) f.scripts++;
  }
  if (page.node.has(PDFName.of("AA"))) f.scripts++;
  for (const k of PRIVATE_KEYS) if (page.node.has(PDFName.of(k))) f.private++;
  for (const x of xobjects(page)) for (const k of ["PieceInfo", "Metadata"]) if (x.has(PDFName.of(k))) f.private++;
  try {
    const r = redactContent(pageContentBytes(page), pageFonts(page), () => null, userToPage(page.getCropBox(), rotate), []);
    f.hiddenText = r.invisible;
  } catch {
    // A page whose content cannot be read hides nothing we could take out.
  }
  return f;
}

export function addFindings(a: Findings, b: Findings): Findings {
  return {
    comments: a.comments + b.comments,
    attachments: a.attachments + b.attachments,
    scripts: a.scripts + b.scripts,
    hiddenText: a.hiddenText + b.hiddenText,
    private: a.private + b.private,
  };
}

/** Takes out of a page (already copied into the new file) what the cleanup asks for. */
export function cleanPage(page: PDFPage, rotate: number, c: Cleanup) {
  const ctx = page.node.context;
  const list = page.node.Annots();
  if (list) {
    const gone = new Set<string>();
    for (const { ref, d, subtype } of annots(page)) {
      if ((c.attachments && subtype === "FileAttachment") || (c.comments && COMMENTS.has(subtype))) {
        gone.add(ref.toString());
        const popup = d.get(PDFName.of("Popup"));
        if (popup instanceof PDFRef) gone.add(popup.toString());
        continue;
      }
      if (c.scripts) {
        if (riskyAction(d.lookup(PDFName.of("A")))) {
          // A link that only runs a script is no link once the script goes.
          if (subtype === "Link") gone.add(ref.toString());
          else d.delete(PDFName.of("A"));
        }
        for (const n of chain(d)) n.delete(PDFName.of("AA"));
      }
    }
    // Popups whose parent went, wherever they are in the list.
    for (const { ref, d, subtype } of annots(page)) {
      const parent = d.get(PDFName.of("Parent"));
      if (subtype === "Popup" && parent instanceof PDFRef && gone.has(parent.toString())) gone.add(ref.toString());
    }
    if (gone.size) {
      const kept = list.asArray().filter((r) => !gone.has(r.toString()));
      if (kept.length) page.node.set(PDFName.of("Annots"), ctx.obj(kept));
      else page.node.delete(PDFName.of("Annots"));
    }
  }
  if (c.scripts) page.node.delete(PDFName.of("AA"));
  if (c.private) {
    for (const k of PRIVATE_KEYS) page.node.delete(PDFName.of(k));
    for (const x of xobjects(page)) for (const k of ["PieceInfo", "Metadata"]) x.delete(PDFName.of(k));
  }
  if (c.hiddenText) {
    const r = redactContent(pageContentBytes(page), pageFonts(page), () => null, userToPage(page.getCropBox(), rotate), [], {
      invisible: true,
    });
    if (r.changed) page.node.set(PDFName.of("Contents"), ctx.register(ctx.flateStream(r.bytes)));
  }
}

/** Which of the file's properties are filled in, by name. */
export function filledMeta(meta: Meta) {
  const names: Array<[keyof Meta, string]> = [
    ["title", "título"],
    ["author", "autor"],
    ["subject", "asunto"],
    ["keywords", "palabras clave"],
  ];
  return names.filter(([k]) => meta[k].trim()).map(([, n]) => n);
}

/** Takes old signatures out of a page: once the file changes, they no longer stand for it. */
export function dropSignatureFields(page: PDFPage) {
  const list = page.node.Annots();
  if (!list) return 0;
  const ctxt = page.node.context;
  const chainHasValue = (d: PDFDict) => {
    let cur: unknown = d;
    for (let i = 0; cur instanceof PDFDict && i < 32; i++) {
      if (cur.lookup(PDFName.of("V")) instanceof PDFDict) return true;
      cur = cur.lookup(PDFName.of("Parent"));
    }
    return false;
  };
  const isSig = (d: PDFDict) => {
    let cur: unknown = d;
    for (let i = 0; cur instanceof PDFDict && i < 32; i++) {
      // A signature field that was signed: an empty one stays, ready to sign.
      if (cur.lookup(PDFName.of("FT")) === PDFName.of("Sig")) return chainHasValue(d);
      cur = cur.lookup(PDFName.of("Parent"));
    }
    return false;
  };
  const kept = list.asArray().filter((ref) => {
    const d = ctxt.lookup(ref);
    return !(d instanceof PDFDict && d.lookup(PDFName.of("Subtype")) === PDFName.of("Widget") && isSig(d));
  });
  const gone = list.size() - kept.length;
  if (gone) {
    if (kept.length) page.node.set(PDFName.of("Annots"), ctxt.obj(kept));
    else page.node.delete(PDFName.of("Annots"));
  }
  return gone;
}

/** Whether a file has signatures at all, without reading it: they all have a /ByteRange. */
export function hasSignatures(bytes: Uint8Array) {
  const key = [47, 66, 121, 116, 101, 82, 97, 110, 103, 101]; // "/ByteRange"
  outer: for (let i = bytes.indexOf(47); i >= 0 && i <= bytes.length - key.length; i = bytes.indexOf(47, i + 1)) {
    for (let j = 1; j < key.length; j++) if (bytes[i + j] !== key[j]) continue outer;
    return true;
  }
  return false;
}

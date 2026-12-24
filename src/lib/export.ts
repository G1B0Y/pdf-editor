import {
  BlendMode,
  LineCapStyle,
  PDFDocument,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFString,
  type PDFFont,
  type PDFImage,
  type PDFPage,
  concatTransformationMatrix,
  degrees,
  popGraphicsState,
  pushGraphicsState,
  beginMarkedContent,
  endMarkedContent,
  rgb,
  beginText,
  endText,
  setCharacterSqueeze,
  setFontAndSize,
  setTextMatrix,
  setTextRenderingMode,
  showText,
  TextRenderingMode,
} from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import type { PageRef, SourceDoc } from "../store";
import { LINE_HEIGHT, NOTE_SIZE, type Ann, type Box, type LinkAnn, type MarkerAnn, type NoteAnn, type TextAnn } from "../annotations/types";
import { EMPTY_SETTINGS, type Bookmark, type DocSettings } from "../pages/types";
import { batesLine, headerLines, pageFacts, todayLabel, watermarkLayout, type PageFacts } from "../pages/decor";
import { pageView } from "../pages/geometry";
import { eraseText } from "../textedit/pdfPage";
import { cleanPage, dropSignatureFields } from "../security/sanitize";
import { encryptDocument } from "../security/encrypt";
import type { Signer } from "../security/signature";
import { editPageImages, type ImageEdit } from "../imageedit/content";
import { flattenAnnotations } from "./flatten";
import { copyPagesWithLayers } from "../view/layers";
import { annotRefMap, blankAppearance, onPage, writeThread } from "../review/writeThreads";
import { hasThread } from "../review/threads";
import { choicesFor } from "../view/layerContext";
import { mergeAttachments, readAttachments, writeAttachments } from "../deliver/attachments";
import { embedStandardFonts, makePdfA, xmpPacket, type FontFace, type PdfaReport } from "../deliver/pdfa";

/** The bundled Liberation faces, which measure like the standard PDF fonts. */
const bundledFont = async (face: FontFace, bold: boolean, italic: boolean) =>
  new Uint8Array(await (await fetch(fontUrl(builtinFile(face, bold, italic)))).arrayBuffer());
import { addLink, pdfRect, readLinks, settleLinks, type FileLink } from "../links/links";
import { cutLines, dropFields, dropUnreachable, redactPage, replaceWithPicture, touchesAny, type Raster } from "../security/redact";
import { filledSource, hasForm, rebuildForm } from "../forms/fill";
import { calcOrder, writeFields, type FieldPlace } from "../forms/write";
import { optimize, type Codec, type OptimizeReport } from "../convert/optimize";
import { tagDocument, type TagReport } from "../access/tag";
import { fitToSheet } from "../pages/impose";
import { labelsFor, writeLabels } from "../pages/labels";
import { drawBackground } from "../pages/background";
import { toGrayscale, type GrayJpeg } from "../pages/gray";
import { canvasGrayJpeg } from "../convert/codec";
import { EMPTY_FORM, keyName, keySpace } from "../forms/model";
import type { Fields, Ocr } from "../store";
import type { TextLine } from "../textedit/lines";
import { displaySize } from "./pdf";
import { STRIKE_AT, UNDERLINE_AT, arrowHead, bbox, coverBox, markLine, measureSize, smoothPath } from "../annotations/geometry";
import { CALLOUT_PAD, calloutKnee, cloudBump, cloudPath, endTicks, labelAt, measureLabel, polyPath } from "../annotations/shapes";
import { stampFrame, stampLayout } from "../annotations/stamps";
import { builtinFile, fontBytes, fontUrl } from "../annotations/fonts";
import { CALLOUT_INK, baselines, calloutText, wrapText } from "../annotations/text";

export type BuildResult = {
  bytes: Uint8Array;
  fontFallback: boolean;
  flattenFailed: boolean;
  /** What redaction did, when there was any. */
  redacted?: { pages: number; glyphs: number; pictures: number; dropped: number };
  /** Signatures the file had, left out because they no longer stand for it. */
  signaturesDropped?: number;
  /** What making the file lighter took off, when it was asked for. */
  optimized?: OptimizeReport;
  /** Annotations made part of the page, when flattening was asked for. */
  flattened?: number;
  /** What making the file PDF/A did and found, when it was asked for. */
  pdfa?: PdfaReport;
  /** What was tagged for screen readers, when that was asked for. */
  tagged?: TagReport;
};

/** A digital signature, the last thing done to the file. */
export type SignRequest = {
  signer: Signer;
  reason?: string;
  location?: string;
  /** The page that shows the signature (in its lower right corner), or none for an invisible one. */
  pageId?: string;
  date?: Date;
};

/** The signer's name in one line: 10 pt, smaller for a long name (Liberation Sans Bold is about 0.6 em a letter). */
const fitSize = (name: string, width: number) => Math.max(5, Math.min(10, width / (Math.max(1, name.length) * 0.6)));

/** The box a visible signature takes, in page space, and what it says. */
export const SIGNATURE_BOX = { w: 196, h: 62, margin: 28 };

export function signatureLines(r: SignRequest, date: Date) {
  const when = date.toLocaleString("es", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  return [
    "Firmado digitalmente por",
    r.signer.name,
    `Fecha: ${when}`,
    ...(r.reason?.trim() ? [`Motivo: ${r.reason.trim()}`] : []),
    ...(r.location?.trim() ? [`Lugar: ${r.location.trim()}`] : []),
  ];
}

/** A page that had to become a picture for its redaction could not be drawn. */
export class RedactionError extends Error {
  constructor() {
    super("a redacted page could not be drawn as a picture");
    this.name = "RedactionError";
  }
}

/** Annotations that carry words or pictures of their own: under a redaction they leave with it. */
const COVERED_GOES = new Set<Ann["kind"]>(["text", "note", "stamp", "image"]);

export type FormOptions = { fields: Fields; flatten: boolean; ocr?: Ocr };

/** The document-wide parts: header and footer, watermark, bookmarks, properties. */
export type DocOptions = {
  settings?: DocSettings;
  date?: string;
  /** Draws a page as a picture with the areas blacked out, for redactions over images (browser only). */
  rasterize?: (docId: string, index: number, areas: Box[]) => Promise<Raster | null>;
  sign?: SignRequest;
  /** Redraws pictures smaller (browser only): without it, only the rest of the file is made lighter. */
  codec?: Codec;
  /** The moment written as the file's date (PDF/A); now when left out. */
  now?: Date;
  /** Where each page stands in the whole document, for page numbers when only some are built (printing). */
  numbering?: { positions: number[]; total: number };
  /** Makes a JPEG grey (browser: canvas); without it, photos keep their colours in the file and look grey. */
  grayJpeg?: GrayJpeg;
  /** Who checks comments here: the name on check marks. */
  author?: string;
};

/** Builds a new PDF from the pages in their current order and rotation, with their annotations drawn in. */
export async function buildPdf(
  pages: PageRef[],
  docs: Record<string, SourceDoc>,
  anns: Ann[] = [],
  form: FormOptions = { fields: {}, flatten: false },
  docOptions: DocOptions = { settings: EMPTY_SETTINGS },
): Promise<BuildResult> {
  const settings = docOptions.settings ?? EMPTY_SETTINGS;
  const design = settings.form ?? EMPTY_FORM;
  const out = await PDFDocument.create();
  out.registerFontkit(fontkit);
  const fonts = new Map<string, PDFFont>();
  const images = new Map<string, PDFImage>();
  let fontFallback = false;

  const byPage = new Map<string, Ann[]>();
  for (const a of anns) {
    const list = byPage.get(a.pageId) ?? [];
    list.push(a);
    byPage.set(a.pageId, list);
  }

  async function getFont(a: TextAnn) {
    const key = `${a.font}|${a.bold}|${a.italic}`;
    let f = fonts.get(key);
    if (!f) {
      const { bytes, missing } = await fontBytes(a.font, a.bold, a.italic);
      if (missing) fontFallback = true;
      f = await out.embedFont(bytes, { subset: true });
      fonts.set(key, f);
    }
    return f;
  }

  async function getOcrFont() {
    return getFont({ font: "sans", bold: false, italic: false } as TextAnn);
  }

  async function getImage(src: string, mime: string) {
    let img = images.get(src);
    if (!img) {
      const bytes = await (await fetch(src)).arrayBuffer();
      img = mime === "image/jpeg" ? await out.embedJpg(bytes) : await out.embedPng(bytes);
      images.set(src, img);
    }
    return img;
  }

  // Pages of one file are copied together, so a field with boxes on several pages stays one field.
  const sources = new Map<string, PDFDocument>();
  const fileLinks = new Map<string, FileLink[]>();
  /** Links to write once every page is in place (a link to a page needs that page's object). */
  const linkJobs: Array<{ page: PDFPage; rect: [number, number, number, number]; url?: string; to?: string }> = [];
  /** Each written page, with the links of the file it keeps and those of them Pliego changed or took out. */
  const written: Array<{ page: PDFPage; key: string; drop: Array<[number, number, number, number]> }> = [];
  let flattenFailed = false;
  const copies = new Map<string, PDFPage[]>();
  const refMaps = new Map<string, Map<string, PDFRef>[]>();
  for (const docId of new Set(pages.map((p) => p.docId))) {
    const drop = design.replaced.filter((k) => keySpace(k) === docId).map(keyName);
    const filled = await filledSource(docs[docId], form.fields, form.flatten, drop);
    if (filled.flattenFailed) flattenFailed = true;
    sources.set(docId, filled.pdf);
    const indices = pages.filter((p) => p.docId === docId).map((p) => p.index);
    // Where the file's links lead, read before copying: a link to a page is put right once its page is written.
    for (const i of new Set(indices)) {
      try {
        fileLinks.set(`${docId}:${i}`, readLinks(filled.pdf, i, docs[docId].sizes[i].rotate));
      } catch {
        fileLinks.set(`${docId}:${i}`, []);
      }
    }
    // The file's layers come along, opening as the user left them shown or hidden.
    const copied = await copyPagesWithLayers(out, filled.pdf, indices, choicesFor(docId, settings.layers));
    copies.set(docId, copied);
    // Which copied annotation each of the file's comments became, for the answers given to them here.
    refMaps.set(docId, copied.map((c, k) => annotRefMap(filled.pdf.getPage(indices[k]), c)));
  }
  const taken = new Map<string, number>();
  const fieldsGone = new Set<string>();
  const redacted = { pages: 0, glyphs: 0, pictures: 0, dropped: 0 };
  let signaturesDropped = 0;
  let flattened = 0;
  /** Each of Pliego's notes as written, to answer it. */
  const noteRefs = new Map<string, PDFRef>();
  const sign = docOptions.sign;
  const signDate = sign?.date ?? new Date();
  let signWidget: { page: PDFPage; rect: [number, number, number, number] } | undefined;
  const pageRefs = new Map<string, PDFRef>();
  /** Where designed form fields go on each page, and the redacted areas they must stay out of. */
  const places = new Map<string, FieldPlace>();
  const redactAreas = new Map<string, Box[]>();
  const first = pages[0] && docs[pages[0].docId];
  const fileName = first ? stripExt(first.name) : "";
  const date = docOptions.date ?? todayLabel();
  const decorFonts: DecorFonts = {};
  if (settings.header) decorFonts.header = await getFont({ font: settings.header.font, bold: false, italic: false } as TextAnn);
  if (settings.watermark?.text.trim()) decorFonts.watermark = await getFont({ font: "sans", bold: true, italic: false } as TextAnn);
  if (settings.bates) decorFonts.bates = await getFont({ font: settings.bates.font, bold: settings.bates.bold, italic: false } as TextAnn);

  for (const [i, ref] of pages.entries()) {
    const n = taken.get(ref.docId) ?? 0;
    taken.set(ref.docId, n + 1);
    const copy = copies.get(ref.docId)![n];
    const refMap = refMaps.get(ref.docId)![n];
    const size = docs[ref.docId].sizes[ref.index];
    copy.setRotation(degrees((size.rotate + ref.rotation) % 360));
    out.addPage(copy);

    let list = byPage.get(ref.id) ?? [];
    // The page's own pictures that were moved, resized, replaced or taken out: the content says so first.
    const imageEdits = list.flatMap((a): ImageEdit[] => {
      if (a.kind !== "image" || !a.origin) return [];
      const o = a.origin;
      if (o.removed || o.replaced) return [{ n: o.n, remove: true }];
      const same = Math.abs(a.x - o.box.x) + Math.abs(a.y - o.box.y) + Math.abs(a.w - o.box.w) + Math.abs(a.h - o.box.h) < 0.01;
      return same ? [] : [{ n: o.n, to: { x: a.x, y: a.y, w: a.w, h: a.h } }];
    });
    if (imageEdits.length) editPageImages(copy, size.rotate, imageEdits);
    // Only a replacement is drawn as a picture of Pliego's; the others are in the content already.
    list = list.filter((a) => a.kind !== "image" || !a.origin || (a.origin.replaced && !a.origin.removed));
    // Links are not drawn: they are written as links, placed now, before any cropping moves the page's box.
    const links = list.filter((a): a is LinkAnn => a.kind === "link");
    list = list.filter((a) => a.kind !== "link");
    written.push({ page: copy, key: `${ref.docId}:${ref.index}`, drop: links.flatMap((a) => (a.origin ? [a.origin.rect] : [])) });
    for (const a of links) {
      if (a.origin?.removed || (!a.url && !a.page)) continue;
      linkJobs.push({ page: copy, rect: pdfRect(copy, size.rotate, a), url: a.url, to: a.page });
    }
    signaturesDropped += dropSignatureFields(copy);
    // Hidden data the file brought goes before anything of Pliego's is added to the page.
    if (settings.cleanup) cleanPage(copy, size.rotate, settings.cleanup);
    // Redaction first, on the page as it came: what is under the areas leaves the file.
    const areas = list.flatMap((a) => (a.kind === "redact" ? (a.rects ?? [{ x: a.x, y: a.y, w: a.w, h: a.h }]) : []));
    let pictureText: TextLine[] = [];
    if (areas.length) {
      const r = redactPage(copy, size.rotate, areas);
      r.fields.forEach((f) => fieldsGone.add(f));
      redacted.pages++;
      redacted.glyphs += r.glyphs;
      if (r.raster) {
        const pic = await docOptions.rasterize?.(ref.docId, ref.index, areas).catch(() => null);
        if (!pic) throw new RedactionError();
        const s0 = displaySize(size, 0);
        await replaceWithPicture(out, copy, spaceMatrix(copy, size.rotate), pic, s0.width, s0.height);
        // The picture shows the page as it came: text replaced by an edit is not laid back in.
        const edited = list.flatMap((a) => (a.kind === "text" && a.replace ? a.replace.lines.map(coverBox) : []));
        pictureText = edited.length ? cutLines(pic.lines, edited) : pic.lines;
        redacted.pictures++;
      }
      const before = list.length;
      list = list.filter((a) => !(COVERED_GOES.has(a.kind) && touchesAny(bbox(a), areas)));
      redacted.dropped += before - list.length;
    }
    // Text read by OCR goes in invisible, under the scan, so the PDF can be searched and copied.
    // Lines replaced by an edit are left out: the new text is there instead.
    const replaced = new Set(list.flatMap((a) => (a.kind === "text" && a.replace ? a.replace.lines.map((l) => l.id) : [])));
    let hidden = [...(form.ocr?.[`${ref.docId}:${ref.index}`] ?? []), ...pictureText].filter((l) => !replaced.has(l.id));
    if (areas.length) hidden = cutLines(hidden, areas);
    if (sign?.pageId === ref.id) {
      // The signature's box, in the lower right corner of what is seen of the page.
      const page0 = displaySize(size, 0);
      const area = ref.crop ?? { x: 0, y: 0, w: page0.width, h: page0.height };
      const { w, h, margin } = SIGNATURE_BOX;
      const box = { x: area.x + area.w - w - margin, y: area.y + area.h - h - margin, w, h };
      const lines = signatureLines(sign, signDate);
      const ink = "#1d2a4d";
      list = [
        ...list,
        { id: "sig-frame", pageId: ref.id, kind: "rect", ...box, color: ink, width: 0.75, fill: false },
        { id: "sig-head", pageId: ref.id, kind: "text", x: box.x + 7, y: box.y + 6, w: w - 14, text: lines[0], font: "sans", size: 7, bold: false, italic: false, color: ink },
        { id: "sig-name", pageId: ref.id, kind: "text", x: box.x + 7, y: box.y + 15, w: null, text: lines[1], font: "sans", size: fitSize(lines[1], w - 14), bold: true, italic: false, color: ink },
        { id: "sig-text", pageId: ref.id, kind: "text", x: box.x + 7, y: box.y + 30, w: w - 14, text: lines.slice(2).join("\n"), font: "sans", size: 7, bold: false, italic: false, color: ink, leading: 1.2 },
      ];
      const m = spaceMatrix(copy, size.rotate);
      const a = apply(m, box.x, page0.height - box.y);
      const b = apply(m, box.x + w, page0.height - box.y - h);
      signWidget = { page: copy, rect: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])] };
    }
    if (list.length || hidden.length) {
      const covers = takeOutReplaced(copy, list, size.rotate);
      await drawAnnotations(copy, list, size.rotate, displaySize(size, 0), { getFont, getImage, getOcrFont }, covers, hidden, noteRefs);
    }
    // Conversations: answers and status marks under the comments they belong to. Made part of the page, they would have nothing to answer.
    if (!settings.flattenAnnots) {
      const H = displaySize(size, 0).height;
      for (const a of list) {
        if (!hasThread(a) && !a.comment) continue;
        let parent = a.kind === "note" ? noteRefs.get(a.id) : undefined;
        if (!parent && (a.kind === "highlight" || a.kind === "underline" || a.kind === "strike")) parent = markRecord(copy, a, size.rotate, H);
        else if (!parent && a.kind !== "note" && a.kind !== "image" && a.kind !== "link" && a.kind !== "redact") parent = shapeRecord(copy, a, size.rotate, H);
        if (parent) writeThread(copy, parent, a, docOptions.author ?? "");
      }
      for (const [key, thread] of Object.entries(settings.threads ?? {})) {
        if (!key.startsWith(`${ref.docId}:`) || !hasThread(thread)) continue;
        const target = refMap.get(key.slice(ref.docId.length + 1));
        if (target && onPage(copy, target)) writeThread(copy, target, thread, docOptions.author ?? "");
      }
    }
    if (settings.flattenAnnots) flattened += flattenAnnotations(copy);
    places.set(ref.id, { page: copy, matrix: spaceMatrix(copy, size.rotate), height: displaySize(size, 0).height, rotate: size.rotate });
    if (areas.length) redactAreas.set(ref.id, areas);
    // Cropping last: annotations are placed on the whole page.
    if (ref.crop) applyCrop(copy, size.rotate, ref.crop, displaySize(size, 0).height);
    // Printing some pages: each keeps the number it has in the whole document.
    const at = docOptions.numbering?.positions[i] ?? i;
    const facts = settings.header ? pageFacts(settings.header, at, docOptions.numbering?.total ?? pages.length, date, fileName) : null;
    if (facts || decorFonts.watermark || decorFonts.bates) {
      const seen = pageView(size, ref.rotation, ref.crop).seen;
      drawDecor(copy, size.rotate + ref.rotation, seen.width, seen.height, settings, facts, decorFonts, at);
    }
    pageRefs.set(ref.id, copy.ref);
  }

  // The file's own links: those to a page lead to where it is now; then Pliego's links.
  const firstOf = new Map<string, PDFRef>();
  for (const p of pages) if (!firstOf.has(`${p.docId}:${p.index}`)) firstOf.set(`${p.docId}:${p.index}`, pageRefs.get(p.id)!);
  for (const w of written) {
    const docId = w.key.slice(0, w.key.lastIndexOf(":"));
    settleLinks(w.page, fileLinks.get(w.key) ?? [], w.drop, (i) => firstOf.get(`${docId}:${i}`) ?? null);
  }
  for (const job of linkJobs) {
    if (job.url) addLink(job.page, job.rect, { url: job.url });
    else if (job.to && pageRefs.has(job.to)) addLink(job.page, job.rect, { page: pageRefs.get(job.to)! });
  }

  writeOutline(out, settings.bookmarks, pageRefs);

  // Files attached to the document: those of the files used, or the list as changed in Pliego.
  // Hidden data taken out takes them out too.
  if (!settings.cleanup?.attachments) {
    const list =
      settings.attachments ??
      mergeAttachments(await Promise.all([...new Set(pages.map((p) => p.docId))].map(async (id) => readAttachments(await docs[id].lib).filter((x) => x.page === undefined))));
    await writeAttachments(out, list);
  }

  dropFields(out, fieldsGone);
  if (!form.flatten || flattenFailed) rebuildForm(out, [...sources.values()].filter(hasForm));
  // Fields designed in Pliego; any under a redaction leaves with what it covered.
  const defs = design.defs.filter((d) => !touchesAny(d.box, redactAreas.get(d.pageId) ?? []));
  if (defs.length) await writeFields(out, defs, places, form.fields, { flatten: form.flatten && !flattenFailed });
  else calcOrder(out);

  const meta = settings.meta;
  const title = meta.title.trim() || (settings.cleanup?.meta ? "" : fileName);
  // An accessible file is announced by its title, not its file name.
  if (title) out.setTitle(title, { showInWindowTitleBar: !!meta.title.trim() || !!settings.access });
  if (meta.author.trim()) out.setAuthor(meta.author.trim());
  if (meta.subject.trim()) out.setSubject(meta.subject.trim());
  const keywords = meta.keywords.split(/[,;]/).map((k) => k.trim()).filter(Boolean);
  if (keywords.length) out.setKeywords(keywords);
  out.setProducer("Pliego");
  out.setCreator("Pliego");
  if (settings.cleanup?.meta) {
    const info = out.context.lookup(out.context.trailerInfo.Info);
    if (info instanceof PDFDict) for (const k of ["CreationDate", "ModDate", "Creator"]) info.delete(PDFName.of(k));
  }
  // Fonts and images are written when flushed. Then whatever nothing points to any more (the old
  // content of edited or redacted pages) is dropped, so it is not in the file.
  // Signing needs node-forge: loaded only when a file is signed.
  const sig = sign ? await import("../security/signature") : null;
  if (sign && sig) sig.addSignatureField(out, { signer: sign.signer, reason: sign.reason, location: sign.location, widget: signWidget, date: signDate });
  await out.flush();
  // Tagged once everything is on the pages, and before pictures are made lighter (their key is what they are).
  const tagged = settings.access ? tagDocument(out, { alts: settings.access.alts, lang: settings.access.lang }) : undefined;
  if (tagged) {
    // A screen reader needs the letters' shapes to know them: standard fonts the file only names go inside.
    const { missing } = await embedStandardFonts(out, bundledFont);
    tagged.conforms = !missing.length && !tagged.figuresWithoutAlt && !!title;
  }
  // The page numbers readers show: those of the whole document, for the pages taken.
  if (settings.labels?.length) {
    const all = labelsFor(settings.labels, docOptions.numbering?.total ?? pages.length);
    writeLabels(out, pages.map((_, i) => all[docOptions.numbering?.positions[i] ?? i] ?? String(i + 1)));
  }
  if (settings.background) await drawBackground(out, settings.background);
  // Grey after the background, so it is grey too; with the codec, photos are made grey as well.
  if (settings.grayscale) await toGrayscale(out, docOptions.grayJpeg ?? (typeof OffscreenCanvas === "undefined" ? undefined : canvasGrayJpeg));
  // Another paper size last of all the drawing: headers and stamps shrink with the page they are on.
  if (settings.paper) fitToSheet(out, settings.paper);
  dropUnreachable(out);
  const optimized = settings.optimize ? await optimize(out, settings.optimize, docOptions.codec ?? (async () => null)) : undefined;
  // PDF/A last, on the finished file: a password cannot go with it.
  const pdfa =
    settings.pdfa && !settings.security
      ? await makePdfA(out, { title: title, author: meta.author.trim(), subject: meta.subject.trim(), keywords, date: docOptions.now ?? new Date(), ua: tagged?.conforms }, bundledFont)
      : undefined;
  // An accessible file says so in its metadata (PDF/A writes its own, saying both).
  if (tagged?.conforms && !pdfa?.part) {
    const xml = new TextEncoder().encode(xmpPacket({ title, author: meta.author.trim(), subject: meta.subject.trim(), keywords, date: docOptions.now ?? new Date(), ua: true }, null));
    out.catalog.set(PDFName.of("Metadata"), out.context.register(out.context.stream(xml, { Type: "Metadata", Subtype: "XML", Length: xml.length })));
  }
  // What PDF/A took out (annotations, scripts) must not stay in the file unreferenced.
  if (pdfa) dropUnreachable(out);
  const result = {
    ...(optimized ? { optimized } : {}),
    fontFallback,
    flattenFailed,
    ...(redacted.pages ? { redacted } : {}),
    ...(signaturesDropped ? { signaturesDropped } : {}),
    ...(flattened ? { flattened } : {}),
    ...(pdfa ? { pdfa } : {}),
    ...(tagged ? { tagged } : {}),
  };
  if (settings.security) await encryptDocument(out, settings.security);
  // Encrypted or signed, every object stands on its own (the signature's place is found by its bytes).
  const plain = !settings.security && !sign;
  const bytes = await out.save(plain ? {} : { useObjectStreams: false, updateFieldAppearances: false });
  return { ...result, bytes: sign && sig ? sig.fillSignature(bytes, sign.signer, signDate) : bytes };
}

type Cover = Box & { color: string };

/**
 * Takes the page's own text out where replacements stand in for it. Lines whose text cannot be
 * taken out cleanly (drawn inside a form, or sharing an operator with other text) are covered instead.
 */
function takeOutReplaced(page: PDFPage, anns: Ann[], rotate: number): Cover[] {
  const lines = anns.flatMap((a) => (a.kind === "text" && a.replace ? a.replace.lines.map((l) => ({ l, bg: a.replace!.bg })) : []));
  if (!lines.length) return [];
  let found: boolean[];
  try {
    found = eraseText(page, rotate, lines.map(({ l }) => l));
  } catch {
    found = lines.map(() => false);
  }
  return lines.filter((_, i) => !found[i]).map(({ l, bg }) => ({ ...coverBox(l), color: bg }));
}

type Loaders = {
  getFont: (a: TextAnn) => Promise<PDFFont>;
  getOcrFont: () => Promise<PDFFont>;
  getImage: (src: string, mime: string) => Promise<PDFImage>;
};

function hex(c: string) {
  const n = parseInt(c.slice(1), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

/**
 * Annotations are stored in page space (the page as seen with its own /Rotate, origin top-left).
 * One transformation maps that space, with y pointing up, onto the page's PDF coordinates,
 * so every annotation is drawn with plain coordinates whatever the page's rotation.
 */
async function drawAnnotations(
  page: PDFPage,
  anns: Ann[],
  rotate: number,
  size: { width: number; height: number },
  load: Loaders,
  covers: Cover[] = [],
  hidden: TextLine[] = [],
  noteRefs?: Map<string, PDFRef>,
) {
  const matrix = spaceMatrix(page, rotate);
  const H = size.height;
  const Y = (y: number) => H - y;

  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...matrix));

  if (hidden.length) {
    const font = await load.getOcrFont();
    const key = page.node.newFontDictionary(font.name, font.ref);
    const chars = new Set(font.getCharacterSet());
    for (const l of hidden) {
      const text = [...l.text].map((ch) => (chars.has(ch.codePointAt(0)!) ? ch : "?")).join("");
      const natural = font.widthOfTextAtSize(text, l.size);
      if (!natural) continue;
      // Stretched to the width the words take on the scan, so selecting text follows the image.
      const squeeze = Math.max(10, Math.min(1000, ((l.x1 - l.x0) / natural) * 100));
      // Inside q/Q: the invisible rendering mode is graphics state and would hide the text drawn after it.
      page.pushOperators(
        pushGraphicsState(),
        beginText(),
        setFontAndSize(key, l.size),
        setTextRenderingMode(TextRenderingMode.Invisible),
        setCharacterSqueeze(squeeze),
        setTextMatrix(1, 0, 0, 1, l.x0, Y(l.y)),
        showText(font.encodeText(text)),
        endText(),
        popGraphicsState(),
      );
    }
  }

  for (const c of covers) page.drawRectangle({ x: c.x, y: Y(c.y + c.h), width: c.w, height: c.h, color: hex(c.color) });

  // Highlights first, under everything else, as on screen.
  // Redaction boxes last, over everything.
  const ordered = [
    ...anns.filter((a) => a.kind === "highlight"),
    ...anns.filter((a) => a.kind !== "highlight" && a.kind !== "redact"),
    ...anns.filter((a) => a.kind === "redact"),
  ];

  for (const a of ordered) {
    switch (a.kind) {
      case "highlight":
        for (const r of a.rects ?? [a])
          page.drawRectangle({ x: r.x, y: Y(r.y + r.h), width: r.w, height: r.h, color: hex(a.color), blendMode: BlendMode.Multiply });
        break;
      case "rect": {
        const inset = a.fill ? 0 : a.width / 2;
        page.drawRectangle({
          x: a.x + inset,
          y: Y(a.y + a.h) + inset,
          width: Math.max(0, a.w - inset * 2),
          height: Math.max(0, a.h - inset * 2),
          ...(a.fill ? { color: hex(a.color) } : { borderColor: hex(a.color), borderWidth: a.width }),
        });
        break;
      }
      case "ellipse": {
        const inset = a.fill ? 0 : a.width / 2;
        page.drawEllipse({
          x: a.x + a.w / 2,
          y: Y(a.y + a.h / 2),
          xScale: Math.max(0, a.w / 2 - inset),
          yScale: Math.max(0, a.h / 2 - inset),
          ...(a.fill ? { color: hex(a.color) } : { borderColor: hex(a.color), borderWidth: a.width }),
        });
        break;
      }
      case "arrow":
      case "line":
        page.drawLine({
          start: { x: a.x1, y: Y(a.y1) },
          end: { x: a.x2, y: Y(a.y2) },
          thickness: a.width,
          color: hex(a.color),
          lineCap: LineCapStyle.Round,
        });
        if (a.kind === "arrow") page.drawSvgPath(arrowHead(a.x1, a.y1, a.x2, a.y2, a.width), { x: 0, y: H, color: hex(a.color) });
        break;
      case "ink":
        for (const p of a.paths) {
          page.drawSvgPath(smoothPath(p), {
            x: 0,
            y: H,
            borderColor: hex(a.color),
            borderWidth: a.width,
            borderLineCap: LineCapStyle.Round,
          });
        }
        break;
      case "image": {
        const img = await load.getImage(a.src, a.mime);
        page.drawImage(img, { x: a.x, y: Y(a.y + a.h), width: a.w, height: a.h });
        break;
      }
      case "redact":
        for (const r of a.rects ?? [a]) page.drawRectangle({ x: r.x, y: Y(r.y + r.h), width: r.w, height: r.h, color: hex(a.color) });
        break;
      case "underline":
      case "strike":
        for (const r of a.rects ?? [a]) {
          const l = markLine(r, a.dir, a.kind === "underline" ? UNDERLINE_AT : STRIKE_AT);
          page.drawLine({ start: { x: l.x1, y: Y(l.y1) }, end: { x: l.x2, y: Y(l.y2) }, thickness: l.thickness, color: hex(a.color) });
        }
        break;
      case "stamp": {
        const l = stampLayout(a);
        const font = await load.getFont({ font: "sans", bold: true, italic: false } as TextAnn);
        const chars = new Set(font.getCharacterSet());
        const safe = (t: string) => [...t].map((ch) => (chars.has(ch.codePointAt(0)!) ? ch : "?")).join("");
        const color = hex(a.color);
        page.drawSvgPath(stampFrame(a), { x: 0, y: H, borderColor: color, borderWidth: l.border, borderOpacity: STAMP_OPACITY });
        const centred = (t: string, size: number, baseline: number) => {
          const text = safe(t);
          page.drawText(text, {
            x: a.x + (a.w - font.widthOfTextAtSize(text, size)) / 2,
            y: Y(a.y + baseline),
            size,
            font,
            color,
            opacity: STAMP_OPACITY,
          });
        };
        centred(a.label.toUpperCase(), l.label, l.labelBaseline);
        if (a.date) centred(a.date, l.date, l.dateBaseline);
        break;
      }
      case "note":
        noteRefs?.set(a.id, addNote(page, a, (x, y) => apply(matrix, x, Y(y))));
        break;
      case "polygon":
      case "polyline":
      case "cloud": {
        if (a.points.length < 2) break;
        const closed = a.kind !== "polyline";
        const d = a.kind === "cloud" && a.points.length > 2 ? cloudPath(a.points, cloudBump(a.width)) : polyPath(a.points, closed);
        const filled = a.fill && closed;
        page.drawSvgPath(d, {
          x: 0,
          y: H,
          ...(filled ? { color: hex(a.color), opacity: 0.35 } : {}),
          borderColor: hex(a.color),
          borderWidth: a.width,
          borderLineCap: LineCapStyle.Round,
        });
        break;
      }
      case "measure": {
        if (a.points.length < 2) break;
        const area = a.mode === "area";
        page.drawSvgPath(polyPath(a.points, area), {
          x: 0,
          y: H,
          ...(area ? { color: hex(a.color), opacity: 0.15 } : {}),
          borderColor: hex(a.color),
          borderWidth: a.width,
          borderLineCap: LineCapStyle.Round,
        });
        if (a.mode === "distance") page.drawSvgPath(endTicks(a.points, Math.max(4, a.width * 3)), { x: 0, y: H, borderColor: hex(a.color), borderWidth: a.width });
        const font = await load.getFont({ font: "sans", bold: true, italic: false } as TextAnn);
        const chars = new Set(font.getCharacterSet());
        const text = [...measureLabel(a.mode, a.points, a.scale)].map((ch) => (chars.has(ch.codePointAt(0)!) ? ch : "?")).join("");
        const size = measureSize(a);
        const at = labelAt(a.mode, a.points);
        const lift = area ? 0 : size * 1.5 * 0.75;
        const rad = (at.angle * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const cx = at.x + sin * lift;
        const cy = at.y - cos * lift;
        // Turned with the line: a point (dx, dy) from the label's centre, on the page (y down).
        const turn = (dx: number, dy: number) => [cx + dx * cos - dy * sin, cy + dx * sin + dy * cos];
        const tw = font.widthOfTextAtSize(text, size);
        const bw = text.length * size * 0.56 + 8;
        const bh = size * 1.5;
        const corners = [turn(-bw / 2, -bh / 2), turn(bw / 2, -bh / 2), turn(bw / 2, bh / 2), turn(-bw / 2, bh / 2)];
        page.drawSvgPath(polyPath(corners, true), { x: 0, y: H, color: rgb(1, 1, 1), opacity: 0.9, borderColor: hex(a.color), borderWidth: 0.75 });
        const [ox, oy] = turn(-tw / 2, size * 0.36);
        page.drawText(text, { x: ox, y: Y(oy), size, font, color: hex(a.color), rotate: degrees(-at.angle) });
        break;
      }
      case "callout": {
        const font = await load.getFont({ font: "sans", bold: false, italic: false } as TextAnn);
        const chars = new Set(font.getCharacterSet());
        const inner = calloutText(a);
        const safe = [...a.text].map((ch) => (ch === "\n" || chars.has(ch.codePointAt(0)!) ? ch : "?")).join("");
        const lines = wrapText(safe, inner.w, (t) => font.widthOfTextAtSize(t, a.size));
        const base = baselines(inner, lines.length);
        const h = lines.length * a.size * LINE_HEIGHT + CALLOUT_PAD * 2;
        const knee = calloutKnee({ x: a.x, y: a.y, w: a.w, h }, a.tip);
        const color = hex(a.color);
        page.drawLine({ start: { x: a.tip[0], y: Y(a.tip[1]) }, end: { x: knee[0], y: Y(knee[1]) }, thickness: 1.25, color });
        page.drawCircle({ x: a.tip[0], y: Y(a.tip[1]), size: 2, color });
        page.drawRectangle({ x: a.x, y: Y(a.y + h), width: a.w, height: h, color: rgb(1, 1, 1), borderColor: color, borderWidth: 1.25 });
        lines.forEach((line, i) => {
          if (line) page.drawText(line, { x: inner.x, y: Y(inner.y + base[i]), size: a.size, font, color: hex(CALLOUT_INK) });
        });
        break;
      }
      case "text": {
        const font = await load.getFont(a);
        const chars = new Set(font.getCharacterSet());
        const safe = [...a.text].map((ch) => (ch === "\n" || chars.has(ch.codePointAt(0)!) ? ch : "?")).join("");
        const measure = (s: string) => font.widthOfTextAtSize(s, a.size);
        const lines = wrapText(safe, a.w, measure);
        const base = baselines(a, lines.length);
        lines.forEach((line, i) => {
          if (!line) return;
          page.drawText(line, { x: a.x, y: Y(a.y + base[i]), size: a.size, font, color: hex(a.color) });
        });
        break;
      }
    }
  }

  page.pushOperators(popGraphicsState());
}

const STAMP_OPACITY = 0.92;

type Matrix = [number, number, number, number, number, number];

/**
 * The matrix that takes a page as seen (y up, origin at the bottom-left of what shows) onto its PDF
 * coordinates, for a page shown turned by `rotate` degrees: drawing in it lands where it shows.
 */
function spaceMatrix(page: PDFPage, rotate: number): Matrix {
  const box = page.getCropBox();
  const x0 = box.x;
  const y0 = box.y;
  const x1 = box.x + box.width;
  const y1 = box.y + box.height;
  switch (((rotate % 360) + 360) % 360) {
    case 90:
      return [0, 1, -1, 0, x1, y0];
    case 180:
      return [-1, 0, 0, -1, x1, y1];
    case 270:
      return [0, -1, 1, 0, x0, y1];
    default:
      return [1, 0, 0, 1, x0, y0];
  }
}

/** Keeps only the cropped part of a page: its crop box becomes that part, in PDF coordinates. */
function applyCrop(page: PDFPage, rotate: number, crop: Box, H: number) {
  const m = spaceMatrix(page, rotate);
  const corners = [
    apply(m, crop.x, H - crop.y),
    apply(m, crop.x + crop.w, H - crop.y - crop.h),
  ];
  const x = Math.min(corners[0][0], corners[1][0]);
  const y = Math.min(corners[0][1], corners[1][1]);
  const w = Math.abs(corners[0][0] - corners[1][0]);
  const h = Math.abs(corners[0][1] - corners[1][1]);
  page.setCropBox(x, y, w, h);
  // Other boxes may not stick out of the crop, or some readers show the cut-off part again.
  for (const name of ["TrimBox", "BleedBox", "ArtBox"]) page.node.delete(PDFName.of(name));
}

type DecorFonts = { header?: PDFFont; watermark?: PDFFont; bates?: PDFFont };

/** Header, footer and watermark, drawn on the page as seen (after any crop and turn). */
function drawDecor(page: PDFPage, rotate: number, W: number, H: number, settings: DocSettings, facts: PageFacts | null, fonts: DecorFonts, index: number) {
  // Marked as decoration: a screen reader skips it, the way a reader skips a running head.
  page.pushOperators(pushGraphicsState(), beginMarkedContent("Artifact"), concatTransformationMatrix(...spaceMatrix(page, rotate)));
  const wm = settings.watermark && fonts.watermark ? settings.watermark : null;
  if (wm) {
    const font = fonts.watermark!;
    const layout = watermarkLayout(wm, W, H, (t, s) => font.widthOfTextAtSize(safeText(font, t), s));
    if (layout) {
      const rad = (layout.angle * Math.PI) / 180;
      // The text starts half its width back from the centre and a little below it, both along its own direction.
      const dx = -layout.width / 2;
      const dy = -layout.size * 0.36;
      const cx = layout.cx;
      const cy = H - layout.cy;
      page.drawText(safeText(font, layout.text), {
        x: cx + dx * Math.cos(rad) - dy * Math.sin(rad),
        y: cy + dx * Math.sin(rad) + dy * Math.cos(rad),
        size: layout.size,
        font,
        color: hex(wm.color),
        opacity: wm.opacity,
        rotate: degrees(layout.angle),
      });
    }
  }
  const header = settings.header;
  if (header && facts && fonts.header) {
    const font = fonts.header;
    for (const l of headerLines(header, facts, W, H, (t, s) => font.widthOfTextAtSize(safeText(font, t), s))) {
      page.drawText(safeText(font, l.text), { x: l.x, y: H - l.y, size: l.size, font, color: hex(header.color) });
    }
  }
  const bates = settings.bates;
  if (bates && fonts.bates) {
    const font = fonts.bates;
    const l = batesLine(bates, index, W, H, (t, s) => font.widthOfTextAtSize(safeText(font, t), s));
    if (l) page.drawText(safeText(font, l.text), { x: l.x, y: H - l.y, size: l.size, font, color: hex(bates.color) });
  }
  page.pushOperators(endMarkedContent(), popGraphicsState());
}

/** Characters the font lacks become "?", rather than breaking the file. */
function safeText(font: PDFFont, text: string) {
  const chars = new Set(font.getCharacterSet());
  return [...text].map((ch) => (chars.has(ch.codePointAt(0)!) ? ch : "?")).join("");
}

/**
 * The bookmarks as the PDF's outline. Levels deeper than the one before plus one are pulled up,
 * so every entry has a parent; entries of pages that are gone are left out.
 */
function writeOutline(out: PDFDocument, bookmarks: Bookmark[], refs: Map<string, PDFRef>) {
  const list = bookmarks.filter((b) => refs.has(b.pageId) && b.title.trim());
  if (!list.length) return;
  const ctx = out.context;
  type Node = { b: Bookmark; ref: PDFRef; dict: PDFDict; children: Node[] };
  const root = { ref: ctx.nextRef(), children: [] as Node[] };
  const stack: Array<{ level: number; children: Node[]; ref: PDFRef }> = [{ level: -1, children: root.children, ref: root.ref }];
  for (const b of list) {
    while (stack.length > 1 && stack.at(-1)!.level >= b.level) stack.pop();
    const parent = stack.at(-1)!;
    const node: Node = { b, ref: ctx.nextRef(), dict: ctx.obj({}), children: [] };
    node.dict.set(PDFName.of("Title"), PDFHexString.fromText(b.title.trim()));
    node.dict.set(PDFName.of("Parent"), parent.ref);
    node.dict.set(PDFName.of("Dest"), ctx.obj([refs.get(b.pageId)!, PDFName.of("Fit")]));
    parent.children.push(node);
    stack.push({ level: Math.min(b.level, parent.level + 1), children: node.children, ref: node.ref });
  }
  const count = (nodes: Node[]): number => nodes.reduce((n, x) => n + 1 + count(x.children), 0);
  const link = (nodes: Node[]) => {
    nodes.forEach((n, i) => {
      if (i > 0) n.dict.set(PDFName.of("Prev"), nodes[i - 1].ref);
      if (i < nodes.length - 1) n.dict.set(PDFName.of("Next"), nodes[i + 1].ref);
      if (n.children.length) {
        n.dict.set(PDFName.of("First"), n.children[0].ref);
        n.dict.set(PDFName.of("Last"), n.children.at(-1)!.ref);
        // Positive: open, showing all of its entries.
        n.dict.set(PDFName.of("Count"), PDFNumber.of(count(n.children)));
        link(n.children);
      }
      ctx.assign(n.ref, n.dict);
    });
  };
  link(root.children);
  ctx.assign(
    root.ref,
    ctx.obj({ Type: "Outlines", First: root.children[0].ref, Last: root.children.at(-1)!.ref, Count: count(root.children) }),
  );
  out.catalog.set(PDFName.of("Outlines"), root.ref);
  out.catalog.set(PDFName.of("PageMode"), PDFName.of("UseOutlines"));
}

function apply([a, b, c, d, e, f]: Matrix, x: number, y: number): [number, number] {
  return [a * x + c * y + e, b * x + d * y + f];
}

/** Two digits for PDF dates. */
const two = (n: number) => String(n).padStart(2, "0");

/** A date as PDFs write it: D:YYYYMMDDHHmmSSZ. */
export function pdfDate(iso: string) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return undefined;
  return `D:${d.getUTCFullYear()}${two(d.getUTCMonth() + 1)}${two(d.getUTCDate())}${two(d.getUTCHours())}${two(d.getUTCMinutes())}${two(d.getUTCSeconds())}Z`;
}

/**
 * A note becomes a real PDF comment (a /Text annotation): other readers list it with their comments
 * and open its text in a pop-up. It carries the icon drawn on screen, upright on the page as seen.
 */
function addNote(page: PDFPage, a: NoteAnn, toPdf: (x: number, y: number) => [number, number]): PDFRef {
  const ctx = page.doc.context;
  const corners = [
    toPdf(a.x, a.y),
    toPdf(a.x + NOTE_SIZE, a.y),
    toPdf(a.x, a.y + NOTE_SIZE),
    toPdf(a.x + NOTE_SIZE, a.y + NOTE_SIZE),
  ];
  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  const rect = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  // The rotation that takes the icon from page space (as seen) to the PDF page: its direction vectors.
  const [ox, oy] = toPdf(0, 0);
  const [rx, ry] = toPdf(1, 0);
  const [dx, dy] = toPdf(0, -1);
  const matrix = [rx - ox, ry - oy, dx - ox, dy - oy, 0, 0];

  const n = parseInt(a.color.slice(1), 16);
  const fill = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => (v / 255).toFixed(3)).join(" ");
  // The same sheet with a folded corner and three lines as on screen, in a 20 × 20 box with y up.
  const icon = [
    `${fill} rg`,
    "3 17.5 m 17 17.5 l 18 17.5 18 16.5 18 16.5 c 18 7 l 13 2 l 3 2 l 2 2 2 3 2 3 c 2 16.5 l 2 17.5 3 17.5 3 17.5 c f",
    "0.4 0.4 0.4 RG 1 w",
    "13 2 m 13 6 l 13 6.5 13.5 7 14 7 c 18 7 l S",
    "0.3 0.3 0.3 RG 1.2 w 1 J",
    "5.5 13 m 14.5 13 l S 5.5 10 m 14.5 10 l S 5.5 7 m 10.5 7 l S",
  ].join("\n");
  const ap = ctx.register(
    ctx.stream(icon, {
      Type: "XObject",
      Subtype: "Form",
      BBox: [0, 0, 20, 20],
      Matrix: matrix,
      Resources: {},
    }),
  );
  const dict = ctx.obj({
    Type: "Annot",
    Subtype: "Text",
    Rect: rect,
    Name: "Comment",
    // Printed with the page.
    F: 4,
    C: [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255),
    AP: { N: ap },
    Open: false,
  });
  dict.set(PDFName.of("Contents"), PDFHexString.fromText(a.text));
  if (a.author) dict.set(PDFName.of("T"), PDFHexString.fromText(a.author));
  const when = pdfDate(a.date);
  if (when) dict.set(PDFName.of("M"), PDFString.of(when));
  if (a.quote) dict.set(PDFName.of("Subj"), PDFHexString.fromText(a.quote));
  // Its name, which answers and exported comments (XFDF) refer to.
  dict.set(PDFName.of("NM"), PDFHexString.fromText(a.id));
  const ref = ctx.register(dict);
  page.node.addAnnot(ref);
  return ref;
}

/**
 * Text marked here is drawn into the page; when it has a conversation, readers also need a comment to hang
 * it on: a mark annotation over the same words that draws nothing (the page already shows the mark).
 */
function markRecord(page: PDFPage, a: MarkerAnn, rotate: number, H: number): PDFRef {
  const ctx = page.doc.context;
  const m = spaceMatrix(page, rotate);
  const toPdf = (x: number, y: number) => apply(m, x, H - y);
  const quads: number[] = [];
  const xs: number[] = [];
  const ys: number[] = [];
  for (const r of a.rects ?? [a]) {
    // Top left, top right, bottom left, bottom right: the order readers expect.
    for (const [x, y] of [
      [r.x, r.y],
      [r.x + r.w, r.y],
      [r.x, r.y + r.h],
      [r.x + r.w, r.y + r.h],
    ]) {
      const p = toPdf(x, y);
      quads.push(p[0], p[1]);
      xs.push(p[0]);
      ys.push(p[1]);
    }
  }
  const n = parseInt(a.color.slice(1), 16);
  const dict = ctx.obj({
    Type: "Annot",
    Subtype: a.kind === "highlight" ? "Highlight" : a.kind === "underline" ? "Underline" : "StrikeOut",
    Rect: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
    QuadPoints: quads,
    C: [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255),
    F: 4,
    P: page.ref,
    AP: { N: blankAppearance(ctx) },
  });
  return addRecord(page, dict, a, a.comment?.text || a.text);
}

/** Who wrote a comment kept as a record, what it says and when: the record's title, contents and date. */
function addRecord(page: PDFPage, dict: PDFDict, a: Ann, text: string | undefined): PDFRef {
  const ctx = page.doc.context;
  dict.set(PDFName.of("NM"), PDFHexString.fromText(a.id));
  if (text) dict.set(PDFName.of("Contents"), PDFHexString.fromText(text));
  const who = a.comment?.author || a.review?.author || a.replies?.[0]?.author;
  if (who) dict.set(PDFName.of("T"), PDFHexString.fromText(who));
  const when = pdfDate(a.comment?.date || a.replies?.[0]?.date || a.review?.date || new Date().toISOString());
  if (when) dict.set(PDFName.of("M"), PDFString.of(when));
  const ref = ctx.register(dict);
  page.node.addAnnot(ref);
  return ref;
}

/**
 * A shape, line or drawing with words or a conversation, drawn into the page: an annotation over the same
 * place that draws nothing keeps what was said, so readers list it with the comments.
 */
function shapeRecord(page: PDFPage, a: Ann, rotate: number, H: number): PDFRef {
  const ctx = page.doc.context;
  const m = spaceMatrix(page, rotate);
  const b = bbox(a);
  const pts = [
    [b.x, b.y],
    [b.x + b.w, b.y],
    [b.x, b.y + b.h],
    [b.x + b.w, b.y + b.h],
  ].map(([x, y]) => apply(m, x, H - y));
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const color = "color" in a ? parseInt(a.color.slice(1), 16) : 0;
  const dict = ctx.obj({
    Type: "Annot",
    Subtype: a.kind === "ellipse" ? "Circle" : a.kind === "stamp" ? "Stamp" : a.kind === "text" || a.kind === "callout" ? "FreeText" : "Square",
    Rect: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
    C: [(color >> 16) & 255, (color >> 8) & 255, color & 255].map((v) => v / 255),
    F: 4,
    P: page.ref,
    AP: { N: blankAppearance(ctx) },
  });
  if (a.kind === "text" || a.kind === "callout") dict.set(PDFName.of("DA"), PDFString.of("/Helv 12 Tf 0 g"));
  const words = a.comment?.text || (a.kind === "text" || a.kind === "callout" ? a.text : a.kind === "stamp" ? a.label : undefined);
  return addRecord(page, dict, a, words);
}

export function stripExt(name: string) {
  return name.replace(/\.pdf$/i, "");
}

export function downloadBytes(bytes: Uint8Array, filename: string, type = "application/pdf") {
  const blob = new Blob([bytes as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

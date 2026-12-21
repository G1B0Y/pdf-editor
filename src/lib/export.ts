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
import { NOTE_SIZE, type Ann, type Box, type NoteAnn, type TextAnn } from "../annotations/types";
import { EMPTY_SETTINGS, type Bookmark, type DocSettings } from "../pages/types";
import { headerLines, pageFacts, todayLabel, watermarkLayout, type PageFacts } from "../pages/decor";
import { pageView } from "../pages/geometry";
import { eraseText } from "../textedit/pdfPage";
import { filledSource, hasForm, rebuildForm } from "../forms/fill";
import type { Fields, Ocr } from "../store";
import type { TextLine } from "../textedit/lines";
import { displaySize } from "./pdf";
import { STRIKE_AT, UNDERLINE_AT, arrowHead, coverBox, markLine, smoothPath } from "../annotations/geometry";
import { stampFrame, stampLayout } from "../annotations/stamps";
import { fontBytes } from "../annotations/fonts";
import { baselines, wrapText } from "../annotations/text";

export type BuildResult = { bytes: Uint8Array; fontFallback: boolean; flattenFailed: boolean };

export type FormOptions = { fields: Fields; flatten: boolean; ocr?: Ocr };

/** The document-wide parts: header and footer, watermark, bookmarks, properties. */
export type DocOptions = { settings: DocSettings; date?: string };

/** Builds a new PDF from the pages in their current order and rotation, with their annotations drawn in. */
export async function buildPdf(
  pages: PageRef[],
  docs: Record<string, SourceDoc>,
  anns: Ann[] = [],
  form: FormOptions = { fields: {}, flatten: false },
  docOptions: DocOptions = { settings: EMPTY_SETTINGS },
): Promise<BuildResult> {
  const settings = docOptions.settings;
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
  let flattenFailed = false;
  const copies = new Map<string, PDFPage[]>();
  for (const docId of new Set(pages.map((p) => p.docId))) {
    const filled = await filledSource(docs[docId], form.fields, form.flatten);
    if (filled.flattenFailed) flattenFailed = true;
    sources.set(docId, filled.pdf);
    const indices = pages.filter((p) => p.docId === docId).map((p) => p.index);
    const copied = await out.copyPages(filled.pdf, indices);
    copies.set(docId, copied);
  }
  const taken = new Map<string, number>();
  const pageRefs = new Map<string, PDFRef>();
  const first = pages[0] && docs[pages[0].docId];
  const fileName = first ? stripExt(first.name) : "";
  const date = docOptions.date ?? todayLabel();
  const decorFonts: DecorFonts = {};
  if (settings.header) decorFonts.header = await getFont({ font: settings.header.font, bold: false, italic: false } as TextAnn);
  if (settings.watermark?.text.trim()) decorFonts.watermark = await getFont({ font: "sans", bold: true, italic: false } as TextAnn);

  for (const [i, ref] of pages.entries()) {
    const n = taken.get(ref.docId) ?? 0;
    taken.set(ref.docId, n + 1);
    const copy = copies.get(ref.docId)![n];
    const size = docs[ref.docId].sizes[ref.index];
    copy.setRotation(degrees((size.rotate + ref.rotation) % 360));
    out.addPage(copy);

    const list = byPage.get(ref.id) ?? [];
    // Text read by OCR goes in invisible, under the scan, so the PDF can be searched and copied.
    // Lines replaced by an edit are left out: the new text is there instead.
    const replaced = new Set(list.flatMap((a) => (a.kind === "text" && a.replace ? a.replace.lines.map((l) => l.id) : [])));
    const hidden = (form.ocr?.[`${ref.docId}:${ref.index}`] ?? []).filter((l) => !replaced.has(l.id));
    if (list.length || hidden.length) {
      const covers = takeOutReplaced(copy, list, size.rotate);
      await drawAnnotations(copy, list, size.rotate, displaySize(size, 0), { getFont, getImage, getOcrFont }, covers, hidden);
    }
    // Cropping last: annotations are placed on the whole page.
    if (ref.crop) applyCrop(copy, size.rotate, ref.crop, displaySize(size, 0).height);
    const facts = settings.header ? pageFacts(settings.header, i, pages.length, date, fileName) : null;
    if (facts || decorFonts.watermark) {
      const seen = pageView(size, ref.rotation, ref.crop).seen;
      drawDecor(copy, size.rotate + ref.rotation, seen.width, seen.height, settings, facts, decorFonts);
    }
    pageRefs.set(ref.id, copy.ref);
  }

  writeOutline(out, settings.bookmarks, pageRefs);

  if (!form.flatten || flattenFailed) rebuildForm(out, [...sources.values()].filter(hasForm));

  const meta = settings.meta;
  const title = meta.title.trim() || fileName;
  if (title) out.setTitle(title, { showInWindowTitleBar: !!meta.title.trim() });
  if (meta.author.trim()) out.setAuthor(meta.author.trim());
  if (meta.subject.trim()) out.setSubject(meta.subject.trim());
  const keywords = meta.keywords.split(/[,;]/).map((k) => k.trim()).filter(Boolean);
  if (keywords.length) out.setKeywords(keywords);
  out.setProducer("Pliego");
  out.setCreator("Pliego");
  return { bytes: await out.save(), fontFallback, flattenFailed };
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
  const ordered = [...anns.filter((a) => a.kind === "highlight"), ...anns.filter((a) => a.kind !== "highlight")];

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
        addNote(page, a, (x, y) => apply(matrix, x, Y(y)));
        break;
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

type DecorFonts = { header?: PDFFont; watermark?: PDFFont };

/** Header, footer and watermark, drawn on the page as seen (after any crop and turn). */
function drawDecor(page: PDFPage, rotate: number, W: number, H: number, settings: DocSettings, facts: PageFacts | null, fonts: DecorFonts) {
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...spaceMatrix(page, rotate)));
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
  page.pushOperators(popGraphicsState());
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
function addNote(page: PDFPage, a: NoteAnn, toPdf: (x: number, y: number) => [number, number]) {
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
  page.node.addAnnot(ctx.register(dict));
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

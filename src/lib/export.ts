import {
  BlendMode,
  LineCapStyle,
  PDFDocument,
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
import type { Ann, Box, TextAnn } from "../annotations/types";
import { eraseText } from "../textedit/pdfPage";
import { filledSource, hasForm, rebuildForm } from "../forms/fill";
import type { Fields, Ocr } from "../store";
import type { TextLine } from "../textedit/lines";
import { displaySize } from "./pdf";
import { arrowHead, coverBox, smoothPath } from "../annotations/geometry";
import { fontBytes } from "../annotations/fonts";
import { baselines, wrapText } from "../annotations/text";

export type BuildResult = { bytes: Uint8Array; fontFallback: boolean; flattenFailed: boolean };

export type FormOptions = { fields: Fields; flatten: boolean; ocr?: Ocr };

/** Builds a new PDF from the pages in their current order and rotation, with their annotations drawn in. */
export async function buildPdf(
  pages: PageRef[],
  docs: Record<string, SourceDoc>,
  anns: Ann[] = [],
  form: FormOptions = { fields: {}, flatten: false },
): Promise<BuildResult> {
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

  for (const ref of pages) {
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
  }

  if (!form.flatten || flattenFailed) rebuildForm(out, [...sources.values()].filter(hasForm));

  const first = pages[0] && docs[pages[0].docId];
  if (first) out.setTitle(stripExt(first.name));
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
  const box = page.getCropBox();
  const x0 = box.x;
  const y0 = box.y;
  const x1 = box.x + box.width;
  const y1 = box.y + box.height;
  const m: Record<number, [number, number, number, number, number, number]> = {
    0: [1, 0, 0, 1, x0, y0],
    90: [0, 1, -1, 0, x1, y0],
    180: [-1, 0, 0, -1, x1, y1],
    270: [0, -1, 1, 0, x0, y1],
  };
  const H = size.height;
  const Y = (y: number) => H - y;

  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...m[((rotate % 360) + 360) % 360]));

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

export function stripExt(name: string) {
  return name.replace(/\.pdf$/i, "");
}

export function downloadBytes(bytes: Uint8Array, filename: string) {
  const blob = new Blob([bytes as BlobPart], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

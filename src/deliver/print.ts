import * as pdfjs from "pdfjs-dist";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { PDFArray, PDFDict, PDFDocument, PDFName } from "pdf-lib";
import type { Ann } from "../annotations/types";

/**
 * Printing from Pliego: the pages are printed as the download would be (header, numbering,
 * watermark, what was typed in the form), drawn into pictures at printing resolution and handed
 * to the browser's print window. It works the same in every browser, which a PDF in a hidden
 * frame does not.
 */

export type PrintScale = "fit" | "actual";
export type Paper = "a4" | "letter" | "legal";

/** Sheet sizes in millimetres, upright. */
export const PAPERS: Record<Paper, { label: string; w: number; h: number }> = {
  a4: { label: "A4", w: 210, h: 297 },
  letter: { label: "Carta", w: 215.9, h: 279.4 },
  legal: { label: "Oficio", w: 215.9, h: 355.6 },
};

/** The paper most likely in the printer: Letter in the Americas that use it, A4 elsewhere. */
export function likelyPaper(locale: string): Paper {
  return /-(US|CA|MX|PE|CL|CO|VE|PH|GT|CR|PA|DO|PR|SV|NI|HN|BO|EC)$/i.test(locale) ? "letter" : "a4";
}

/** What Pliego adds that counts as an annotation; text written and pictures placed are part of the page. */
const MARKUP = new Set<Ann["kind"]>(["highlight", "underline", "strike", "rect", "ellipse", "arrow", "line", "ink", "note", "stamp", "polygon", "polyline", "cloud", "callout", "measure"]);
export const isMarkup = (a: Ann) => MARKUP.has(a.kind);

/** Takes the file's own annotations off its pages: form fields and links stay. */
export async function stripMarkup(bytes: Uint8Array): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  let changed = false;
  for (const page of doc.getPages()) {
    const annots = page.node.lookup(PDFName.of("Annots"));
    if (!(annots instanceof PDFArray)) continue;
    for (let i = annots.size() - 1; i >= 0; i--) {
      const a = annots.lookup(i);
      const sub = a instanceof PDFDict ? a.lookup(PDFName.of("Subtype")) : undefined;
      if (sub === PDFName.of("Widget") || sub === PDFName.of("Link")) continue;
      annots.remove(i);
      changed = true;
    }
  }
  return changed ? doc.save({ useObjectStreams: false }) : bytes;
}

/** Pixels across a picture for a page of `width` by `height` points at `dpi`, within what browsers allow. */
export function printScale(width: number, height: number, dpi: number, maxPixels = 12_000_000) {
  let scale = dpi / 72;
  const pixels = width * height * scale * scale;
  if (pixels > maxPixels) scale *= Math.sqrt(maxPixels / pixels);
  return scale;
}

export type PrintedPage = { url: string; width: number; height: number };

/** Draws a page of a PDF into a picture: as it prints (annotations marked not to print are left out). */
export async function drawPage(proxy: PDFDocumentProxy, index: number, dpi: number, mime = "image/jpeg"): Promise<PrintedPage> {
  const page = await proxy.getPage(index + 1);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: printScale(base.width, base.height, dpi) });
  const canvas = document.createElement("canvas");
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  const ctx = canvas.getContext("2d");
  if (ctx) {
    // Paper is white: a page with no background of its own must not print transparent (black in a JPEG).
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  await page.render({ canvas, viewport, intent: "print", annotationMode: pdfjs.AnnotationMode.ENABLE_STORAGE }).promise;
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("canvas"))), mime, 0.92));
  canvas.width = canvas.height = 0;
  return { url: URL.createObjectURL(blob), width: base.width, height: base.height };
}

const ROOT = "print-root";

/**
 * Hands pictures of the pages to the browser's print window, one page a sheet, then clears them.
 * Resolves once the print window has closed (or, where printing does not block, right away).
 */
export async function printPages(pages: PrintedPage[], scale: PrintScale, paper: Paper): Promise<void> {
  document.getElementById(ROOT)?.remove();
  const root = document.createElement("div");
  root.id = ROOT;
  root.dataset.scale = scale;
  root.setAttribute("aria-hidden", "true");
  const style = document.createElement("style");
  // Sheets keep a small margin when the page is fitted; at its real size it goes to the edge.
  // Each sheet turns the way its page does (landscape pages on landscape sheets), and has its size
  // in millimetres: browsers measure every printed page by the first one otherwise.
  const { w, h } = PAPERS[paper];
  const margin = scale === "fit" ? 6 : 0;
  style.textContent = `@page { size: ${w}mm ${h}mm; margin: ${margin}mm; } @page wide { size: ${h}mm ${w}mm; margin: ${margin}mm; }`;
  root.append(style);
  for (const p of pages) {
    const sheet = document.createElement("div");
    const wide = p.width > p.height;
    sheet.className = wide ? "print-sheet wide" : "print-sheet";
    // A hair under the printable area, so rounding never spills a sheet onto a second one.
    sheet.style.width = `${(wide ? h : w) - 2 * margin - 0.5}mm`;
    sheet.style.height = `${(wide ? w : h) - 2 * margin - 0.5}mm`;
    const img = document.createElement("img");
    img.src = p.url;
    img.alt = "";
    if (scale === "actual") {
      img.style.width = `${(p.width * 25.4) / 72}mm`;
      img.style.height = `${(p.height * 25.4) / 72}mm`;
    }
    sheet.append(img);
    root.append(sheet);
  }
  document.body.append(root);
  await Promise.all([...root.querySelectorAll("img")].map((i) => i.decode().catch(() => undefined)));
  const done = () => {
    root.remove();
    for (const p of pages) URL.revokeObjectURL(p.url);
  };
  await new Promise<void>((resolve) => {
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      window.removeEventListener("afterprint", finish);
      // A moment more: some browsers fire afterprint before the spooler has read the pictures.
      setTimeout(done, 1000);
      resolve();
    };
    window.addEventListener("afterprint", finish);
    window.print();
    // Where print() neither waits nor tells when it is over, Pliego goes on after a while; the
    // pictures stay hidden until the next print clears them.
    setTimeout(resolve, 60_000);
  });
}

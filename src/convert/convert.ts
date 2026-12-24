import * as pdfjs from "pdfjs-dist";
import { zipSync } from "fflate";
import "../lib/pdf";
import { canvasEncode } from "./codec";
import { buildDocx } from "./docx";
import { pageContent } from "./extract";
import { layoutPages, plainText, type PageContent } from "./layout";
import { findTables } from "./tables";
import { buildXlsx, type Sheet } from "./xlsx";

/** What a PDF can be turned into. */
export type Target = "docx" | "xlsx" | "png" | "jpg" | "txt";

export const TARGETS: Array<{ target: Target; label: string; hint: string }> = [
  { target: "docx", label: "Word (.docx)", hint: "Texto que se puede editar, con su letra, tamaños, colores y las imágenes. Las líneas y fondos dibujados no pasan." },
  { target: "xlsx", label: "Tablas a Excel (.xlsx)", hint: "Cada tabla en su hoja, con los números y fechas como valores que Excel puede sumar." },
  { target: "png", label: "Imágenes PNG", hint: "Una imagen por página, nítida para texto y gráficos." },
  { target: "jpg", label: "Imágenes JPG", hint: "Una imagen por página, más liviana para fotos." },
  { target: "txt", label: "Texto (.txt)", hint: "Solo el texto, línea por línea, sin formato." },
];

/** `empty`: the pages had no text at all (a scan whose text was not recognized); `noTables`: text, but no table in it. */
export type Output = { name: string; bytes: Uint8Array; type: string; empty?: boolean; noTables?: boolean; tables?: number };

/** The largest picture of a page drawn (in pixels): bigger pages are drawn at a lower resolution. */
const MAX_PIXELS = 36_000_000;

const pad = (n: number, total: number) => String(n).padStart(String(total).length, "0");

async function open(bytes: Uint8Array) {
  return pdfjs.getDocument({ data: bytes.slice(), fontExtraProperties: true, verbosity: 0 }).promise;
}

/**
 * Turns a finished PDF (annotations and form answers already drawn in) into another kind of file.
 * `base` names what comes out; `first` is the number of its first page in the document.
 */
export async function convertPdf(
  bytes: Uint8Array,
  target: Target,
  opts: { base: string; title: string; dpi: number; first: number; progress: (done: number, total: number) => void },
): Promise<Output> {
  const pdf = await open(bytes);
  try {
    const total = pdf.numPages;
    if (target === "png" || target === "jpg") {
      const files: Array<{ name: string; bytes: Uint8Array }> = [];
      for (let i = 1; i <= total; i++) {
        opts.progress(i - 1, total);
        const page = await pdf.getPage(i);
        const base = page.getViewport({ scale: 1 });
        let scale = opts.dpi / 72;
        if (base.width * base.height * scale * scale > MAX_PIXELS) scale = Math.sqrt(MAX_PIXELS / (base.width * base.height));
        const vp = page.getViewport({ scale });
        const canvas = document.createElement("canvas");
        canvas.width = Math.ceil(vp.width);
        canvas.height = Math.ceil(vp.height);
        const ctx = canvas.getContext("2d")!;
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvas, viewport: vp, background: "#ffffff" }).promise;
        const type = target === "png" ? "image/png" : "image/jpeg";
        const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, type, 0.9));
        canvas.width = canvas.height = 0;
        page.cleanup();
        if (!blob) throw new Error("the page could not be drawn");
        const n = opts.first + i - 1;
        files.push({ name: `${opts.base} ${pad(n, opts.first + total - 1)}.${target}`, bytes: new Uint8Array(await blob.arrayBuffer()) });
      }
      opts.progress(total, total);
      if (files.length === 1) {
        return { name: `${opts.base} (página ${opts.first}).${target}`, bytes: files[0].bytes, type: target === "png" ? "image/png" : "image/jpeg" };
      }
      // Pictures are compressed already: stored in the ZIP as they are.
      return {
        name: `${opts.base} (imágenes).zip`,
        bytes: zipSync(Object.fromEntries(files.map((f) => [f.name, f.bytes])), { level: 0 }),
        type: "application/zip",
      };
    }
    const pages: PageContent[] = [];
    for (let i = 1; i <= total; i++) {
      opts.progress(i - 1, total);
      pages.push(await pageContent(pdf, i, target === "docx" ? canvasEncode : undefined));
    }
    opts.progress(total, total);
    const empty = !pages.some((p) => p.pieces.some((x) => x.str.trim()));
    if (target === "xlsx") {
      const sheets: Sheet[] = [];
      pages.forEach((p, i) => {
        const found = findTables(p.pieces);
        const n = opts.first + i;
        found.forEach((t, k) => sheets.push({ name: found.length > 1 ? `Página ${n} (${k + 1})` : `Página ${n}`, rows: t.rows }));
      });
      return {
        empty,
        noTables: !sheets.length,
        tables: sheets.length,
        name: `${opts.base} (tablas).xlsx`,
        bytes: sheets.length ? buildXlsx(sheets) : new Uint8Array(),
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      };
    }
    const layout = layoutPages(pages);
    if (target === "txt") return { name: `${opts.base}.txt`, bytes: new TextEncoder().encode(plainText(layout)), type: "text/plain;charset=utf-8", empty };
    return {
      empty,
      name: `${opts.base}.docx`,
      bytes: buildDocx(layout, opts.title),
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    };
  } finally {
    await pdf.loadingTask.destroy();
  }
}

import { createWorker, OEM } from "tesseract.js";
import type { SourceDoc } from "../store";
import type { TextLine } from "../textedit/lines";

/**
 * Text recognition for scanned pages, with Tesseract running in a worker of this browser.
 * The engine and the Spanish model are served by Pliego (see vite.config.ts): no page leaves the computer.
 */

type TesseractWorker = Awaited<ReturnType<typeof createWorker>>;

let worker: Promise<TesseractWorker> | null = null;
let progress: ((p: number) => void) | null = null;

function getWorker() {
  if (!worker) {
    // tesseract.js itself is small and comes with the app: a dynamic import() that fails once
    // (offline) stays failed in some browsers until the page reloads.
    worker = new Promise<TesseractWorker>((resolve, reject) => {
      const base = new URL("ocr/", document.baseURI).href;
      let ready = false;
      createWorker("spa", OEM.LSTM_ONLY, {
        workerPath: base + "worker.min.js",
        corePath: base,
        langPath: base,
        workerBlobURL: false,
        logger: (m) => {
          if (m.status === "recognizing text") progress?.(m.progress);
        },
        // Without a handler, tesseract.js throws its errors into the page, and a language
        // that fails to download leaves createWorker waiting forever.
        errorHandler: (e) => {
          if (!ready) reject(new Error(String(e)));
        },
      }).then((w) => {
        ready = true;
        resolve(w);
      }, reject);
    });
    worker.catch(() => {
      worker = null;
    });
  }
  return worker;
}

/** Pages whose text cannot be selected: scans and photos. */
export async function hasNoText(doc: SourceDoc, index: number) {
  const page = await doc.proxy.getPage(index + 1);
  const tc = await page.getTextContent();
  let chars = 0;
  for (const it of tc.items) if ("str" in it) chars += it.str.trim().length;
  return chars < 8;
}

// About 300 dots per inch, the resolution OCR is tuned for, within what a browser canvas handles well.
const DPI = 300;
const MAX_SIDE = 4200;

type Bbox = { x0: number; y0: number; x1: number; y1: number };
type OcrLine = { text: string; confidence: number; bbox: Bbox; baseline: Bbox; words: { text: string; bbox: Bbox }[] };

/** Reads the text of one page and returns its lines in page space (points, top-left origin). */
export async function recognizePage(doc: SourceDoc, index: number, onProgress?: (p: number) => void): Promise<TextLine[]> {
  const page = await doc.proxy.getPage(index + 1);
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(DPI / 72, MAX_SIDE / Math.max(base.width, base.height));
  const vp = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(vp.width);
  canvas.height = Math.ceil(vp.height);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, viewport: vp }).promise;

  const w = await getWorker();
  progress = onProgress ?? null;
  try {
    const { data } = await w.recognize(canvas, {}, { blocks: true, text: false });
    const lines: TextLine[] = [];
    let n = 0;
    for (const block of data.blocks ?? [])
      for (const para of block.paragraphs) {
        const start = lines.length;
        for (const line of para.lines as unknown as OcrLine[]) {
          const text = line.text.replace(/\s+/g, " ").trim();
          // Specks and stamps read as a few odd characters; short lines must be read with confidence.
          const letters = text.replace(/[^\p{L}\p{N}]/gu, "").length;
          if (!letters || line.confidence < (letters < 4 ? 70 : 40)) continue;
          const b = line.bbox;
          const bl = line.baseline;
          // Lines leaning more than a few degrees are not worth editing as straight text.
          if (Math.abs(bl.y1 - bl.y0) > Math.max(6, (bl.x1 - bl.x0) * 0.06)) continue;
          const y = (bl.y0 + bl.y1) / 2;
          // The tallest letters reach about 0.72 em above the baseline (capitals and ascenders).
          const ascent = Math.max(...line.words.map((wd) => y - wd.bbox.y0), y - b.y0);
          const size = Math.max(4, ascent / 0.72 / scale);
          lines.push({
            id: `o${index}-${n++}`,
            text,
            x0: b.x0 / scale,
            x1: b.x1 / scale,
            y: y / scale,
            size: Math.round(size * 2) / 2,
          });
        }
        // Lines of one paragraph share a size; a line without capitals or tall letters would read smaller.
        const group = lines.slice(start);
        if (group.length > 1) {
          const sizes = group.map((l) => l.size).sort((a, b) => a - b);
          const top = sizes[sizes.length - 1];
          for (const l of group) if (l.size >= top * 0.75) l.size = top;
        }
      }
    return lines;
  } finally {
    progress = null;
  }
}

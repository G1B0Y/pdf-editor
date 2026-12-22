import { layerConfig } from "../view/layerContext";
import * as pdfjs from "pdfjs-dist";
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist";
import workerSrc from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import rendererSrc from "pdfjs-dist/build/pdf.renderer.min.mjs?url";

pdfjs.GlobalWorkerOptions.workerSrc = workerSrc;
// Renders pages off the main thread when the browser allows it; pdf.js falls back on its own.
pdfjs.GlobalWorkerOptions.rendererSrc = rendererSrc;

export type PageSize = { width: number; height: number; rotate: number };

export type LoadedPdf = {
  proxy: PDFDocumentProxy;
  sizes: PageSize[];
};

export class PdfOpenError extends Error {
  constructor(
    public kind: "password" | "invalid" | "unknown",
    message: string,
  ) {
    super(message);
  }
}

export async function openPdf(bytes: Uint8Array, password?: string): Promise<LoadedPdf> {
  // pdf.js takes ownership of the buffer it gets, so it receives a copy:
  // the original bytes are kept for pdf-lib, which writes the final file.
  const task = pdfjs.getDocument({ data: bytes.slice(), password });
  let proxy: PDFDocumentProxy;
  try {
    proxy = await task.promise;
  } catch (err) {
    const name = (err as { name?: string })?.name;
    if (name === "PasswordException") throw new PdfOpenError("password", "password");
    if (name === "InvalidPDFException") throw new PdfOpenError("invalid", "invalid");
    throw new PdfOpenError("unknown", String(err));
  }
  if (proxy.numPages < 1) {
    await task.destroy();
    throw new PdfOpenError("invalid", "no pages");
  }
  const sizes: PageSize[] = [];
  for (let i = 1; i <= proxy.numPages; i++) {
    const page = await proxy.getPage(i);
    const vp = page.getViewport({ scale: 1, rotation: 0 });
    sizes.push({ width: vp.width, height: vp.height, rotate: page.rotate });
  }
  return { proxy, sizes };
}

/** Size a page takes on screen at scale 1, once its own and the user's rotation apply. */
export function displaySize(size: PageSize, extra: number) {
  const turns = ((size.rotate + extra) % 360) / 90;
  return turns % 2 === 1
    ? { width: size.height, height: size.width }
    : { width: size.width, height: size.height };
}

// A small queue so a long document does not start hundreds of renders at once.
const MAX_CONCURRENT = 3;
const MAX_PIXELS = 16_000_000;
let running = 0;
const waiting: Array<() => void> = [];

function acquire(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const start = () => {
      if (signal.aborted) {
        reject(new DOMException("aborted", "AbortError"));
        next();
        return;
      }
      running++;
      resolve();
    };
    if (running < MAX_CONCURRENT) start();
    else waiting.push(start);
  });
}
function next() {
  const fn = waiting.shift();
  if (fn) fn();
}
function release() {
  running--;
  next();
}

export async function renderPage(
  proxy: PDFDocumentProxy,
  index: number,
  canvas: HTMLCanvasElement,
  cssWidth: number,
  extraRotation: number,
  signal: AbortSignal,
  /** Layers shown or hidden, by group id; left out: as the file opens. */
  layers?: Record<string, boolean>,
) {
  await acquire(signal);
  let task: RenderTask | null = null;
  const onAbort = () => task?.cancel();
  signal.addEventListener("abort", onAbort);
  try {
    const page: PDFPageProxy = await proxy.getPage(index + 1);
    const rotation = (page.rotate + extraRotation) % 360;
    const base = page.getViewport({ scale: 1, rotation });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let scale = (cssWidth / base.width) * dpr;
    // Browsers refuse canvases past a size (Safari on iPhone and iPad: 16.7 megapixels) and draw
    // nothing at all; very large or zoomed pages are drawn a little softer instead.
    const pixels = base.width * base.height * scale * scale;
    if (pixels > MAX_PIXELS) scale *= Math.sqrt(MAX_PIXELS / pixels);
    const viewport = page.getViewport({ scale, rotation });
    // Draw into a fresh canvas and swap it in, so the old image stays visible while zooming.
    const off = document.createElement("canvas");
    off.width = Math.floor(viewport.width);
    off.height = Math.floor(viewport.height);
    if (signal.aborted) return false;
    // Form fields are drawn by Pliego on top of the page, with the values being typed.
    const config = await layerConfig(proxy, layers);
    if (signal.aborted) return false;
    task = page.render({
      canvas: off,
      viewport,
      annotationMode: pdfjs.AnnotationMode.ENABLE_FORMS,
      ...(config ? { optionalContentConfigPromise: Promise.resolve(config) } : {}),
    });
    await task.promise;
    if (signal.aborted) return false;
    canvas.width = off.width;
    canvas.height = off.height;
    canvas.getContext("2d")?.drawImage(off, 0, 0);
    return true;
  } catch (err) {
    if ((err as { name?: string })?.name === "RenderingCancelledException") return false;
    if ((err as { name?: string })?.name === "AbortError") return false;
    throw err;
  } finally {
    signal.removeEventListener("abort", onAbort);
    release();
  }
}

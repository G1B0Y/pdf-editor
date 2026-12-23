/**
 * The same steps done to several PDFs, one after another: each file is opened on its own, changed and
 * written, so a long list does not hold every file at once. Bates numbers run on from one file to the next.
 */
import { zipSync } from "fflate";
import type { PDFDocument } from "pdf-lib";
import { buildPdf, stripExt } from "../lib/export";
import { loadWritable } from "../lib/decrypt";
import type { PageSize } from "../lib/pdf";
import type { Codec, OptimizeLevel } from "../convert/optimize";
import { DEFAULT_HEADER, EMPTY_META, EMPTY_SETTINGS, type Bates, type DocSettings, type Watermark } from "../pages/types";
import type { PageRef, SourceDoc } from "../store";

export type BatchSteps = {
  watermark: Watermark | null;
  /** Page numbers at the foot of each page ("3 de 12"). */
  numbers: boolean;
  /** Bates numbers, from `start` in the first file and on through the rest. */
  bates: Bates | null;
  optimize: OptimizeLevel | null;
  /** Hidden data out: comments of other readers, attachments, scripts, hidden text, private data, properties. */
  cleanup: boolean;
  /** Forms and annotations made part of the pages. */
  flatten: boolean;
  pdfa: boolean;
  /** A password to open each file; empty for none. */
  password: string;
};

export const NO_STEPS: BatchSteps = { watermark: null, numbers: false, bates: null, optimize: null, cleanup: false, flatten: false, pdfa: false, password: "" };

export const hasSteps = (s: BatchSteps) => !!(s.watermark?.text.trim() || s.numbers || s.bates || s.optimize || s.cleanup || s.flatten || s.pdfa || s.password);

export type BatchFile = { name: string; bytes: Uint8Array };

export type BatchResult =
  | { name: string; ok: true; bytes: Uint8Array; pages: number; before: number; after: number; /** Bates range given, if any. */ range?: [number, number] }
  | { name: string; ok: false; error: string };

export class BatchCancelled extends Error {}

/** Sizes of the pages as Pliego keeps them, read from the file itself. */
function sizesOf(doc: PDFDocument): PageSize[] {
  return doc.getPages().map((p) => {
    const box = p.getCropBox();
    const rotate = ((p.getRotation().angle % 360) + 360) % 360;
    return { width: box.width, height: box.height, rotate };
  });
}

/** Why a file could not be done, said so its owner knows what to do. */
function reason(err: unknown): string {
  const msg = (err as Error)?.message ?? "";
  if (/password|contraseña|encrypt/i.test(msg)) return "Pide contraseña para abrirlo. Ábrelo en Pliego con su contraseña, descárgalo sin ella y vuelve a intentarlo.";
  if (/No PDF header|Failed to parse|Invalid|Expected/i.test(msg)) return "No se pudo leer: no es un PDF o está dañado.";
  return "No se pudo procesar. Vuelve a intentarlo con este archivo solo.";
}

/** One file with the steps done to it. Throws when it cannot be read. */
export async function processFile(
  file: BatchFile,
  steps: BatchSteps,
  batesStart: number,
  opts: { codec?: Codec; now?: Date } = {},
): Promise<{ bytes: Uint8Array; pages: number }> {
  if (String.fromCharCode(...file.bytes.slice(0, 1024)).indexOf("%PDF-") < 0) throw new Error("No PDF header");
  const lib = await loadWritable(file.bytes);
  const sizes = sizesOf(lib);
  if (!sizes.length) throw new Error("Invalid: no pages");
  const doc = { id: "batch", name: file.name, bytes: file.bytes, sizes, lib: Promise.resolve(lib), proxy: null } as unknown as SourceDoc;
  const pages: PageRef[] = sizes.map((_, index) => ({ id: `b${index}`, docId: "batch", index, rotation: 0 }));
  // What the file says of itself stays, unless hidden data is taken out.
  const meta = { ...EMPTY_META, title: lib.getTitle() ?? "", author: lib.getAuthor() ?? "", subject: lib.getSubject() ?? "", keywords: lib.getKeywords() ?? "" };
  const settings: DocSettings = {
    ...EMPTY_SETTINGS,
    meta: steps.cleanup ? EMPTY_META : meta,
    watermark: steps.watermark?.text.trim() ? steps.watermark : null,
    header: steps.numbers ? { ...DEFAULT_HEADER, slots: { tl: "", tc: "", tr: "", bl: "", bc: "{n} de {total}", br: "" } } : null,
    bates: steps.bates ? { ...steps.bates, start: batesStart } : null,
    optimize: steps.optimize,
    cleanup: steps.cleanup ? { comments: true, attachments: true, scripts: true, hiddenText: true, private: true, meta: true } : null,
    flattenAnnots: steps.flatten,
    pdfa: steps.pdfa && !steps.password,
    security: steps.password ? { userPassword: steps.password, ownerPassword: "", permissions: null } : null,
  };
  const { bytes } = await buildPdf(pages, { batch: doc }, [], { fields: {}, flatten: steps.flatten }, { settings, codec: opts.codec, now: opts.now });
  return { bytes, pages: sizes.length };
}

/** Every file, in order; one that fails is reported and the rest go on. */
export async function runBatch(
  files: BatchFile[],
  steps: BatchSteps,
  opts: { codec?: Codec; signal?: AbortSignal; onFile?: (index: number) => void; now?: Date } = {},
): Promise<BatchResult[]> {
  const out: BatchResult[] = [];
  let next = steps.bates?.start ?? 1;
  for (const [i, f] of files.entries()) {
    if (opts.signal?.aborted) throw new BatchCancelled();
    opts.onFile?.(i);
    // Lets the page draw its progress between files.
    await new Promise((r) => setTimeout(r, 0));
    try {
      const { bytes, pages } = await processFile(f, steps, next, opts);
      const range: [number, number] | undefined = steps.bates ? [next, next + pages - 1] : undefined;
      next += pages;
      out.push({ name: f.name, ok: true, bytes, pages, before: f.bytes.length, after: bytes.length, range });
    } catch (err) {
      if (!(err instanceof BatchCancelled)) console.warn(`Lote: ${f.name}`, err);
      out.push({ name: f.name, ok: false, error: reason(err) });
    }
  }
  return out;
}

/** The finished files under their own names, a number added where two would be called the same. */
export function batchNames(results: BatchResult[]): string[] {
  const seen = new Map<string, number>();
  return results.map((r) => {
    const base = stripExt(r.name.replace(/[\\/:*?"<>|]+/g, "_")) || "documento";
    const n = (seen.get(base.toLowerCase()) ?? 0) + 1;
    seen.set(base.toLowerCase(), n);
    return n === 1 ? `${base}.pdf` : `${base} (${n}).pdf`;
  });
}

/** The finished files in one ZIP. */
export function batchZip(results: BatchResult[]): Uint8Array {
  const names = batchNames(results);
  const files: Record<string, Uint8Array> = {};
  results.forEach((r, i) => {
    if (r.ok) files[names[i]] = r.bytes;
  });
  // PDFs are compressed already: stored as they are, the ZIP is made at once.
  return zipSync(files, { level: 0 });
}

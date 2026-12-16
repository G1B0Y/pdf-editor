import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as pdfjs from "pdfjs-dist";
import { openPdf } from "../../src/lib/pdf";
import { loadWritable } from "../../src/lib/decrypt";
import type { SourceDoc } from "../../src/store";

export const fixture = (name: string) =>
  new Uint8Array(readFileSync(fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url))));

let n = 0;
/** A document as the app holds it once opened. */
export async function loadDoc(bytes: Uint8Array, name = "prueba.pdf", password?: string): Promise<SourceDoc> {
  const { proxy, sizes } = await openPdf(bytes, password);
  return { id: `d${++n}`, name, bytes, password, proxy, sizes, lib: loadWritable(bytes, password) };
}

/** The text of every page of a PDF, as a reader would extract it. */
export async function pageTexts(bytes: Uint8Array) {
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const out: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const tc = await (await doc.getPage(i)).getTextContent();
    out.push(tc.items.map((it) => ("str" in it ? it.str : "")).join(" ").replace(/\s+/g, " ").trim());
  }
  await doc.loadingTask.destroy();
  return out;
}

import { PDFDocument, degrees } from "pdf-lib";
import type { PageRef, SourceDoc } from "../store";

/** Builds a new PDF from the pages in their current order and rotation. */
export async function buildPdf(pages: PageRef[], docs: Record<string, SourceDoc>) {
  const out = await PDFDocument.create();
  const loaded = new Map<string, PDFDocument>();

  for (const ref of pages) {
    let src = loaded.get(ref.docId);
    if (!src) {
      src = await docs[ref.docId].lib;
      loaded.set(ref.docId, src);
    }
    const [copy] = await out.copyPages(src, [ref.index]);
    const base = docs[ref.docId].sizes[ref.index].rotate;
    copy.setRotation(degrees((base + ref.rotation) % 360));
    out.addPage(copy);
  }

  const first = pages[0] && docs[pages[0].docId];
  if (first) out.setTitle(stripExt(first.name));
  out.setProducer("Pliego");
  out.setCreator("Pliego");
  return out.save();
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

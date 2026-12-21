import type { PDFDocumentProxy } from "pdfjs-dist";
import type { Meta, SourceBookmark } from "./types";

type OutlineNode = { title: string; dest: unknown; items?: OutlineNode[] };

/** More than this is not a table of contents anyone reads in a panel. */
const MAX_BOOKMARKS = 2000;

/** The file's bookmarks, in order, with how deep each one is. Those that point at no page are left out. */
export async function readOutline(proxy: PDFDocumentProxy): Promise<SourceBookmark[]> {
  let tree: OutlineNode[] | null;
  try {
    tree = (await proxy.getOutline()) as OutlineNode[] | null;
  } catch {
    return [];
  }
  const out: SourceBookmark[] = [];
  const walk = async (nodes: OutlineNode[], level: number) => {
    for (const n of nodes) {
      if (out.length >= MAX_BOOKMARKS) return;
      const index = await pageOf(proxy, n.dest);
      const title = (n.title ?? "").replace(/\s+/g, " ").trim();
      if (index !== null && title) out.push({ title, index, level });
      // Children of an entry that points nowhere still have a place: one level up.
      if (n.items?.length) await walk(n.items, index !== null && title ? level + 1 : level);
    }
  };
  if (tree) await walk(tree, 0);
  return out;
}

async function pageOf(proxy: PDFDocumentProxy, dest: unknown): Promise<number | null> {
  try {
    const explicit = typeof dest === "string" ? await proxy.getDestination(dest) : dest;
    if (!Array.isArray(explicit) || !explicit.length) return null;
    const target = explicit[0];
    if (typeof target === "number") return target >= 0 && target < proxy.numPages ? target : null;
    if (target && typeof target === "object") return await proxy.getPageIndex(target as { num: number; gen: number });
  } catch {
    // A broken destination is just left out.
  }
  return null;
}

/** The file's title, author, subject and keywords, as it says them. */
export async function readInfo(proxy: PDFDocumentProxy): Promise<Partial<Meta>> {
  try {
    const { info } = (await proxy.getMetadata()) as { info: Record<string, unknown> };
    const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
    const meta: Partial<Meta> = {};
    if (text(info.Title)) meta.title = text(info.Title);
    if (text(info.Author)) meta.author = text(info.Author);
    if (text(info.Subject)) meta.subject = text(info.Subject);
    if (text(info.Keywords)) meta.keywords = text(info.Keywords);
    return meta;
  } catch {
    return {};
  }
}

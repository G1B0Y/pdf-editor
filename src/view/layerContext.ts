import { createContext } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";

/**
 * Layers of a PDF ("optional content"): parts of the drawing a reader can show or hide, like the dimensions
 * or the furniture of a plan. A layer is named by its file and its group's object ("12R"), the way pdf.js names it.
 */
export type Layer = { key: string; docId: string; id: string; name: string; /** As the file opens. */ initial: boolean; depth: number };

/** The user's choices: shown or hidden, by layer key. Layers not in it stay as the file opens. */
export type LayerChoices = Record<string, boolean>;

export const layerKey = (docId: string, id: string) => `${docId}|${id}`;


type OrderItem = string | { name: string | null; order: OrderItem[] } | OrderItem[];

/** The layers of a file, in the order its reader shows them (nested under their headings), then any it leaves out. */
export async function readLayers(docId: string, proxy: PDFDocumentProxy): Promise<Layer[]> {
  const config = await proxy.getOptionalContentConfig();
  const groups = new Map<string, { name: string; visible: boolean }>();
  for (const [id, g] of config as unknown as Iterable<[string, { name: string | null; visible: boolean }]>) groups.set(id, { name: g.name ?? "", visible: g.visible });
  if (!groups.size) return [];
  const out: Layer[] = [];
  const seen = new Set<string>();
  const walk = (items: OrderItem[], depth: number) => {
    for (const it of items) {
      if (typeof it === "string") {
        const g = groups.get(it);
        if (g && !seen.has(it)) {
          seen.add(it);
          out.push({ key: layerKey(docId, it), docId, id: it, name: g.name || "Capa sin nombre", initial: g.visible, depth });
        }
      } else if (Array.isArray(it)) walk(it, depth + 1);
      else if (it && Array.isArray(it.order)) walk(it.order, it.name ? depth + 1 : depth);
    }
  };
  walk((config.getOrder() as OrderItem[] | null) ?? [], 0);
  for (const [id, g] of groups)
    if (!seen.has(id)) out.push({ key: layerKey(docId, id), docId, id, name: g.name || "Capa sin nombre", initial: g.visible, depth: 0 });
  return out;
}

/** The choices that apply to one file, by group id. */
export function choicesFor(docId: string, choices: LayerChoices | undefined): Record<string, boolean> | undefined {
  if (!choices) return undefined;
  const prefix = `${docId}|`;
  const mine = Object.entries(choices).filter(([k]) => k.startsWith(prefix));
  return mine.length ? Object.fromEntries(mine.map(([k, v]) => [k.slice(prefix.length), v])) : undefined;
}

/** A configuration for drawing a file's pages with the layers shown and hidden as chosen. */
export async function layerConfig(proxy: PDFDocumentProxy, mine: Record<string, boolean> | undefined) {
  if (!mine) return undefined;
  const config = await proxy.getOptionalContentConfig();
  for (const [id, v] of Object.entries(mine)) {
    try {
      config.setVisibility(id, v);
    } catch {
      // A group the file no longer has: nothing to change.
    }
  }
  return config;
}


/** The layers shown or hidden by the user, by file and group: every picture of a page draws them so. */
export const LayersContext = createContext<Record<string, Record<string, boolean>>>({});

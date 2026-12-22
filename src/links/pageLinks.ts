import type { SourceDoc } from "../store";
import { readLinks, type FileLink } from "./links";

/** The links each page of an open file has, read once. */
const cache = new Map<string, Promise<FileLink[]>>();

export function linksOf(doc: SourceDoc, index: number): Promise<FileLink[]> {
  const key = `${doc.id}:${index}`;
  let p = cache.get(key);
  if (!p) {
    p = doc.lib.then((lib) => readLinks(lib, index, doc.sizes[index].rotate)).catch(() => []);
    cache.set(key, p);
  }
  return p;
}

export const sameRect = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]) < 0.01);

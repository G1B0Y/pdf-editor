import { useEffect, useMemo, useState } from "react";
import type { Fields, PageRef, SourceDoc } from "../store";
import { fieldExtras, pageWidgets, type Widget } from "./fields";
import { computeValues, fromWidget, type FieldDef, type FieldExtra, type FormDesign } from "./model";

/** Every field of the document being built: by page, all in page order, and the values worked out by calculations. */
export type FormModel = {
  byPage: Map<string, FieldDef[]>;
  all: FieldDef[];
  computed: Record<string, string>;
};

type Read = { widgets: Widget[]; extras: Map<string, FieldExtra> };

export const EMPTY_MODEL: FormModel = { byPage: new Map(), all: [], computed: {} };

export function useFormModel(docs: Record<string, SourceDoc>, pages: PageRef[], design: FormDesign, values: Fields): FormModel {
  const [read, setRead] = useState<Map<string, Read>>(() => new Map());

  // The file's own fields are read once per page of each file (pdf.js and pdf-lib cache them).
  const wanted = useMemo(() => [...new Set(pages.map((p) => `${p.docId}:${p.index}`))], [pages]);
  useEffect(() => {
    let live = true;
    const missing = wanted.filter((k) => !read.has(k));
    if (!missing.length) return;
    Promise.all(
      missing.map(async (k) => {
        const [docId, index] = [k.slice(0, k.lastIndexOf(":")), Number(k.slice(k.lastIndexOf(":") + 1))];
        const doc = docs[docId];
        if (!doc) return [k, { widgets: [] as Widget[], extras: new Map<string, FieldExtra>() }] as const;
        const [widgets, extras] = await Promise.all([pageWidgets(doc, index), fieldExtras(doc)]);
        return [k, { widgets, extras }] as const;
      }),
    ).then((entries) => {
      if (!live) return;
      setRead((prev) => {
        const next = new Map(prev);
        for (const [k, v] of entries) next.set(k, v);
        return next;
      });
    });
    return () => {
      live = false;
    };
  }, [wanted, docs, read]);

  const { byPage, all } = useMemo(() => {
    const replaced = new Set(design.replaced);
    const byPage = new Map<string, FieldDef[]>();
    const all: FieldDef[] = [];
    const defs = new Map<string, FieldDef[]>();
    for (const d of design.defs) defs.set(d.pageId, [...(defs.get(d.pageId) ?? []), d]);
    for (const p of pages) {
      const r = read.get(`${p.docId}:${p.index}`);
      const own = (r?.widgets ?? []).map((w) => fromWidget(w, p.docId, p.id, r!.extras.get(w.name))).filter((f) => !replaced.has(f.key));
      const list = [...own, ...(defs.get(p.id) ?? [])];
      byPage.set(p.id, list);
      all.push(...list);
    }
    return { byPage, all };
  }, [pages, read, design]);

  const computed = useMemo(() => computeValues(all, values), [all, values]);
  return useMemo(() => ({ byPage, all, computed }), [byPage, all, computed]);
}

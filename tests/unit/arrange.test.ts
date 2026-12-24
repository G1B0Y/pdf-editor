import { describe, expect, it } from "vitest";
import { initialState, isDirty, reducer, type SourceDoc } from "../../src/store";
import { buildPdf } from "../../src/lib/export";
import { fixture, loadDoc, pageTexts } from "./helpers";
import type { Ann } from "../../src/annotations/types";

const named = (s: ReturnType<typeof reducer>) => s.pages.map((p) => `${s.docs[p.docId].name}:${p.index + 1}`);

describe("ordenar con otros archivos", () => {
  it("intercala la segunda mitad, o las páginas de otro archivo, y se deshace de una vez", async () => {
    const anexo = await loadDoc(fixture("anexo.pdf"), "anexo.pdf");
    const fotos = await loadDoc(fixture("fotos.pdf"), "fotos.pdf");
    let s = reducer(initialState, { type: "add", docs: [anexo] });
    s = reducer(s, { type: "add", docs: [fotos] });
    expect(named(s)).toEqual(["anexo.pdf:1", "anexo.pdf:2", "anexo.pdf:3", "fotos.pdf:1", "fotos.pdf:2"]);
    const halves = reducer(s, { type: "interleave", reverse: false });
    expect(named(halves)).toEqual(["anexo.pdf:1", "fotos.pdf:1", "anexo.pdf:2", "fotos.pdf:2", "anexo.pdf:3"]);
    // The same pages, not copies: their annotations stay with them.
    expect(new Set(halves.pages)).toEqual(new Set(s.pages));
    const reversed = reducer(s, { type: "interleave", reverse: true });
    expect(named(reversed)).toEqual(["anexo.pdf:1", "fotos.pdf:2", "anexo.pdf:2", "fotos.pdf:1", "anexo.pdf:3"]);
    expect(reducer(reversed, { type: "undo" }).pages).toBe(s.pages);

    const only = reducer(initialState, { type: "add", docs: [anexo] });
    const backs = await loadDoc(fixture("fotos.pdf"), "atras.pdf");
    const both = reducer(only, { type: "interleave", docs: [backs], reverse: true });
    expect(named(both)).toEqual(["anexo.pdf:1", "atras.pdf:2", "anexo.pdf:2", "atras.pdf:1", "anexo.pdf:3"]);
    expect(isDirty(both)).toBe(true);
    expect(reducer(both, { type: "undo" }).pages).toBe(only.pages);
    // A single page has no second half.
    const one = reducer(initialState, { type: "add", docs: [await loadDoc(fixture("carta.pdf"), "carta.pdf")] });
    expect(reducer(one, { type: "interleave", reverse: true })).toBe(one);
  });

  it("reemplaza páginas por las de otro archivo: conservan su lugar, giro y notas; las ediciones de sus imágenes se van", async () => {
    const anexo = await loadDoc(fixture("anexo.pdf"), "anexo.pdf");
    let s = reducer(initialState, { type: "add", docs: [anexo] });
    const [p1, p2, p3] = s.pages;
    s = reducer(s, { type: "rotate", ids: [p2.id], delta: 90 });
    const note: Ann = { id: "n1", pageId: p2.id, kind: "note", x: 10, y: 10, text: "Revisar", color: "#fde68a", author: "", date: "2026-01-01T00:00:00Z" } as Ann;
    const own: Ann = { id: "i1", pageId: p2.id, kind: "image", x: 0, y: 0, w: 10, h: 10, src: "", mime: "image/png", origin: { n: 0, box: { x: 0, y: 0, w: 10, h: 10 }, under: null } } as Ann;
    s = reducer(s, { type: "addAnns", anns: [note, own] });
    const carta: SourceDoc = await loadDoc(fixture("carta.pdf"), "carta.pdf");
    const r = reducer(s, { type: "replacePages", docs: [carta], map: { [p2.id]: { docId: carta.id, index: 0 } } });
    expect(named(r)).toEqual(["anexo.pdf:1", "carta.pdf:1", "anexo.pdf:3"]);
    expect(r.pages[1]).toMatchObject({ id: p2.id, rotation: 90 });
    expect(r.pages[0]).toBe(p1);
    expect(r.pages[2]).toBe(p3);
    expect(r.anns.map((a) => a.id)).toEqual(["n1"]);
    expect(reducer(r, { type: "undo" }).anns).toBe(s.anns);
    // What is downloaded has the other file's page in its place.
    const { bytes } = await buildPdf(r.pages, r.docs, r.anns, { fields: {}, flatten: false }, { settings: r.doc });
    const texts = await pageTexts(bytes);
    expect(texts[1]).toContain("Estudio Contable Andino");
    expect(texts[0]).toContain("Pagina 1 de 3");
    // Nothing named: nothing to do.
    expect(reducer(s, { type: "replacePages", docs: [carta], map: {} })).toBe(s);
  });

  it("el tamaño del papel se aplica al descargar", async () => {
    const carta = await loadDoc(fixture("carta.pdf"), "carta.pdf");
    let s = reducer(initialState, { type: "add", docs: [carta] });
    s = reducer(s, { type: "setDoc", patch: { paper: "letter" } });
    const { bytes } = await buildPdf(s.pages, s.docs, s.anns, { fields: {}, flatten: false }, { settings: s.doc });
    const { PDFDocument } = await import("pdf-lib");
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPage(0).getSize()).toEqual({ width: 612, height: 792 });
    expect((await pageTexts(bytes))[0]).toContain("Estudio Contable Andino");
  });
});

import { describe, expect, it } from "vitest";
import { PDFDict, PDFDocument, PDFHexString, PDFName } from "pdf-lib";
import * as pdfjs from "pdfjs-dist";
import { parseRanges, partLabel, partName, splitParts } from "../../src/pages/split";
import { MIN_CROP, MM, cleanCrop, cropFromMargins, pageView, turnBox } from "../../src/pages/geometry";
import { fillTokens, headerLines, pageFacts, watermarkLayout } from "../../src/pages/decor";
import { fixLevels, insertBookmark, moveBookmark, visibleBookmarks } from "../../src/pages/BookmarksPanel";
import { cropForMargins } from "../../src/pages/PageDialogs";
import { inkBounds } from "../../src/pages/content";
import { readInfo, readOutline } from "../../src/pages/outline";
import { DEFAULT_HEADER, DEFAULT_WATERMARK, EMPTY_SETTINGS, type Bookmark, type DocSettings } from "../../src/pages/types";
import { initialState, isDirty, reducer, type Action, type PageRef, type SourceDoc, type State } from "../../src/store";
import { buildPdf } from "../../src/lib/export";
import type { Ann } from "../../src/annotations/types";
import { glyphsFromItems } from "../../src/annotations/highlightText";
import { titleOf } from "../../src/pages/blank";
import { fixture, loadDoc, pageTexts } from "./helpers";

/* ---------- Split ---------- */

describe("split", () => {
  it("reads ranges as people write them", () => {
    expect(parseRanges("1-3, 5, 8-", 10)).toEqual({
      parts: [
        { from: 0, to: 2 },
        { from: 4, to: 4 },
        { from: 7, to: 9 },
      ],
    });
    expect(parseRanges("-2; 3 – 4", 5)).toEqual({
      parts: [
        { from: 0, to: 1 },
        { from: 2, to: 3 },
      ],
    });
  });

  it("says what is wrong with a range, in words", () => {
    expect(parseRanges("", 5)).toHaveProperty("error", expect.stringContaining("por ejemplo"));
    expect(parseRanges("a-b", 5)).toHaveProperty("error", expect.stringContaining("no es un rango"));
    expect(parseRanges("0-2", 5)).toHaveProperty("error", expect.stringContaining("empiezan en 1"));
    expect(parseRanges("4-9", 5)).toHaveProperty("error", "«4-9»: el documento tiene 5 páginas.");
    expect(parseRanges("2", 1)).toHaveProperty("error", "«2»: el documento tiene 1 página.");
    expect(parseRanges("5-2", 5)).toHaveProperty("error", expect.stringContaining("2-5"));
  });

  it("cuts every N pages, the last part shorter", () => {
    expect(splitParts({ kind: "every", n: 2 }, 5)).toEqual({
      parts: [
        { from: 0, to: 1 },
        { from: 2, to: 3 },
        { from: 4, to: 4 },
      ],
    });
    expect(splitParts({ kind: "every", n: 0 }, 5)).toHaveProperty("error");
    expect(splitParts({ kind: "single" }, 3)).toEqual({ parts: [0, 1, 2].map((i) => ({ from: i, to: i })) });
    expect(splitParts({ kind: "single" }, 0)).toHaveProperty("error");
  });

  it("cuts at each top-level bookmark; pages before the first are a part of their own", () => {
    const ids = ["a", "b", "c", "d", "e"];
    const marks: Bookmark[] = [
      { id: "1", title: "Capítulo 2", pageId: "d", level: 0 },
      { id: "2", title: "Sección", pageId: "e", level: 1 },
      { id: "3", title: "Capítulo 1", pageId: "b", level: 0 },
      { id: "4", title: "Otra en la misma", pageId: "b", level: 0 },
      { id: "5", title: "Borrada", pageId: "zz", level: 0 },
    ];
    expect(splitParts({ kind: "bookmarks" }, 5, marks, ids)).toEqual({
      parts: [
        { from: 0, to: 0, title: undefined },
        { from: 1, to: 2, title: "Capítulo 1" },
        { from: 3, to: 4, title: "Capítulo 2" },
      ],
    });
    expect(splitParts({ kind: "bookmarks" }, 5, [marks[1]], ids)).toHaveProperty("error");
  });

  it("names each part so they sort in order", () => {
    expect(partName("contrato", { from: 0, to: 1 }, 0, 12)).toBe("contrato (parte 01).pdf");
    expect(partName("contrato", { from: 2, to: 3, title: 'Anexo: "A/B"?' }, 2, 3)).toBe("3 Anexo A B.pdf");
    expect(partLabel({ from: 3, to: 3 })).toBe("página 4");
    expect(partLabel({ from: 0, to: 2 })).toBe("páginas 1–3");
  });
});

/* ---------- Geometry ---------- */

describe("page geometry", () => {
  const W = 600;
  const H = 800;
  const box = { x: 10, y: 20, w: 100, h: 50 };

  it("turns a box with the page, and four turns bring it back", () => {
    expect(turnBox(box, W, H, 90)).toEqual({ x: 730, y: 10, w: 50, h: 100 });
    expect(turnBox(box, W, H, 180)).toEqual({ x: 490, y: 730, w: 100, h: 50 });
    expect(turnBox(box, W, H, 270)).toEqual({ x: 20, y: 490, w: 50, h: 100 });
    expect(turnBox(box, W, H, -90)).toEqual(turnBox(box, W, H, 270));
    let b = box;
    let [w, h] = [W, H];
    for (let i = 0; i < 4; i++) {
      b = turnBox(b, w, h, 90);
      [w, h] = [h, w];
    }
    expect(b).toEqual(box);
  });

  it("knows how a cropped, turned page shows", () => {
    const v = pageView({ width: W, height: H, rotate: 0 }, 90, box);
    expect(v.full).toEqual({ width: H, height: W });
    expect(v.shown).toEqual({ x: 730, y: 10, w: 50, h: 100 });
    expect(v.seen).toEqual({ width: 50, height: 100 });
    expect(pageView({ width: W, height: H, rotate: 90 }, 0).seen).toEqual({ width: H, height: W });
  });

  it("keeps crops inside the page, never too small, and drops one that keeps it all", () => {
    expect(cleanCrop({ x: 0, y: 0, w: W, h: H }, W, H)).toBeNull();
    expect(cleanCrop({ x: -10, y: 0.2, w: W + 30, h: H }, W, H)).toBeNull();
    expect(cleanCrop({ x: 590, y: 790, w: 2, h: 2 }, W, H)).toEqual({ x: W - MIN_CROP, y: H - MIN_CROP, w: MIN_CROP, h: MIN_CROP });
    expect(cleanCrop({ x: 10.123, y: 20.456, w: 100.789, h: 50 }, W, H)).toEqual({ x: 10.12, y: 20.46, w: 100.79, h: 50 });
    expect(cropFromMargins({ top: 10, right: 20, bottom: 30, left: 40 }, W, H)).toEqual({ x: 40, y: 10, w: 540, h: 760 });
  });

  it("reads margins as seen on a turned page", () => {
    const doc = { sizes: [{ width: W, height: H, rotate: 0 }] } as unknown as SourceDoc;
    const page: PageRef = { id: "p", docId: "d", index: 0, rotation: 90 };
    // 10 mm off the top as seen is 10 mm off the left of the page itself.
    const crop = cropForMargins({ top: 10, right: 0, bottom: 0, left: 0 }, page, doc)!;
    expect(crop.x).toBeCloseTo(10 * MM, 1);
    expect(crop.y).toBe(0);
    expect(crop.w).toBeCloseTo(W - 10 * MM, 1);
    expect(crop.h).toBe(H);
    expect(cropForMargins({ top: 0, right: 0, bottom: 0, left: 0 }, page, doc)).toBeNull();
  });

  it("finds the ink on a page image, ignoring white and see-through pixels", () => {
    const w = 10;
    const h = 8;
    const data = new Uint8ClampedArray(w * h * 4).fill(255);
    const dot = (x: number, y: number, rgba: number[]) => data.set(rgba, (y * w + x) * 4);
    expect(inkBounds({ width: w, height: h, data })).toBeNull();
    dot(2, 3, [0, 0, 0, 255]);
    dot(7, 5, [200, 30, 30, 255]);
    dot(9, 0, [0, 0, 0, 0]); // transparent: not ink
    dot(0, 7, [245, 245, 245, 255]); // near-white: not ink
    expect(inkBounds({ width: w, height: h, data })).toEqual({ x0: 2, y0: 3, x1: 7, y1: 5 });
  });
});

/* ---------- Header, footer and watermark ---------- */

describe("header, footer and watermark", () => {
  const measure = (text: string, size: number) => text.length * size * 0.5;

  it("numbers pages from the chosen start, the cover left out", () => {
    const h = { ...DEFAULT_HEADER, start: 1, skipFirst: false };
    expect(pageFacts(h, 0, 5, "d", "f")).toEqual({ n: 1, total: 5, date: "d", file: "f" });
    expect(pageFacts({ ...h, start: 3 }, 4, 5, "d", "f")).toMatchObject({ n: 7, total: 7 });
    const cover = { ...h, skipFirst: true };
    expect(pageFacts(cover, 0, 5, "d", "f")).toBeNull();
    expect(pageFacts(cover, 1, 5, "d", "f")).toMatchObject({ n: 1, total: 4 });
    expect(pageFacts(cover, 4, 5, "d", "f")).toMatchObject({ n: 4, total: 4 });
  });

  it("fills the words in braces and leaves the rest as typed", () => {
    const f = { n: 3, total: 9, date: "21 de diciembre de 2026", file: "contrato" };
    expect(fillTokens("Página {n} de {TOTAL} · {fecha} · {archivo} · {otro}", f)).toBe(
      "Página 3 de 9 · 21 de diciembre de 2026 · contrato · {otro}",
    );
  });

  it("puts each line in its place and shrinks one that does not fit", () => {
    const h = { ...DEFAULT_HEADER, margin: 20, size: 10, slots: { tl: "Izq", tc: "", tr: "Derecha", bl: "", bc: "{n}", br: "x".repeat(200) } };
    const lines = headerLines(h, { n: 2, total: 2, date: "", file: "" }, 600, 800, measure);
    expect(lines.map((l) => l.slot)).toEqual(["tl", "tr", "bc", "br"]);
    const [tl, tr, bc, br] = lines;
    expect(tl.x).toBe(20);
    expect(tr.x + tr.width).toBeCloseTo(580);
    expect(bc.text).toBe("2");
    expect(bc.x + bc.width / 2).toBeCloseTo(300);
    expect(tl.y).toBeCloseTo(20 + 7.2);
    expect(bc.y).toBeCloseTo(800 - 20 - 2.2);
    // 200 characters would be 1000 pt wide: made smaller, then cut, to fit less than half the page.
    expect(br.size).toBe(4);
    expect(br.text.endsWith("…")).toBe(true);
    expect(br.width).toBeLessThanOrEqual(560 * 0.48 + 0.01);
    expect(br.x + br.width).toBeCloseTo(580);
    // A bit too long: smaller, not cut.
    const [fits] = headerLines({ ...h, slots: { ...h.slots, tl: "", tr: "", bc: "", br: "y".repeat(60) } }, { n: 1, total: 1, date: "", file: "" }, 600, 800, measure);
    expect(fits.text).toBe("y".repeat(60));
    expect(fits.size).toBeLessThan(10);
    expect(fits.size).toBeGreaterThan(4);
  });

  it("fits the turned watermark inside the page", () => {
    const wm = { ...DEFAULT_WATERMARK, text: "  CONFIDENCIAL  ", size: 200, angle: 45 };
    const l = watermarkLayout(wm, 600, 800, measure)!;
    expect(l.text).toBe("CONFIDENCIAL");
    expect(l.cx).toBe(300);
    expect(l.cy).toBe(400);
    expect(l.size).toBeLessThan(200);
    const span = (l.width + l.size * 0.72) * Math.SQRT1_2;
    expect(span).toBeLessThanOrEqual(600 * 0.9 + 0.01);
    const small = watermarkLayout({ ...wm, size: 20 }, 600, 800, measure)!;
    expect(small.size).toBe(20);
    expect(watermarkLayout({ ...wm, text: "  " }, 600, 800, measure)).toBeNull();
  });
});

/* ---------- Bookmarks ---------- */

describe("bookmarks", () => {
  const pages: PageRef[] = ["a", "b", "c", "d"].map((id, index) => ({ id, docId: "x", index, rotation: 0 }));
  const bm = (id: string, pageId: string, level = 0): Bookmark => ({ id, title: id, pageId, level });

  it("shows only bookmarks whose page is still there, with its number", () => {
    const list = [bm("1", "b"), bm("gone", "zz"), bm("2", "d")];
    expect(visibleBookmarks(list, pages).map((x) => [x.b.id, x.page])).toEqual([
      ["1", 1],
      ["2", 3],
    ]);
  });

  it("keeps levels in step: never deeper than one under the one before", () => {
    const list = [bm("1", "a", 2), bm("2", "b", 3), bm("3", "c", 9)];
    expect(fixLevels(list, pages).map((b) => b.level)).toEqual([0, 1, 2]);
  });

  it("moves a bookmark past the shown ones and fixes the levels", () => {
    const list = [bm("1", "a"), bm("hidden", "zz"), bm("2", "b", 1), bm("3", "c")];
    expect(moveBookmark(list, pages, "2", 1).map((b) => `${b.id}:${b.level}`)).toEqual(["1:0", "hidden:0", "3:0", "2:1"]);
    expect(moveBookmark(list, pages, "1", -1)).toBe(list);
    // Moving a child to the top makes it a top-level bookmark.
    expect(moveBookmark(list, pages, "2", -1).map((b) => `${b.id}:${b.level}`)).toEqual(["2:0", "hidden:0", "1:0", "3:0"]);
  });

  it("adds a new bookmark in page order", () => {
    const list = [bm("1", "a"), bm("3", "c"), bm("4", "d")];
    expect(insertBookmark(list, pages, bm("new", "b")).map((b) => b.id)).toEqual(["1", "new", "3", "4"]);
    expect(insertBookmark(list, pages, bm("new", "c")).map((b) => b.id)).toEqual(["1", "3", "new", "4"]);
    expect(insertBookmark([], pages, bm("new", "a")).map((b) => b.id)).toEqual(["new"]);
  });
});

describe("bookmark titles", () => {
  const even = (text: string) => [...text].map(() => 1);
  const item = (str: string, x: number, baseline: number, size: number) => ({ str, transform: [size, 0, 0, size, x, 800 - baseline], width: str.length * size * 0.5, fontName: "f1" });
  const styles = { f1: { fontFamily: "sans-serif", ascent: 0.9, descent: -0.2 } };
  const glyphs = (items: ReturnType<typeof item>[]) => glyphsFromItems(items, styles, [1, 0, 0, -1, 0, 800], even);

  it("takes the line in the biggest type, not a big page number", () => {
    const g = glyphs([item("Informe anual", 50, 80, 20), item("Texto del cuerpo", 50, 120, 10), item("12", 500, 760, 40)]);
    expect(titleOf(g)).toBe("Informe anual");
  });

  it("takes the topmost of two titles of the same size, and nothing on a page without words", () => {
    expect(titleOf(glyphs([item("Segundo", 50, 300, 18), item("Primero", 50, 100, 18)]))).toBe("Primero");
    expect(titleOf(glyphs([item("3", 50, 100, 30), item("—", 50, 200, 12)]))).toBeNull();
    expect(titleOf([])).toBeNull();
    expect(titleOf(glyphs([item("x".repeat(120), 10, 100, 12)]))!.length).toBe(80);
  });
});

/* ---------- Store ---------- */

const fake = (id: string, pages: number, extra: Partial<SourceDoc> = {}): SourceDoc =>
  ({
    id,
    name: `${id}.pdf`,
    bytes: new Uint8Array(),
    proxy: {} as never,
    lib: Promise.resolve({} as never),
    sizes: Array.from({ length: pages }, () => ({ width: 595, height: 842, rotate: 0 })),
    ...extra,
  }) as SourceDoc;
const run = (s: State, ...actions: Action[]) => actions.reduce(reducer, s);
const rect = (id: string, pageId: string): Ann => ({ id, pageId, kind: "rect", x: 10, y: 10, w: 50, h: 20, color: "#000000", width: 2, fill: false });

describe("store: pages and the document", () => {
  it("takes the first file's bookmarks and properties as a starting point, not an edit", () => {
    const s = run(initialState, {
      type: "add",
      docs: [fake("a", 3, { outline: [{ title: "Inicio", index: 0, level: 0 }, { title: "Fin", index: 2, level: 1 }], info: { title: "Informe", author: "Ana" } })],
    });
    expect(s.doc.bookmarks.map((b) => [b.title, s.pages.findIndex((p) => p.id === b.pageId), b.level])).toEqual([
      ["Inicio", 0, 0],
      ["Fin", 2, 1],
    ]);
    expect(s.doc.meta).toEqual({ title: "Informe", author: "Ana", subject: "", keywords: "" });
    expect(isDirty(s)).toBe(false);
    expect(s.past).toHaveLength(0);
  });

  it("puts an inserted file's pages and bookmarks where they go", () => {
    const one = run(initialState, { type: "add", docs: [fake("a", 2, { outline: [{ title: "A1", index: 0, level: 0 }, { title: "A2", index: 1, level: 0 }] })] });
    const s = run(one, { type: "add", docs: [fake("b", 2, { outline: [{ title: "B1", index: 0, level: 0 }], info: { title: "No cuenta" } })], at: 1 });
    expect(s.pages.map((p) => p.docId)).toEqual(["a", "b", "b", "a"]);
    expect(s.doc.bookmarks.map((b) => b.title)).toEqual(["A1", "B1", "A2"]);
    expect(s.doc.meta.title).toBe("");
    expect(s.selected).toEqual([s.pages[1].id, s.pages[2].id]);
    expect(isDirty(s)).toBe(true);
    expect(run(s, { type: "undo" }).pages.map((p) => p.docId)).toEqual(["a", "a"]);
  });

  it("duplicates pages right after each one, with copies of their annotations", () => {
    const s0 = run(initialState, { type: "add", docs: [fake("a", 3)] });
    const [p0, , p2] = s0.pages;
    const s1 = run(s0, { type: "addAnn", ann: rect("r1", p0.id) });
    const s = run(s1, { type: "duplicate", ids: [p0.id, p2.id] });
    expect(s.pages.map((p) => p.index)).toEqual([0, 0, 1, 2, 2]);
    expect(new Set(s.pages.map((p) => p.id)).size).toBe(5);
    const copy = s.pages[1];
    const copied = s.anns.filter((a) => a.pageId === copy.id);
    expect(copied).toHaveLength(1);
    expect(copied[0].id).not.toBe("r1");
    expect(s.selected).toEqual([s.pages[1].id, s.pages[4].id]);
    expect(run(s, { type: "duplicate", ids: ["nope"] })).toBe(s);
    expect(run(s, { type: "undo" }).pages).toHaveLength(3);
  });

  it("crops and uncrops pages, one undo step each", () => {
    const s0 = run(initialState, { type: "add", docs: [fake("a", 2)] });
    const [a, b] = s0.pages;
    const box = { x: 10, y: 10, w: 300, h: 400 };
    const s1 = run(s0, { type: "crop", crops: { [a.id]: box, [b.id]: null } });
    expect(s1.pages[0].crop).toEqual(box);
    expect(s1.pages[1]).not.toHaveProperty("crop");
    expect(run(s1, { type: "crop", crops: { [b.id]: null } })).toBe(s1);
    const s2 = run(s1, { type: "crop", crops: { [a.id]: null } });
    expect(s2.pages[0]).not.toHaveProperty("crop");
    expect(run(s2, { type: "undo" }).pages[0].crop).toEqual(box);
  });

  it("changes document settings only when they really change", () => {
    const s0 = run(initialState, { type: "add", docs: [fake("a", 1)] });
    const header = { ...DEFAULT_HEADER };
    const s1 = run(s0, { type: "setDoc", patch: { header } });
    expect(s1.doc.header).toEqual(header);
    expect(isDirty(s1)).toBe(true);
    expect(run(s1, { type: "setDoc", patch: { header: { ...header } } })).toBe(s1);
    const s2 = run(s1, { type: "undo" });
    expect(s2.doc.header).toBeNull();
    expect(isDirty(s2)).toBe(false);
  });
});

/* ---------- Export ---------- */

const refs = (doc: SourceDoc): PageRef[] => doc.sizes.map((_, index) => ({ id: `${doc.id}-p${index}`, docId: doc.id, index, rotation: 0 }));
const settings = (patch: Partial<DocSettings>): DocSettings => ({ ...EMPTY_SETTINGS, ...patch });

describe("export: pages and the document", () => {
  it("writes the crop as the page's crop box, as seen", async () => {
    const anexo = await loadDoc(fixture("anexo.pdf"));
    const [a, b] = refs(anexo);
    const crop = { x: 50, y: 60, w: 400, h: 500 };
    const { bytes } = await buildPdf([{ ...a, crop }, { ...b, crop, rotation: 90 }], { [anexo.id]: anexo });
    const out = await PDFDocument.load(bytes);
    const H = anexo.sizes[0].height;
    for (const p of out.getPages()) {
      const c = p.getCropBox();
      expect(c.x).toBeCloseTo(50);
      expect(c.y).toBeCloseTo(H - 60 - 500);
      expect(c.width).toBeCloseTo(400);
      expect(c.height).toBeCloseTo(500);
      expect(p.node.get(PDFName.of("TrimBox"))).toBeUndefined();
    }
  });

  it("writes headers, numbers and the watermark as real text on each page", async () => {
    const anexo = await loadDoc(fixture("anexo.pdf"));
    const header = { ...DEFAULT_HEADER, skipFirst: true, slots: { ...DEFAULT_HEADER.slots, bc: "Página {n} de {total}", tl: "{archivo} — {fecha}" } };
    const { bytes } = await buildPdf(refs(anexo), { [anexo.id]: anexo }, [], undefined, {
      settings: settings({ header, watermark: { ...DEFAULT_WATERMARK, text: "COPIA ñ" } }),
      date: "1 de enero de 2027",
    });
    const texts = await pageTexts(bytes);
    expect(texts[0]).not.toContain("Página 1 de");
    expect(texts[0]).toContain("COPIA ñ");
    expect(texts[1]).toContain("Página 1 de 2");
    expect(texts[2]).toContain("Página 2 de 2");
    expect(texts[2]).toContain("1 de enero de 2027");
    expect(texts[2]).toContain("COPIA ñ");
  });

  it("writes bookmarks as the PDF's outline, nested, and reads them back", async () => {
    const anexo = await loadDoc(fixture("anexo.pdf"));
    const pages = refs(anexo);
    const bookmarks: Bookmark[] = [
      { id: "1", title: "Introducción «ñ»", pageId: pages[0].id, level: 0 },
      { id: "2", title: "Detalle", pageId: pages[1].id, level: 1 },
      { id: "3", title: "Gone", pageId: "missing", level: 0 },
      { id: "4", title: "Cierre", pageId: pages[2].id, level: 0 },
    ];
    const { bytes } = await buildPdf(pages, { [anexo.id]: anexo }, [], undefined, { settings: settings({ bookmarks }) });
    const out = await PDFDocument.load(bytes);
    expect(out.catalog.get(PDFName.of("PageMode"))).toEqual(PDFName.of("UseOutlines"));
    const root = out.catalog.lookup(PDFName.of("Outlines"), PDFDict);
    const first = root.lookup(PDFName.of("First"), PDFDict);
    expect(first.lookup(PDFName.of("Title"), PDFHexString).decodeText()).toBe("Introducción «ñ»");

    const proxy = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    expect(await readOutline(proxy)).toEqual([
      { title: "Introducción «ñ»", index: 0, level: 0 },
      { title: "Detalle", index: 1, level: 1 },
      { title: "Cierre", index: 2, level: 0 },
    ]);
    await proxy.loadingTask.destroy();
  });

  it("writes the document's properties and reads them back", async () => {
    const anexo = await loadDoc(fixture("anexo.pdf"));
    const meta = { title: "Anexo firmado", author: "Ana Pérez", subject: "Inventario", keywords: "anexo, inventario; 2026" };
    const { bytes } = await buildPdf(refs(anexo), { [anexo.id]: anexo }, [], undefined, { settings: settings({ meta }) });
    const out = await PDFDocument.load(bytes);
    expect(out.getTitle()).toBe("Anexo firmado");
    expect(out.getAuthor()).toBe("Ana Pérez");
    expect(out.getSubject()).toBe("Inventario");
    const proxy = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    const info = await readInfo(proxy);
    expect(info).toMatchObject({ title: "Anexo firmado", author: "Ana Pérez", subject: "Inventario" });
    expect(info.keywords?.split(/\s+/)).toEqual(["anexo", "inventario", "2026"]);
    await proxy.loadingTask.destroy();
  });
});

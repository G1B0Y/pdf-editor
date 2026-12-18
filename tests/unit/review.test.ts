import { describe, expect, it } from "vitest";
import { glyphsFromItems, type Measure } from "../../src/annotations/highlightText";
import { findInPage, fold, indexPage, pageHits } from "../../src/search/search";
import { STRIKE_AT, UNDERLINE_AT, bbox, fitTo, markLine, translate } from "../../src/annotations/geometry";
import { STAMP, stampColor, stampDate, stampFrame, stampLayout, stampScale, stampSize } from "../../src/annotations/stamps";
import { commentItems } from "../../src/components/CommentsPanel";
import { NOTE_SIZE, type Ann, type NoteAnn, type StampAnn } from "../../src/annotations/types";
import { initialState, reducer, type SourceDoc } from "../../src/store";

const even: Measure = (text) => [...text].map(() => 1);
const viewport = [1, 0, 0, -1, 0, 600];
const item = (str: string, x: number, baseline: number, width: number) => ({ str, transform: [12, 0, 0, 12, x, 600 - baseline], width, fontName: "f1" });
const styles = { f1: { fontFamily: "serif", ascent: 0.9, descent: -0.2 } };

/** "Acción del" on one line, "Estado." on the next, and "eﬁcaz" with a ligature. */
const glyphs = glyphsFromItems(
  [item("Acción del", 50, 100, 60), item("Estado.", 50, 116, 42), item("eﬁcaz", 50, 132, 30)],
  styles,
  viewport,
  even,
);
const page = indexPage(glyphs);

describe("search", () => {
  it("folds accents and case away", () => {
    expect(fold("Ñandú ÁRBOL")).toBe("nandu arbol");
  });

  it("reads the page as it reads, a space between words and lines", () => {
    expect(page.text).toBe("accion del estado. eficaz");
    // Each letter points back to its character; the added spaces point nowhere.
    expect(page.map[page.text.indexOf("estado")]).toBe(glyphs.findIndex((g) => g.ch === "E"));
    expect(page.map[page.text.indexOf(" estado")]).toBe(-1);
  });

  it("finds words without minding accents, case or line breaks", () => {
    expect(findInPage(page, "ACCION")).toHaveLength(1);
    expect(findInPage(page, "acción")).toHaveLength(1);
    expect(findInPage(page, "del   estado")).toHaveLength(1); // across the line break
    expect(findInPage(page, "fic")).toHaveLength(1); // inside the ligature
    expect(findInPage(page, "e")).toHaveLength(3); // dEl, Estado, Eficaz
    expect(findInPage(page, "   ")).toEqual([]);
    expect(findInPage(page, "nada")).toEqual([]);
  });

  it("gives a box per line and the words as written on the page", () => {
    const [hit] = pageHits("p1", glyphs, page, "del estado");
    expect(hit.text).toBe("del Estado");
    expect(hit.rects).toHaveLength(2);
    expect(hit.rects[1].y).toBeGreaterThan(hit.rects[0].y);
    expect(hit.dir).toEqual([1, 0]);
  });
});

describe("underline and strike-through", () => {
  const r = { x: 10, y: 100, w: 80, h: 20 };

  it("draws under the letters, or through their middle, along the line", () => {
    const u = markLine(r, undefined, UNDERLINE_AT);
    expect(u).toMatchObject({ x1: 10, x2: 90 });
    expect(u.y1).toBeCloseTo(100 + 20 * UNDERLINE_AT);
    expect(u.y1).toBe(u.y2);
    const s = markLine(r, [1, 0], STRIKE_AT);
    expect(s.y1).toBeLessThan(u.y1);
    expect(u.thickness).toBeGreaterThan(0.75);
  });

  it("follows text that runs down or up the page, its top where its letters point", () => {
    const tall = { x: 100, y: 10, w: 20, h: 80 };
    // Running down (rotated clockwise): the letters' tops face right, so the underline is on the left.
    const down = markLine(tall, [0, 1], UNDERLINE_AT);
    expect(down.x1).toBeCloseTo(100 + 20 * (1 - UNDERLINE_AT));
    expect(down).toMatchObject({ y1: 10, y2: 90 });
    // Running up: tops face left, the underline on the right.
    const up = markLine(tall, [0, -1], UNDERLINE_AT);
    expect(up.x1).toBeCloseTo(100 + 20 * UNDERLINE_AT);
    // Upside down: under the letters is the top of the box.
    expect(markLine(r, [-1, 0], UNDERLINE_AT).y1).toBeCloseTo(100 + 20 * (1 - UNDERLINE_AT));
  });

  it("moves and resizes with every line it marks", () => {
    const a: Ann = { id: "u", pageId: "p", kind: "underline", color: "#000000", x: 10, y: 10, w: 100, h: 40, rects: [{ x: 10, y: 10, w: 100, h: 18 }, { x: 10, y: 32, w: 50, h: 18 }] };
    const moved = translate(a, 5, 7) as typeof a;
    expect(moved.rects![1]).toEqual({ x: 15, y: 39, w: 50, h: 18 });
    const big = fitTo(a, bbox(a), { x: 10, y: 10, w: 200, h: 80 }) as typeof a;
    expect(big.rects![1].w).toBeCloseTo(100);
  });
});

describe("stamps", () => {
  const measure = (t: string, size: number) => t.length * size * 0.6;

  it("takes its colour from the preset, whatever the case", () => {
    expect(stampColor("Aprobado")).toBe("#2e7d32");
    expect(stampColor(" rechazado ")).toBe("#c62828");
    expect(stampColor("Visto bueno", "#123456")).toBe("#123456");
  });

  it("is as wide as its word, taller with a date, and scales as a whole", () => {
    const plain = stampSize("Pagado", undefined, measure);
    expect(plain.h).toBe(STAMP.heightPlain);
    expect(plain.w).toBeCloseTo("PAGADO".length * STAMP.label * 0.6 + STAMP.padX * 2);
    const dated = stampSize("Pagado", "18 dic 2026", measure);
    expect(dated.h).toBe(STAMP.heightDated);
    const double = stampSize("Pagado", "18 dic 2026", measure, 2);
    expect(double.w).toBeCloseTo(dated.w * 2);
    expect(stampScale({ h: double.h, date: "x" })).toBeCloseTo(2);
  });

  it("lays out its word and date inside the frame at any scale", () => {
    for (const k of [1, 2.5]) {
      const a = { h: STAMP.heightDated * k, date: "1 ene 2027" };
      const l = stampLayout(a);
      expect(l.label).toBeCloseTo(STAMP.label * k);
      expect(l.labelBaseline).toBeGreaterThan(l.label * 0.72);
      expect(l.labelBaseline).toBeLessThan(l.dateBaseline - l.date);
      expect(l.dateBaseline).toBeLessThan(a.h);
    }
    const plain = stampLayout({ h: STAMP.heightPlain, date: undefined });
    expect(plain.labelBaseline).toBeCloseTo(STAMP.heightPlain / 2 + plain.label * 0.36);
  });

  it("frames itself inside its box with rounded corners", () => {
    const d = stampFrame({ x: 10, y: 20, w: 100, h: 34, date: undefined });
    const nums = d.match(/-?\d+(\.\d+)?/g)!.map(Number);
    const xs = nums.filter((_, i) => i % 2 === 0);
    const ys = nums.filter((_, i) => i % 2 === 1);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(10);
    expect(Math.max(...xs)).toBeLessThanOrEqual(110);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(20);
    expect(Math.max(...ys)).toBeLessThanOrEqual(54);
    expect(d).toMatch(/Q/);
  });

  it("dates in Spanish, short, without dots", () => {
    expect(stampDate(new Date(2026, 11, 18))).toBe("18 dic 2026");
  });
});

describe("comments", () => {
  const note = (id: string, pageId: string, y: number): NoteAnn => ({ id, pageId, kind: "note", x: 10, y, text: id, color: "#f5c400", author: "", date: "2026-12-18T10:00:00Z" });
  const pages = [
    { id: "p1", docId: "d", index: 0, rotation: 0 },
    { id: "p2", docId: "d", index: 1, rotation: 0 },
  ];

  it("lists notes and marked text by page, then top to bottom; shapes and free marks are left out", () => {
    const anns: Ann[] = [
      note("n2", "p2", 50),
      note("n1b", "p1", 300),
      { id: "u", pageId: "p1", kind: "underline", color: "#000000", x: 10, y: 100, w: 50, h: 18, rects: [{ x: 10, y: 100, w: 50, h: 18 }], text: "palabra" },
      { id: "free", pageId: "p1", kind: "highlight", color: "#ffe14d", x: 10, y: 10, w: 50, h: 18 },
      { id: "r", pageId: "p1", kind: "rect", x: 0, y: 0, w: 5, h: 5, color: "#000000", width: 1, fill: false },
      note("gone", "p9", 0),
    ];
    expect(commentItems(anns, pages).map((i) => [i.ann.id, i.page])).toEqual([
      ["u", 0],
      ["n1b", 0],
      ["n2", 1],
    ]);
  });

  it("a note is a fixed-size icon that moves but does not stretch", () => {
    const n = note("n", "p1", 40);
    expect(bbox(n)).toEqual({ x: 10, y: 40, w: NOTE_SIZE, h: NOTE_SIZE });
    const moved = fitTo(n, bbox(n), { x: 30, y: 60, w: 80, h: 80 }) as NoteAnn;
    expect(bbox(moved)).toEqual({ x: 30, y: 60, w: NOTE_SIZE, h: NOTE_SIZE });
  });

  it("adds several annotations as one step that one undo takes back", () => {
    const doc = { id: "d", name: "d.pdf", bytes: new Uint8Array(), proxy: {}, lib: Promise.resolve({}), sizes: [{ width: 595, height: 842, rotate: 0 }] } as unknown as SourceDoc;
    let s = reducer(initialState, { type: "add", docs: [doc] });
    const pid = s.pages[0].id;
    const stamp: StampAnn = { id: "s", pageId: pid, kind: "stamp", label: "Pagado", color: "#2e7d32", x: 0, y: 0, w: 100, h: 34 };
    s = reducer(s, { type: "addAnns", anns: [note("a", pid, 0), stamp] });
    expect(s.anns.map((a) => a.id)).toEqual(["a", "s"]);
    expect(s.annSel).toBeNull();
    expect(reducer(s, { type: "addAnns", anns: [] })).toBe(s);
    s = reducer(s, { type: "undo" });
    expect(s.anns).toHaveLength(0);
  });
});

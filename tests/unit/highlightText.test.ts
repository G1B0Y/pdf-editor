import { describe, expect, it } from "vitest";
import { glyphAt, glyphsFromItems, glyphsFromLines, rangeRects, rangeText, wordAt, type Measure } from "../../src/annotations/highlightText";
import { fitTo, translate } from "../../src/annotations/geometry";
import type { MarkerAnn } from "../../src/annotations/types";
import { fixture } from "./helpers";
import { getDocument } from "pdfjs-dist";

/** Every character equally wide: positions are easy to reason about. */
const even: Measure = (text) => [...text].map(() => 1);

/** A page 600 points tall, two lines of 12-point text: "Hola mundo" at y=100 and "otra línea" at y=116. */
const viewport = [1, 0, 0, -1, 0, 600];
const item = (str: string, x: number, baseline: number, width: number) => ({
  str,
  transform: [12, 0, 0, 12, x, 600 - baseline],
  width,
  fontName: "f1",
});
const styles = { f1: { fontFamily: "serif", ascent: 0.9, descent: -0.2 } };
const glyphs = glyphsFromItems([item("Hola mundo", 50, 100, 60), item(" ", 110, 100, 3), item("otra línea", 50, 116, 60)], styles, viewport, even);

describe("highlighting the page's text", () => {
  it("places every character of a run, spread over its width", () => {
    expect(glyphs.map((g) => g.ch).join("")).toBe("Hola mundootra línea");
    expect(glyphs[0].x0).toBeCloseTo(50);
    expect(glyphs[9].x1).toBeCloseTo(110);
    // Ascent and descent of the font, in points.
    expect(glyphs[0].top).toBeCloseTo(100 - 0.9 * 12);
    expect(glyphs[0].bottom).toBeCloseTo(100 + 0.2 * 12);
  });

  it("spreads by how wide each character is", () => {
    const wide: Measure = (t) => [...t].map((c) => (c === "m" ? 3 : 1));
    const g = glyphsFromItems([item("mi", 0, 100, 40)], styles, viewport, wide);
    expect(g[0].x1 - g[0].x0).toBeCloseTo(30);
    expect(g[1].x1 - g[1].x0).toBeCloseTo(10);
  });

  it("skips slanted text, empty runs and odd metrics", () => {
    const k = 12 / Math.SQRT2;
    const slanted = { ...item("abc", 0, 100, 30), transform: [k, k, -k, k, 10, 10] };
    const g = glyphsFromItems([slanted, item("", 0, 0, 0), item("x", 0, 0, 0)], styles, viewport, even);
    expect(g).toHaveLength(0);
    const odd = glyphsFromItems([item("a", 0, 100, 6)], { f1: { ascent: 5, descent: 0 } }, viewport, even);
    expect(odd[0].top).toBeCloseTo(100 - 12); // ascent kept to at most 1 em
  });

  it("finds the character under a point, and only near text when asked", () => {
    expect(glyphs[glyphAt(glyphs, 51, 96)].ch).toBe("H");
    expect(glyphAt(glyphs, 300, 96, true)).toBe(-1);
    expect(glyphAt(glyphs, 300, 96)).toBe(9); // the closest: the end of the first line
    expect(glyphs[glyphAt(glyphs, 51, 112)].ch).toBe("o"); // second line
  });

  it("marks a word with a click, without the spaces around it", () => {
    const i = glyphAt(glyphs, 82, 96); // inside "mundo"
    const [a, b] = wordAt(glyphs, i);
    expect(rangeText(glyphs, a, b)).toBe("mundo");
  });

  it("makes one box per line, joining words, in either drag direction", () => {
    const from = glyphAt(glyphs, 81, 96); // "m"
    const to = glyphAt(glyphs, 65, 112); // "r" of "otra"
    const rects = rangeRects(glyphs, from, to);
    expect(rects).toHaveLength(2);
    expect(rects[0].x).toBeCloseTo(80);
    expect(rects[0].x + rects[0].w).toBeCloseTo(110);
    expect(rects[1].x).toBeCloseTo(50);
    expect(rangeRects(glyphs, to, from)).toEqual(rects);
    expect(rangeText(glyphs, from, to)).toBe("mundo otr");
  });

  it("a range of spaces only marks nothing", () => {
    const g = glyphsFromItems([item("a   b", 0, 100, 50)], styles, viewport, even);
    expect(rangeRects(g, 1, 3)).toEqual([]);
  });

  it("follows text that runs up or down the page, a box per line along it", () => {
    // Text turned a quarter: on screen it runs from the bottom of the page up.
    const up = (str: string, x: number, y: number) => ({ str, transform: [0, 12, -12, 0, x, 600 - y], width: 60, fontName: "f1" });
    const g = glyphsFromItems([up("Hola mundo", 100, 300), up("otra línea", 116, 300)], styles, viewport, even);
    expect(g).toHaveLength(20);
    // A word is found along the line.
    const i = glyphAt(g, 95, 300 - 35); // inside "mundo", going up from y=300
    expect(rangeText(g, ...wordAt(g, i))).toBe("mundo");
    // Across two lines: two tall, narrow boxes side by side.
    const rects = rangeRects(g, i, glyphAt(g, 111, 300 - 15));
    expect(rects).toHaveLength(2);
    for (const r of rects) expect(r.h).toBeGreaterThan(r.w);
    expect(rects[1].x).toBeGreaterThan(rects[0].x);
  });

  it("reads OCR lines too", () => {
    const g = glyphsFromLines([{ id: "o1", text: "Total", x0: 10, x1: 60, y: 200, size: 10 }], even);
    expect(g).toHaveLength(5);
    expect(rangeRects(g, 0, 4)[0]).toMatchObject({ x: 10, w: 50 });
  });

  it("moving or resizing a text highlight carries its line boxes", () => {
    const a: MarkerAnn = {
      id: "h",
      pageId: "p",
      kind: "highlight",
      color: "#ffe14d",
      x: 10,
      y: 10,
      w: 100,
      h: 40,
      rects: [
        { x: 10, y: 10, w: 100, h: 20 },
        { x: 10, y: 30, w: 50, h: 20 },
      ],
    };
    const moved = translate(a, 5, 7) as MarkerAnn;
    expect(moved.rects![1]).toEqual({ x: 15, y: 37, w: 50, h: 20 });
    const fit = fitTo(a, { x: 10, y: 10, w: 100, h: 40 }, { x: 0, y: 0, w: 200, h: 80 }) as MarkerAnn;
    expect(fit.rects![1]).toEqual({ x: 0, y: 40, w: 100, h: 40 });
  });

  it("finds the real characters of a PDF in the right places", async () => {
    const pdf = await getDocument({ data: fixture("carta.pdf") }).promise;
    const page = await pdf.getPage(1);
    const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const g = glyphsFromItems(tc.items as never, tc.styles as never, vp.transform, even);
    const text = g.map((x) => x.ch).join("");
    expect(text).toContain("Segundo");
    const i = text.indexOf("Segundo");
    const [a, b] = wordAt(g, i + 2);
    expect(rangeText(g, a, b)).toBe("Segundo");
    // Inside the page, top-left origin, a line of type tall.
    const r = rangeRects(g, a, b)[0];
    expect(r.x).toBeGreaterThan(0);
    expect(r.y).toBeGreaterThan(0);
    expect(r.y + r.h).toBeLessThan(vp.height);
    expect(r.h).toBeGreaterThan(8);
    expect(r.h).toBeLessThan(20);
    await pdf.loadingTask.destroy();
  });
});

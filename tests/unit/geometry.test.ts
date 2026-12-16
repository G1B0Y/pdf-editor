import { describe, expect, it } from "vitest";
import { arrowHead, bbox, clampBox, fitTo, resizeBox, simplify, smoothPath, translate, union, unrotate } from "../../src/annotations/geometry";
import { baselines, layoutText, wrapText } from "../../src/annotations/text";
import type { Ann, TextAnn } from "../../src/annotations/types";
import { fieldFontSize, type Widget } from "../../src/forms/fields";
import { fileSize, pagesLabel } from "../../src/lib/format";
import { displaySize } from "../../src/lib/pdf";
import { stripExt } from "../../src/lib/export";

/** Every letter is 10 units wide, spaces too. */
const mono = (s: string) => s.length * 10;

describe("wrapText", () => {
  it("keeps explicit line breaks and never wraps without a width", () => {
    expect(wrapText("uno dos\ntres", null, mono)).toEqual(["uno dos", "tres"]);
    expect(wrapText("", null, mono)).toEqual([""]);
    expect(wrapText("a\n\nb", 100, mono)).toEqual(["a", "", "b"]);
  });

  it("wraps words that do not fit", () => {
    expect(wrapText("uno dos tres cuatro", 80, mono)).toEqual(["uno dos", "tres", "cuatro"]);
  });

  it("splits a word longer than the box, wherever it falls in the line", () => {
    expect(wrapText("abcdefghijkl", 50, mono)).toEqual(["abcde", "fghij", "kl"]);
    const lines = wrapText("ok abcdefghijkl fin", 50, mono);
    expect(lines.every((l) => mono(l) <= 50)).toBe(true);
    expect(lines.join("")).toBe("okabcdefghijklfin");
  });

  it("does not lose text or produce lines wider than the box", () => {
    const text = "La declaración anual   correspondiente al ejercicio 2026 deberá presentarse\nantes del 31 de marzo supercalifragilisticoespialidoso.";
    for (const w of [30, 55, 90, 200]) {
      const lines = wrapText(text, w, mono);
      for (const l of lines) expect(mono(l)).toBeLessThanOrEqual(Math.max(w, 10));
      expect(lines.join("").replace(/\s/g, "")).toBe(text.replace(/\s/g, ""));
    }
  });
});

describe("text layout", () => {
  const ann: TextAnn = { id: "t", pageId: "p", kind: "text", x: 0, y: 0, w: null, text: "Hola\nmundo", font: "sans", size: 10, bold: false, italic: false, color: "#000000" };
  it("puts baselines one line height apart, inside the first line", () => {
    const b = baselines(ann, 3);
    expect(b[1] - b[0]).toBeCloseTo(12);
    expect(b[0]).toBeGreaterThan(0);
    expect(b[0]).toBeLessThan(12);
    expect(baselines({ ...ann, leading: 2 }, 2)[1] - baselines({ ...ann, leading: 2 }, 2)[0]).toBeCloseTo(20);
  });
  it("sizes an unwrapped box to its longest line", () => {
    const l = layoutText(ann, mono);
    expect(l.lines).toEqual(["Hola", "mundo"]);
    expect(l.width).toBe(50);
    expect(l.height).toBeCloseTo(24);
    expect(layoutText({ ...ann, text: "" }, mono).width).toBe(5);
  });
});

describe("geometry", () => {
  const rect: Ann = { id: "r", pageId: "p", kind: "rect", x: 10, y: 20, w: 30, h: 40, color: "#000", width: 2, fill: false };
  const ink: Ann = { id: "i", pageId: "p", kind: "ink", color: "#000", width: 2, paths: [[[0, 0], [10, 5]], [[20, 30]]] };
  const arrow: Ann = { id: "a", pageId: "p", kind: "arrow", x1: 50, y1: 10, x2: 10, y2: 40, color: "#000", width: 2 };

  it("measures boxes of every kind", () => {
    expect(bbox(rect)).toEqual({ x: 10, y: 20, w: 30, h: 40 });
    expect(bbox(ink)).toEqual({ x: -1, y: -1, w: 22, h: 32 });
    expect(bbox(arrow)).toEqual({ x: 10, y: 10, w: 40, h: 30 });
    expect(union([{ x: 0, y: 0, w: 1, h: 1 }, { x: 5, y: -2, w: 1, h: 1 }])).toEqual({ x: 0, y: -2, w: 6, h: 3 });
  });

  it("moves every kind", () => {
    expect(bbox(translate(rect, 5, -5))).toEqual({ x: 15, y: 15, w: 30, h: 40 });
    expect(bbox(translate(ink, 1, 1))).toEqual({ x: 0, y: 0, w: 22, h: 32 });
    expect(bbox(translate(arrow, -10, 0))).toEqual({ x: 0, y: 10, w: 40, h: 30 });
  });

  it("fits shapes into a new box", () => {
    const to = { x: 0, y: 0, w: 60, h: 80 };
    expect(bbox(fitTo(rect, bbox(rect), to))).toEqual(to);
    const a = fitTo(arrow, bbox(arrow), { x: 0, y: 0, w: 80, h: 60 });
    expect(bbox(a)).toEqual({ x: 0, y: 0, w: 80, h: 60 });
    // A zero-size source does not divide by zero.
    const flat: Ann = { ...arrow, y2: 10 } as Ann;
    const f = fitTo(flat, bbox(flat), { x: 0, y: 0, w: 10, h: 10 });
    expect(Number.isFinite((f as { y1: number }).y1)).toBe(true);
  });

  it("resizes from any handle, flips past the opposite edge, and keeps a minimum", () => {
    const b = { x: 10, y: 10, w: 100, h: 50 };
    expect(resizeBox(b, "se", 10, 10, false)).toEqual({ x: 10, y: 10, w: 110, h: 60 });
    expect(resizeBox(b, "nw", 10, 10, false)).toEqual({ x: 20, y: 20, w: 90, h: 40 });
    expect(resizeBox(b, "e", -150, 0, false)).toEqual({ x: -40, y: 10, w: 50, h: 50 });
    expect(resizeBox(b, "s", 0, -50, false).h).toBe(4);
    const r = resizeBox(b, "se", 100, 0, true);
    expect(r.w / r.h).toBeCloseTo(2);
  });

  it("builds paths that are valid with one, two and many points", () => {
    expect(smoothPath([])).toBe("");
    expect(smoothPath([[1, 2]])).toMatch(/^M1 2L/);
    expect(smoothPath([[0, 0], [5, 5], [10, 0], [15, 5]])).toMatch(/^M0 0(Q[\d. -]+)+L15 5$/);
    expect(arrowHead(0, 0, 10, 0, 2)).toMatch(/^M10 0L.*Z$/);
    expect(arrowHead(0, 0, 0, 0, 2)).not.toContain("NaN");
  });

  it("simplifies strokes but keeps both ends", () => {
    const pts = [[0, 0], [0.1, 0], [0.2, 0], [5, 0], [5.1, 0]];
    const s = simplify(pts);
    expect(s[0]).toBe(pts[0]);
    expect(s.at(-1)).toBe(pts.at(-1));
    expect(s.length).toBeLessThan(pts.length);
  });

  it("undoes a page turn exactly", () => {
    expect(unrotate(1, 2, 0)).toEqual([1, 2]);
    expect(unrotate(1, 2, 90).map(Math.round)).toEqual([2, -1]);
    expect(unrotate(1, 2, 180).map(Math.round)).toEqual([-1, -2]);
    expect(unrotate(1, 2, 270).map(Math.round)).toEqual([-2, 1]);
  });

  it("keeps a dragged box reachable on the page", () => {
    expect(clampBox({ x: -500, y: 900, w: 50, h: 50 }, 600, 800)).toEqual({ x: -42, y: 792, w: 50, h: 50 });
  });

  it("swaps sides for turned pages", () => {
    const s = { width: 600, height: 800, rotate: 90 };
    expect(displaySize(s, 0)).toEqual({ width: 800, height: 600 });
    expect(displaySize(s, 90)).toEqual({ width: 600, height: 800 });
    expect(displaySize(s, 270)).toEqual({ width: 600, height: 800 });
  });
});

describe("form field sizes", () => {
  const w = (o: Partial<Widget>): Widget => ({ kind: "text", box: { x: 0, y: 0, w: 200, h: 20 }, turn: 0, fontSize: 0, multiline: false, ...o }) as Widget;
  it("fits single lines and respects a size that fits", () => {
    expect(fieldFontSize(w({}))).toBe(13);
    expect(fieldFontSize(w({ fontSize: 10 }))).toBe(10);
    expect(fieldFontSize(w({ fontSize: 40 }))).toBe(14);
    expect(fieldFontSize(w({ box: { x: 0, y: 0, w: 20, h: 200 }, turn: 90 }))).toBe(13);
  });
  it("never gives a size too small to read or zero", () => {
    expect(fieldFontSize(w({ box: { x: 0, y: 0, w: 50, h: 3 } }))).toBeGreaterThanOrEqual(4);
    expect(fieldFontSize(w({ box: { x: 0, y: 0, w: 50, h: 3 }, fontSize: 12 }))).toBeGreaterThanOrEqual(4);
  });
  it("uses the file's size for multiline unless absurd", () => {
    expect(fieldFontSize(w({ multiline: true, fontSize: 9 }))).toBe(9);
    expect(fieldFontSize(w({ multiline: true, fontSize: 69 }))).toBe(11);
    expect(fieldFontSize(w({ multiline: true }))).toBe(11);
  });
});

describe("labels", () => {
  it("formats counts, sizes and names", () => {
    expect(pagesLabel(1)).toBe("1 página");
    expect(pagesLabel(0)).toBe("0 páginas");
    expect(fileSize(10)).toBe("1 KB");
    expect(fileSize(3.5 * 1024 * 1024)).toBe("3,5 MB");
    expect(stripExt("Contrato.PDF")).toBe("Contrato");
    expect(stripExt("informe.pdf.pdf")).toBe("informe.pdf");
  });
});

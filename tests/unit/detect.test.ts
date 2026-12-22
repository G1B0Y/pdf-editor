import { describe, expect, it } from "vitest";
import { findShapes, labelFor, purpose, suggest } from "../../src/forms/detect";
import type { Glyph } from "../../src/annotations/highlightText";

/** A white page `w`×`h` points at 2 px per point, with ink drawn in points. */
function page(w: number, h: number) {
  const s = 2;
  const W = w * s;
  const H = h * s;
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  const fill = (x: number, y: number, ww: number, hh: number) => {
    for (let yy = Math.round(y * s); yy < Math.round((y + hh) * s); yy++)
      for (let xx = Math.round(x * s); xx < Math.round((x + ww) * s); xx++) {
        const i = (yy * W + xx) * 4;
        data[i] = data[i + 1] = data[i + 2] = 20;
      }
  };
  return {
    img: { width: W, height: H, data },
    line: (x: number, y: number, len: number) => fill(x, y, len, 0.8),
    vline: (x: number, y: number, len: number) => fill(x, y, 0.8, len),
    rect: (x: number, y: number, ww: number, hh: number) => {
      fill(x, y, ww, 0.8);
      fill(x, y + hh - 0.8, ww, 0.8);
      fill(x, y, 0.8, hh);
      fill(x + ww - 0.8, y, 0.8, hh);
    },
    fill,
  };
}

/** Characters of a line of text, 6 pt wide each, baseline at `y`. */
function text(s: string, x: number, y: number, size = 10): Glyph[] {
  return [...s].map((ch, i) => ({ ch, x0: x + i * 6, x1: x + i * 6 + 6, top: y - size, bottom: y, size, ux: 1, uy: 0, a0: x + i * 6, a1: x + i * 6 + 6, base: y }));
}

const near = (a: number, b: number) => Math.abs(a - b) < 2;

describe("finding fields on a flat form", () => {
  const p = page(400, 400);
  p.line(100, 40, 200); // a writing line
  p.rect(20, 80, 300, 24); // an empty box
  p.rect(20, 130, 10, 10); // a tick box
  p.rect(20, 160, 300, 60); // a tall box: several lines
  p.rect(20, 240, 200, 24);
  p.fill(30, 248, 60, 8); // a box with something written in it: not empty
  p.fill(20, 300, 300, 12); // a filled bar: not a field
  // a table of 2 columns × 2 rows under a heading row
  for (const y of [320, 340, 360]) p.line(20, y, 200);
  for (const x of [20, 120, 219.2]) p.vline(x, 320, 40.8);
  const shapes = findShapes(p.img, 2);

  it("finds lines, empty boxes, tick boxes and table cells, and nothing else", () => {
    const text = shapes.filter((s) => s.kind === "text");
    const ticks = shapes.filter((s) => s.kind === "checkbox");
    expect(ticks).toHaveLength(1);
    expect(near(ticks[0].box.x, 21) && near(ticks[0].box.w, 8.4)).toBe(true);
    const line = text.find((s) => near(s.box.x, 100));
    expect(line && near(line.box.w, 200) && near(line.box.y + line.box.h, 40)).toBe(true);
    expect(text.some((s) => near(s.box.y, 81) && near(s.box.w, 298) && !s.multiline)).toBe(true);
    expect(text.some((s) => near(s.box.y, 161) && s.multiline)).toBe(true);
    // The box with writing in it and the filled bar are not fields.
    expect(text.some((s) => near(s.box.y, 241))).toBe(false);
    expect(text.some((s) => s.box.y > 295 && s.box.y < 315)).toBe(false);
    // Four table cells, each between its own lines.
    const cells = text.filter((s) => s.box.y > 318);
    expect(cells).toHaveLength(4);
  });

  it("names fields from the label before them, after a tick box, or above", () => {
    const glyphs = [...text("Nombre:", 50, 38), ...text("Dirección", 20, 76), ...text("Acepto", 34, 139), ...text("Empresa", 24, 336)];
    const out = suggest(shapes, glyphs, []);
    const name = (y: number, x: number) => out.find((s) => near(s.box.x, x) && Math.abs(s.box.y - y) < 20)?.label;
    expect(name(25, 100)).toBe("Nombre");
    expect(name(81, 21)).toBe("Dirección");
    expect(name(131, 21)).toBe("Acepto");
    // The cells below a column heading take its name.
    expect(name(341, 21)).toBe("Empresa");
  });

  it("skips places that already have a field", () => {
    const out = suggest(shapes, [], [{ x: 21, y: 81, w: 298, h: 22 }]);
    expect(out.some((s) => near(s.box.y, 81))).toBe(false);
    expect(out.length).toBe(shapes.length - 1);
  });

  it("joins the pieces of a date line and reads what labels are for", () => {
    const d = page(300, 100);
    d.line(60, 50, 30);
    d.line(96, 50, 30);
    d.line(132, 50, 60);
    const s = findShapes(d.img, 2);
    expect(s).toHaveLength(1);
    expect(near(s[0].box.x, 60) && near(s[0].box.w, 132)).toBe(true);
    expect(labelFor(s[0].box, "text", [...text("Fecha:", 20, 48), ...text("/", 91, 48), ...text("/", 127, 48)])).toBe("Fecha");
    expect(purpose("Fecha")).toBe("date");
    expect(purpose("Firma del solicitante")).toBe("signature");
    expect(purpose("Correo electrónico")).toBe("email");
    expect(purpose("Teléfono")).toBe("phone");
    expect(purpose("Nombre")).toBeNull();
  });
});

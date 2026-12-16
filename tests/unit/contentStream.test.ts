import { describe, expect, it } from "vitest";
import { readContent, removeShows, type FontInfo } from "../../src/textedit/contentStream";

/** Every glyph half an em wide; F2 has unknown widths. */
const fonts = (res: string): FontInfo | null =>
  res === "F1" ? { baseFont: "Helvetica", bytes: 1, width: () => 500 } : res === "F2" ? { baseFont: "Mystery", bytes: 1, width: () => null } : null;

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder("latin1").decode(b);
const read = (s: string) => readContent(enc(s), fonts);

describe("readContent", () => {
  it("places a simple line", () => {
    const [op] = read("BT /F1 12 Tf 100 700 Td (Hello) Tj ET");
    expect(op).toMatchObject({ op: "Tj", x0: 100, y: 700, size: 12, baseFont: "Helvetica", upright: true });
    expect(op.x1).toBeCloseTo(130);
  });

  it("follows Tm, cm, q/Q, TL, T*, ' and \"", () => {
    const ops = read(
      "q 2 0 0 2 10 10 cm BT /F1 10 Tf 1 0 0 1 5 300 Tm 14 TL (a) Tj T* (b) Tj (c) ' 1 2 (d) \" ET Q BT /F1 10 Tf 0 0 Td (e) Tj ET",
    );
    expect(ops.map((o) => o.op)).toEqual(["Tj", "Tj", "'", '"', "Tj"]);
    expect(ops[0]).toMatchObject({ x0: 20, y: 610, size: 20 });
    expect(ops[1].y).toBeCloseTo(610 - 28);
    expect(ops[2].y).toBeCloseTo(610 - 56);
    expect(ops[3].y).toBeCloseTo(610 - 84);
    // After Q the matrix is back to identity.
    expect(ops[4]).toMatchObject({ x0: 0, y: 0, size: 10 });
  });

  it("measures TJ arrays with kerning, Tc, Tw and Tz", () => {
    const [plain] = read("BT /F1 10 Tf [(AB) -1000 (C)] TJ ET");
    expect(plain.x1 - plain.x0).toBeCloseTo(15 + 10);
    const [spaced] = read("BT /F1 10 Tf 1 Tc 2 Tw 50 Tz (A B) Tj ET");
    // (3 glyphs * 5 + 3 * Tc + 1 * Tw) * 0.5
    expect(spaced.x1 - spaced.x0).toBeCloseTo((15 + 3 + 2) * 0.5);
  });

  it("reads escaped and hex strings, and ignores comments and inline images", () => {
    const stream = [
      "% (not text) Tj",
      "BT /F1 10 Tf (paren \\) and \\( and \\\\) Tj ET",
      "BI /W 4 /H 1 /BPC 8 /CS /G ID \x00Tj) EI\nEI",
      "BT /F1 10 Tf <48656C6C6F> Tj ET",
      "BT /F1 10 Tf (multi\\\nline) Tj ET",
    ].join("\n");
    const ops = read(stream);
    expect(ops).toHaveLength(3);
    expect(ops[0].x1 - ops[0].x0).toBeCloseTo(5 * "paren ) and ( and \\".length);
    expect(ops[1].x1 - ops[1].x0).toBeCloseTo(25);
  });

  it("reads colours in gray, RGB and CMYK", () => {
    const ops = read("BT /F1 10 Tf 0.5 g (a) Tj 1 0 0 rg (b) Tj 0 0 0 1 k (c) Tj /CS0 cs 0 0 1 scn (d) Tj ET");
    expect(ops.map((o) => o.fill)).toEqual(["#808080", "#ff0000", "#000000", "#0000ff"]);
  });

  it("knows turned text is not upright", () => {
    const [op] = read("BT /F1 10 Tf 0 1 -1 0 100 100 Tm (abc) Tj ET");
    expect(op.upright).toBe(false);
  });

  it("survives broken or unknown input without throwing", () => {
    for (const s of ["", "BT", "ET ET Q Q Q", "BT /F9 12 Tf (x) Tj ET", "BT (unterminated", "[ [ [", "<< /A << >>", "1 2 3 4 5 6 7 cm Tj TJ"]) {
      expect(() => read(s)).not.toThrow();
    }
  });
});

describe("removeShows", () => {
  it("takes out text and keeps what follows exactly where it was", () => {
    const src = "BT /F1 10 Tf 100 700 Td (Hello) Tj ( world) Tj ET";
    const before = read(src);
    const out = removeShows(enc(src), [before[0]]);
    const after = readContent(out, fonts);
    expect(dec(out)).not.toContain("Hello");
    // The replacement moves the pen by the same distance, so " world" stays put.
    const world = after.find((o) => o.x0 > 100)!;
    expect(world.x0).toBeCloseTo(before[1].x0);
    expect(world.x1).toBeCloseTo(before[1].x1);
  });

  it("keeps the line move of ' when taking it out", () => {
    const src = "BT /F1 10 Tf 12 TL 0 100 Td (a) Tj (b) ' (c) ' ET";
    const ops = read(src);
    const after = readContent(removeShows(enc(src), [ops[1]]), fonts);
    const c = after.at(-1)!;
    expect(c.y).toBeCloseTo(ops[2].y);
  });

  it("hides text with unknown widths instead of moving anything", () => {
    const src = "BT /F2 10 Tf (secret) Tj ET";
    const out = dec(removeShows(enc(src), read(src)));
    expect(out).toMatch(/3 Tr .*\(secret\) Tj 0 Tr/);
  });

  it("does nothing with no operators and handles overlapping input", () => {
    const src = "BT /F1 10 Tf (a) Tj (b) Tj ET";
    expect(dec(removeShows(enc(src), []))).toBe(src);
    const ops = read(src);
    const out = removeShows(enc(src), [ops[1], ops[0], ops[0]]);
    expect(readContent(out, fonts).every((o) => o.op === "TJ")).toBe(true);
  });
});

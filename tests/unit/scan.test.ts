import { describe, expect, it } from "vitest";
import * as pdfjs from "pdfjs-dist";
import {
  detectQuad,
  edgeInk,
  enhance,
  estimateSkew,
  homography,
  inkMask,
  isConvex,
  luminance,
  otsu,
  rotate,
  specks,
  warp,
  type Quad,
  type Rgba,
} from "../../src/scan/enhance";
import { packBits, scanPdf } from "../../src/scan/pdf";

const W = 600;
const H = 800;

function page(bg = 255): Rgba {
  return { width: W, height: H, data: new Uint8ClampedArray(W * H * 4).fill(bg) };
}
function fill(img: Rgba, x0: number, y0: number, w: number, h: number, v: number | [number, number, number]) {
  const [r, g, b] = typeof v === "number" ? [v, v, v] : v;
  for (let y = Math.max(0, y0); y < Math.min(img.height, y0 + h); y++)
    for (let x = Math.max(0, x0); x < Math.min(img.width, x0 + w); x++) {
      const o = (y * img.width + x) * 4;
      img.data[o] = r;
      img.data[o + 1] = g;
      img.data[o + 2] = b;
      img.data[o + 3] = 255;
    }
}
/** Lines of "words": dark blocks with gaps, as text looks from afar. */
function text(img: Rgba, top = 80, lines = 20) {
  for (let l = 0; l < lines; l++) {
    let x = 60;
    let k = l;
    while (x < W - 80) {
      const word = 20 + ((k * 37) % 50);
      fill(img, x, top + l * 30, word, 12, 20);
      x += word + 10;
      k++;
    }
  }
  return img;
}
const grayAt = (img: Rgba, x: number, y: number) => img.data[(y * img.width + x) * 4];

describe("mejorar escaneos", () => {
  it("parte la tinta del papel", () => {
    const g = new Uint8Array(1000);
    g.fill(240, 0, 900);
    g.fill(30, 900);
    const t = otsu(g);
    expect(t).toBeGreaterThanOrEqual(30);
    expect(t).toBeLessThan(240);
    // A blank page has no ink.
    expect(inkMask(new Uint8Array(100).fill(250)).some(Boolean)).toBe(false);
  });

  it("encuentra cuánto se inclinan las líneas y las endereza", () => {
    const flat = text(page());
    expect(estimateSkew(luminance(flat), W, H)).toBe(0);
    for (const deg of [2.5, -4, 0.6, -11]) {
      // rotate(img, a) turns the picture by -a: lines that were level now lean by -a.
      const leaning = rotate(flat, -deg);
      const found = estimateSkew(luminance(leaning), W, H);
      expect(Math.abs(found - deg)).toBeLessThan(0.2);
      const straight = enhance(leaning, { quad: null, straighten: true, borders: false, specks: false, shadows: false, mode: "gray", dpi: 100 });
      expect(Math.abs(straight.angle - deg)).toBeLessThan(0.2);
      expect(estimateSkew(straight.data, W, H)).toBe(0);
    }
    // Nothing to go by: no turn.
    expect(estimateSkew(luminance(page()), W, H)).toBe(0);
  });

  it("encuentra la hoja en una foto y la pone derecha, del tamaño de la página", () => {
    const photo = page(60);
    const sheet: Quad = [
      [0.15, 0.1],
      [0.82, 0.14],
      [0.9, 0.92],
      [0.08, 0.86],
    ];
    // The sheet: the unit square sent through the map to the quad.
    const Hm = homography(sheet.map(([x, y]) => [x * (W - 1), y * (H - 1)]) as Array<[number, number]>);
    for (let v = 0; v <= 400; v++)
      for (let u = 0; u <= 400; u++) {
        const x = u / 400;
        const y = v / 400;
        const d = Hm[6] * x + Hm[7] * y + 1;
        const px = Math.round((Hm[0] * x + Hm[1] * y + Hm[2]) / d);
        const py = Math.round((Hm[3] * x + Hm[4] * y + Hm[5]) / d);
        // A dark mark near the sheet's top-left corner tells which way round it came out.
        fill(photo, px, py, 2, 2, x > 0.05 && x < 0.1 && y > 0.05 && y < 0.1 ? 0 : 245);
      }
    const q = detectQuad(photo)!;
    expect(q).not.toBeNull();
    q.forEach((c, i) => {
      expect(Math.abs(c[0] - sheet[i][0])).toBeLessThan(0.03);
      expect(Math.abs(c[1] - sheet[i][1])).toBeLessThan(0.03);
    });
    const flat = warp(photo, q);
    expect(grayAt(flat, Math.round(W * 0.075), Math.round(H * 0.075))).toBeLessThan(80);
    expect(grayAt(flat, 10, 10)).toBeGreaterThan(200);
    expect(grayAt(flat, W - 20, H - 20)).toBeGreaterThan(200);
    expect(grayAt(flat, W - 20, 20)).toBeGreaterThan(200);
    // A scan is all paper: nothing to cut.
    expect(detectQuad(text(page()))).toBeNull();
    // A page with a dark band across its top (a letterhead) is not a sheet on a desk.
    const letterhead = text(page());
    fill(letterhead, 0, 0, W, 60, 30);
    expect(detectQuad(letterhead)).toBeNull();
    expect(isConvex(sheet)).toBe(true);
    expect(isConvex([sheet[0], sheet[2], sheet[1], sheet[3]])).toBe(false);
  });

  it("quita los bordes oscuros y las manchas, pero no los puntos de las letras", () => {
    const img = text(page(), 100, 5);
    fill(img, 0, 0, 25, H, 30); // a dark edge down the left
    fill(img, 300, 500, 3, 3, 0); // dust far from everything
    fill(img, 500, 700, 4, 4, 0);
    const dot = [60 + 20 + 10 + 2, 100 - 6] as const; // just above the first line's second word
    fill(img, dot[0], dot[1], 3, 3, 0);
    const gray = luminance(img);
    const mask = inkMask(gray);
    const edge = edgeInk(mask, W, H);
    expect(edge[10 * W + 5]).toBe(1);
    expect(edge[105 * W + 70]).toBe(0);
    const dust = specks(mask, W, H, 200);
    expect(dust[501 * W + 301]).toBe(1);
    expect(dust[701 * W + 501]).toBe(1);
    expect(dust[(dot[1] + 1) * W + dot[0] + 1]).toBe(0);
    expect(dust[105 * W + 70]).toBe(0);
    const clean = enhance(img, { quad: null, straighten: false, borders: true, specks: true, shadows: false, mode: "bw", dpi: 200 });
    expect(clean.data[10 * W + 5]).toBe(255);
    expect(clean.data[501 * W + 301]).toBe(255);
    expect(clean.data[(dot[1] + 1) * W + dot[0] + 1]).toBe(0);
    expect(clean.data[105 * W + 70]).toBe(0);
  });

  it("aclara el papel con sombra y deja la tinta oscura; en color, en gris o en blanco y negro", () => {
    const img = page();
    // Paper that darkens towards the bottom right, like a photo with a shadow.
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const v = 250 - Math.round(((x + y) / (W + H)) * 120);
        const o = (y * W + x) * 4;
        img.data[o] = v;
        img.data[o + 1] = v;
        img.data[o + 2] = Math.round(v * 0.9);
      }
    text(img, 100, 10);
    const gray = enhance(img, { quad: null, straighten: false, borders: false, specks: false, shadows: true, mode: "gray", dpi: 100 });
    expect(gray.data.length).toBe(W * H);
    expect(gray.data[(H - 10) * W + W - 10]).toBeGreaterThan(235);
    expect(gray.data[10 * W + 10]).toBeGreaterThan(235);
    expect(gray.data[105 * W + 70]).toBeLessThan(60);
    const bw = enhance(img, { quad: null, straighten: false, borders: false, specks: false, shadows: false, mode: "bw", dpi: 100 });
    // Black and white tells ink by its surroundings: the shadow is not ink.
    expect(bw.data[(H - 10) * W + W - 10]).toBe(255);
    expect(bw.data[105 * W + 70]).toBe(0);
    expect(new Set(bw.data)).toEqual(new Set([0, 255]));
    const color = enhance(img, { quad: null, straighten: false, borders: false, specks: false, shadows: false, mode: "color", dpi: 100 });
    expect(color.data.length).toBe(W * H * 3);
    expect(color.data[0]).toBe(250);
  });

  it("el PDF de las páginas limpias: blanco y negro a 1 bit, y se abre", async () => {
    const bw = enhance(text(page()), { quad: null, straighten: false, borders: false, specks: false, shadows: false, mode: "bw", dpi: 72 });
    expect(packBits({ ...bw, width: 9, height: 1, data: new Uint8Array([0, 255, 0, 0, 0, 0, 0, 255, 255]) })).toEqual(new Uint8Array([0b01000001, 0b10000000]));
    const gray = enhance(text(page()), { quad: null, straighten: false, borders: false, specks: false, shadows: false, mode: "gray", dpi: 72 });
    const bytes = await scanPdf([
      { width: 450, height: 600, image: bw },
      { width: 450, height: 600, image: gray },
    ]);
    // Black and white is small: a bit a pixel, and long runs of white.
    expect(bytes.length).toBeLessThan(60_000);
    const pdf = await pdfjs.getDocument({ data: bytes, verbosity: 0 }).promise;
    expect(pdf.numPages).toBe(2);
    const p = await pdf.getPage(1);
    expect(p.getViewport({ scale: 1 }).width).toBe(450);
    const ops = await p.getOperatorList();
    expect(ops.fnArray).toContain(pdfjs.OPS.paintImageXObject);
    await pdf.loadingTask.destroy();
  });
});

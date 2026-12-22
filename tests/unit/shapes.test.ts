import { describe, expect, it } from "vitest";
import * as pdfjs from "pdfjs-dist";
import { PDFArray, PDFDict, PDFDocument, PDFName } from "pdf-lib";
import {
  calibrate,
  calloutKnee,
  centroid,
  cloudPath,
  formatNumber,
  labelAt,
  measureLabel,
  pathLength,
  polygonArea,
  scaleLabel,
  toReal,
  PAPER_SCALE,
} from "../../src/annotations/shapes";
import { bbox, fitTo, translate } from "../../src/annotations/geometry";
import { TOOL_KEYS, type Ann, type CalloutAnn, type MeasureAnn, type PolyAnn } from "../../src/annotations/types";
import { buildPdf } from "../../src/lib/export";
import { reducer, initialState } from "../../src/store";
import { readLayers } from "../../src/view/layerContext";
import { EMPTY_SETTINGS } from "../../src/pages/types";
import type { PageRef, SourceDoc } from "../../src/store";
import { fixture, loadDoc, pageTexts } from "./helpers";

const refs = (doc: SourceDoc): PageRef[] => doc.sizes.map((_, index) => ({ id: `${doc.id}-p${index}`, docId: doc.id, index, rotation: 0 }));
const square = [
  [0, 0],
  [72, 0],
  [72, 72],
  [0, 72],
];

describe("medidas", () => {
  it("áreas, longitudes y centros", () => {
    expect(polygonArea(square)).toBe(72 * 72);
    // The same whichever way the points go.
    expect(polygonArea([...square].reverse())).toBe(72 * 72);
    expect(pathLength(square, false)).toBe(216);
    expect(pathLength(square, true)).toBe(288);
    expect(centroid(square)).toEqual([36, 36]);
    expect(centroid([[0, 0], [10, 0]])).toEqual([5, 0]);
  });

  it("una pulgada del papel son 2,54 cm, y la escala la convierte", () => {
    expect(toReal(72, PAPER_SCALE)).toBeCloseTo(2.54, 6);
    // 1:100 — one centimetre is a metre.
    const s = { paper: 1, paperUnit: "cm" as const, real: 1, realUnit: "m" as const };
    expect(toReal(72, s)).toBeCloseTo(2.54, 6);
    expect(measureLabel("distance", [[0, 0], [72, 0]], s)).toBe("2,54 m");
    expect(measureLabel("area", square, s)).toBe("6,45 m²");
    expect(measureLabel("perimeter", square, s)).toBe("7,62 m");
    expect(scaleLabel(s)).toBe("1 cm = 1 m");
  });

  it("calibrar con una línea de largo conocido", () => {
    const s = calibrate(144, 10, "m");
    expect(toReal(144, s)).toBeCloseTo(10, 6);
    expect(toReal(72, s)).toBeCloseTo(5, 6);
    expect(measureLabel("distance", [[0, 0], [0, 144]], s)).toBe("10 m");
  });

  it("los números se escriben como aquí", () => {
    expect(formatNumber(1234.5)).toBe("1234,5");
    expect(formatNumber(12345.678)).toBe("12.345,68");
    expect(formatNumber(2)).toBe("2");
  });

  it("la etiqueta va sobre la línea y nunca al revés", () => {
    expect(labelAt("distance", [[0, 0], [100, 0]])).toEqual({ x: 50, y: 0, angle: 0 });
    expect(labelAt("distance", [[100, 0], [0, 0]]).angle).toBeCloseTo(0);
    expect(Math.abs(labelAt("distance", [[0, 0], [0, 100]]).angle)).toBe(90);
    expect(labelAt("area", square)).toMatchObject({ x: 36, y: 36 });
    // On a path, over its longest side.
    expect(labelAt("perimeter", [[0, 0], [10, 0], [10, 100]])).toMatchObject({ x: 10, y: 50 });
  });
});

describe("formas", () => {
  it("la nube va hacia afuera, gire hacia donde gire", () => {
    for (const pts of [square, [...square].reverse()]) {
      const d = cloudPath(pts, 18);
      const nums = d.match(/-?\d+(\.\d+)?/g)!.map(Number);
      const ys = nums.filter((_, i) => i % 2 === 1);
      const xs = nums.filter((_, i) => i % 2 === 0);
      // Bumps reach past the square on every side, never into it.
      expect(Math.min(...xs)).toBeLessThan(-5);
      expect(Math.max(...xs)).toBeGreaterThan(77);
      expect(Math.min(...ys)).toBeLessThan(-5);
      expect(Math.max(...ys)).toBeGreaterThan(77);
      expect(d.startsWith(`M${pts[0][0]} ${pts[0][1]}C`)).toBe(true);
      expect(d.endsWith("Z")).toBe(true);
    }
  });

  it("la línea de la llamada sale del lado que mira a la punta", () => {
    const box = { x: 100, y: 100, w: 100, h: 40 };
    expect(calloutKnee(box, [20, 120])).toEqual([100, 120]);
    expect(calloutKnee(box, [300, 110])).toEqual([200, 120]);
    expect(calloutKnee(box, [150, 10])).toEqual([150, 100]);
    expect(calloutKnee(box, [150, 300])).toEqual([150, 140]);
  });

  it("mover, escalar y medir la caja de las formas de puntos", () => {
    const poly: PolyAnn = { id: "p", pageId: "x", kind: "polygon", points: square, color: "#000", width: 2, fill: false };
    expect(bbox(poly)).toEqual({ x: -1, y: -1, w: 74, h: 74 });
    const moved = translate(poly, 10, 5) as PolyAnn;
    expect(moved.points[2]).toEqual([82, 77]);
    const fitted = fitTo(poly, { x: 0, y: 0, w: 72, h: 72 }, { x: 0, y: 0, w: 144, h: 72 }) as PolyAnn;
    expect(fitted.points[2]).toEqual([144, 72]);
    const call: CalloutAnn = { id: "c", pageId: "x", kind: "callout", x: 100, y: 100, w: 80, h: 30, tip: [20, 20], text: "Ojo", size: 12, color: "#c62828" };
    expect(bbox(call)).toEqual({ x: 20, y: 20, w: 160, h: 110 });
    expect((translate(call, 5, 5) as CalloutAnn).tip).toEqual([25, 25]);
    const m: MeasureAnn = { id: "m", pageId: "x", kind: "measure", mode: "distance", points: [[0, 100], [100, 100]], color: "#000", width: 1, scale: PAPER_SCALE };
    // The box takes in the label over the line.
    expect(bbox(m).y).toBeLessThan(100 - 10);
  });

  it("un solo paso de deshacer para cambiar la escala de varias medidas", () => {
    const m = (id: string): MeasureAnn => ({ id, pageId: "p", kind: "measure", mode: "distance", points: [[0, 0], [72, 0]], color: "#000", width: 1, scale: PAPER_SCALE });
    let s = reducer(initialState, { type: "addAnns", anns: [m("a"), m("b")] });
    const scale = calibrate(72, 3, "m");
    s = reducer(s, { type: "updateAnns", anns: [{ ...m("a"), scale }, { ...m("b"), scale }] });
    expect(s.anns.every((a) => a.kind === "measure" && a.scale.real === scale.real)).toBe(true);
    s = reducer(s, { type: "undo" });
    expect(s.anns.every((a) => a.kind === "measure" && a.scale === PAPER_SCALE)).toBe(true);
  });

  it("todas las formas nuevas se escriben en el PDF, con el texto de la llamada y de las medidas", async () => {
    const doc = await loadDoc(fixture("carta.pdf"), "carta.pdf");
    const pages = refs(doc).map((p) => ({ ...p, rotation: 90 }));
    const pid = pages[0].id;
    const scale = { paper: 1, paperUnit: "cm" as const, real: 2, realUnit: "m" as const };
    const anns: Ann[] = [
      { id: "1", pageId: pid, kind: "polygon", points: [[50, 300], [150, 320], [120, 400]], color: "#1d4ed8", width: 2, fill: true },
      { id: "2", pageId: pid, kind: "polyline", points: [[200, 300], [260, 340], [320, 300]], color: "#2e7d32", width: 4, fill: false },
      { id: "3", pageId: pid, kind: "cloud", points: [[350, 300], [500, 300], [500, 400], [350, 400]], color: "#c62828", width: 1, fill: false },
      { id: "4", pageId: pid, kind: "callout", x: 300, y: 450, w: 150, h: 40, tip: [200, 420], text: "Revisar la cláusula y la cifra", size: 11, color: "#c62828" },
      { id: "5", pageId: pid, kind: "measure", mode: "distance", points: [[60, 500], [132, 500]], color: "#000000", width: 1, scale },
      { id: "6", pageId: pid, kind: "measure", mode: "area", points: [[60, 540], [132, 540], [132, 612], [60, 612]], color: "#1d4ed8", width: 2, scale },
      { id: "7", pageId: pid, kind: "measure", mode: "perimeter", points: [[200, 540], [272, 540], [272, 600]], color: "#2e7d32", width: 1, scale },
      { id: "8", pageId: pid, kind: "line", x1: 10, y1: 10, x2: 100, y2: 10, color: "#000000", width: 2 },
    ];
    const { bytes } = await buildPdf(pages, { [doc.id]: doc }, anns, { fields: {}, flatten: false }, {});
    const text = (await pageTexts(bytes))[0];
    expect(text).toContain("Revisar la cláusula");
    expect(text).toContain("5,08 m");
    expect(text).toContain("25,81 m²");
    // 72 + 60 points: 4,66 cm on paper, 9,31 m.
    expect(text).toContain("9,31 m");
    const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    const ops = await (await pdf.getPage(1)).getOperatorList();
    expect(ops.fnArray.length).toBeGreaterThan(50);
    await pdf.loadingTask.destroy();
  });
});

describe("atajos", () => {
  it("cada herramienta tiene su letra, y ninguna choca con los atajos de la app", () => {
    // Letters the app keeps for itself: R rotates, G switches between reading and ordering.
    const app = ["r", "g"];
    const keys = Object.keys(TOOL_KEYS);
    expect(keys.filter((k) => app.includes(k))).toEqual([]);
    expect(new Set(Object.values(TOOL_KEYS)).size).toBe(keys.length);
    expect(TOOL_KEYS.p).toBe("polygon");
  });
});

describe("capas", () => {
  it("lee las capas, cuáles se ven al abrir y en qué orden", async () => {
    const doc = await loadDoc(fixture("capas.pdf"), "capas.pdf");
    const layers = await readLayers(doc.id, doc.proxy);
    expect(layers.map((l) => [l.name, l.initial])).toEqual([
      ["Cotas", true],
      ["Mobiliario", false],
    ]);
    expect(await readLayers(doc.id, (await loadDoc(fixture("carta.pdf"))).proxy)).toEqual([]);
  });

  it("el PDF descargado conserva las capas y se abre como el usuario las dejó", async () => {
    const doc = await loadDoc(fixture("capas.pdf"), "capas.pdf");
    const other = await loadDoc(fixture("carta.pdf"), "carta.pdf");
    const layers = await readLayers(doc.id, doc.proxy);
    const [cotas, muebles] = layers;
    // Untouched: as the file opens.
    const plain = await buildPdf([...refs(doc), ...refs(other)], { [doc.id]: doc, [other.id]: other }, [], { fields: {}, flatten: false }, {});
    const back = await loadDoc(plain.bytes, "back.pdf");
    expect((await readLayers(back.id, back.proxy)).map((l) => [l.name, l.initial])).toEqual([
      ["Cotas", true],
      ["Mobiliario", false],
    ]);
    // Chosen: dimensions hidden, furniture shown.
    const { bytes } = await buildPdf(refs(doc), { [doc.id]: doc }, [], { fields: {}, flatten: false }, {
      settings: { ...EMPTY_SETTINGS, layers: { [cotas.key]: false, [muebles.key]: true } },
    });
    const again = await loadDoc(bytes, "again.pdf");
    expect((await readLayers(again.id, again.proxy)).map((l) => [l.name, l.initial])).toEqual([
      ["Cotas", false],
      ["Mobiliario", true],
    ]);
    // The groups the page uses are the ones listed: one of each, no copies.
    const pdf = await PDFDocument.load(bytes);
    const props = pdf.catalog.lookup(PDFName.of("OCProperties"), PDFDict);
    const ocgs = props.lookup(PDFName.of("OCGs"), PDFArray);
    expect(ocgs.size()).toBe(2);
    const used = pdf.getPages()[0].node.Resources()!.lookup(PDFName.of("Properties"), PDFDict);
    const listed = new Set(ocgs.asArray().map(String));
    for (const v of used.values()) expect(listed.has(String(v))).toBe(true);
  });
});

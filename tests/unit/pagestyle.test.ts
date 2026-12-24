import { describe, expect, it } from "vitest";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { PDFDocument, PDFName, PDFRawStream, rgb } from "pdf-lib";
import { initialState, reducer } from "../../src/store";
import { buildPdf } from "../../src/lib/export";
import { cleanRanges, labelsFor, rangesFromLabels, roman, letters } from "../../src/pages/labels";
import { grayContent, toGrayscale } from "../../src/pages/gray";
import { drawBackground, placeImage } from "../../src/pages/background";
import { pageContentBytes } from "../../src/textedit/pdfPage";
import { fixture, loadDoc, pageTexts } from "./helpers";

async function readLabels(bytes: Uint8Array) {
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const labels = await doc.getPageLabels();
  await doc.loadingTask.destroy();
  return labels;
}

const text = (b: Uint8Array | null) => (b ? new TextDecoder().decode(b) : null);

describe("numeración de páginas", () => {
  it("cuenta en romanos, letras y números, con prefijo", () => {
    expect([1, 4, 9, 14, 40, 1994].map(roman)).toEqual(["i", "iv", "ix", "xiv", "xl", "mcmxciv"]);
    expect([1, 26, 27, 53].map(letters)).toEqual(["a", "z", "aa", "aaa"]);
    const ranges = [
      { start: 0, style: "r" as const, prefix: "", first: 1 },
      { start: 3, style: "D" as const, prefix: "", first: 1 },
      { start: 6, style: "D" as const, prefix: "A-", first: 1 },
    ];
    expect(labelsFor(ranges, 8)).toEqual(["i", "ii", "iii", "1", "2", "3", "A-1", "A-2"]);
    // Ranges are put in order, one starts at the first page, those past the end go.
    expect(cleanRanges([{ start: 2, style: "R", prefix: "", first: 5 }, { start: 9, style: "D", prefix: "", first: 1 }], 4)).toEqual([
      { start: 0, style: "D", prefix: "", first: 1 },
      { start: 2, style: "R", prefix: "", first: 5 },
    ]);
  });

  it("vuelve a hallar los rangos de unas etiquetas", () => {
    for (const labels of [
      ["i", "ii", "iii", "1", "2", "3"],
      ["Portada", "i", "ii", "1", "2"],
      ["A-1", "A-2", "B-1", "B-2", "B-3"],
      ["a", "b", "c", "5", "6"],
      ["1", "2", "3"],
      ["x", "xi", "C", "D"],
    ])
      expect(labelsFor(rangesFromLabels(labels), labels.length)).toEqual(labels);
    expect(rangesFromLabels(["i", "ii", "iii", "1", "2"])).toEqual([
      { start: 0, style: "r", prefix: "", first: 1 },
      { start: 3, style: "D", prefix: "", first: 1 },
    ]);
  });

  it("se guardan en el PDF, valen para las páginas que se descargan y se leen al abrirlo", async () => {
    const anexo = await loadDoc(fixture("anexo.pdf"), "anexo.pdf");
    let s = reducer(initialState, { type: "add", docs: [anexo] });
    s = reducer(s, { type: "setDoc", patch: { labels: [{ start: 0, style: "r", prefix: "", first: 1 }, { start: 1, style: "D", prefix: "", first: 1 }] } });
    const { bytes: out } = await buildPdf(s.pages, s.docs, s.anns, undefined, { settings: s.doc });
    expect(await readLabels(out)).toEqual(["i", "1", "2"]);
    // Only some pages, as when splitting: they keep their numbers; "1, 2" are plain and need none.
    const { bytes: part } = await buildPdf([s.pages[0], s.pages[2]], s.docs, s.anns, undefined, { settings: s.doc, numbering: { positions: [0, 2], total: 3 } });
    expect(await readLabels(part)).toEqual(["i", "2"]);
    const { bytes: tail } = await buildPdf(s.pages.slice(1), s.docs, s.anns, undefined, { settings: s.doc, numbering: { positions: [1, 2], total: 3 } });
    expect(await readLabels(tail)).toBeNull();
    // Plain numbers need nothing written.
    const plain = reducer(s, { type: "setDoc", patch: { labels: null } });
    expect(await readLabels((await buildPdf(plain.pages, plain.docs, plain.anns, undefined, { settings: plain.doc })).bytes)).toBeNull();
    // A file that has them brings them when it is opened.
    const again = { ...(await loadDoc(out, "anexo.pdf")), labels: (await readLabels(out))! };
    const opened = reducer(initialState, { type: "add", docs: [again] });
    expect(labelsFor(opened.doc.labels!, 3)).toEqual(["i", "1", "2"]);
  });
});

describe("escala de grises", () => {
  it("cambia los colores del dibujo por su gris", () => {
    const enc = (s: string) => new TextEncoder().encode(s);
    const spaces = (n: string) => (n === "CS0" ? ("rgb" as const) : ("other" as const));
    expect(text(grayContent(enc("1 0 0 rg 0 0 1 RG 0 0 0 1 k 10 10 m"), spaces))).toBe("0.3 g 0.11 G 0 g 10 10 m");
    expect(text(grayContent(enc("/CS0 cs 0 1 0 sc /P1 scn"), spaces))).toBe("/DeviceGray cs 0.59 sc /P1 scn");
    // Strings that look like colours are text, not colours.
    expect(text(grayContent(enc("BT (1 0 0 rg) Tj ET"), spaces))).toBeNull();
    expect(grayContent(enc("0.5 g 0 0 10 10 re f"), spaces)).toBeNull();
  });

  it("el PDF queda gris: colores, imágenes y anotaciones; el texto sigue", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([200, 200]);
    page.drawRectangle({ x: 10, y: 10, width: 50, height: 50, color: rgb(1, 0, 0) });
    page.drawText("Rojo", { x: 80, y: 100, size: 14, color: rgb(0, 0, 1) });
    const png = await doc.embedPng(fixture("logo.png"));
    page.drawImage(png, { x: 100, y: 10, width: 60, height: 60 });
    const annot = doc.context.obj({ Type: "Annot", Subtype: "Square", Rect: [0, 0, 20, 20], C: [1, 0, 0], IC: [0, 1, 0] });
    page.node.addAnnot(doc.context.register(annot));
    const report = await toGrayscale(doc);
    expect(report.streams).toBeGreaterThan(0);
    expect(report.images).toBeGreaterThan(0);
    const content = new TextDecoder().decode(pageContentBytes(doc.getPage(0)));
    expect(content).not.toMatch(/ rg\b/);
    expect(content).toContain("/Artifact BMC");
    expect(annot.lookup(PDFName.of("C"))?.toString()).toBe("[ 0.3 0.3 0.3 ]");
    expect(annot.lookup(PDFName.of("IC"))?.toString()).toBe("[ 0.59 0.59 0.59 ]");
    for (const [, obj] of doc.context.enumerateIndirectObjects())
      if (obj instanceof PDFRawStream && obj.dict.get(PDFName.of("Subtype"))?.toString() === "/Image" && !obj.dict.get(PDFName.of("SMask")) === false)
        expect(obj.dict.get(PDFName.of("ColorSpace"))?.toString()).toBe("/DeviceGray");
    const bytes = await doc.save();
    expect((await pageTexts(bytes))[0]).toBe("Rojo");
  });

  it("al descargar, con el ajuste del documento", async () => {
    const carta = await loadDoc(fixture("carta.pdf"), "carta.pdf");
    let s = reducer(initialState, { type: "add", docs: [carta] });
    s = reducer(s, { type: "setDoc", patch: { grayscale: true } });
    const { bytes: out } = await buildPdf(s.pages, s.docs, s.anns, undefined, { settings: s.doc });
    const back = await PDFDocument.load(out);
    expect(new TextDecoder().decode(pageContentBytes(back.getPage(0)))).not.toMatch(/\d rg\b/);
    expect((await pageTexts(out))[0]).toContain("Estudio Contable Andino");
  });
});

describe("fondo de página", () => {
  it("encaja la imagen: cubrir, contener o estirar", () => {
    expect(placeImage("contain", 100, 50, 200, 200)).toEqual({ x: 0, y: 50, w: 200, h: 100 });
    expect(placeImage("cover", 100, 50, 200, 200)).toEqual({ x: -100, y: 0, w: 400, h: 200 });
    expect(placeImage("stretch", 100, 50, 200, 300)).toEqual({ x: 0, y: 0, w: 200, h: 300 });
  });

  it("va detrás de lo que la página muestra, también en páginas giradas", async () => {
    const doc = await PDFDocument.load(fixture("apaisado.pdf"));
    const pages = doc.getPageCount();
    const logo = fixture("logo.png");
    const src = `data:image/png;base64,${Buffer.from(logo).toString("base64")}`;
    expect(await drawBackground(doc, { color: "#ffeecc", image: { src, mime: "image/png", w: 10, h: 10 }, fit: "contain", opacity: 0.5 })).toBe(pages);
    const content = new TextDecoder().decode(pageContentBytes(doc.getPage(0)));
    expect(content.startsWith("q /Artifact BMC\n/GSBack")).toBe(true);
    expect(content).toContain("1 0.933 0.8 rg");
    expect(content).toMatch(/\/Back-?\d* Do/);
    const bytes = await doc.save();
    expect((await pageTexts(bytes))[0].length).toBeGreaterThan(0);
  });
});

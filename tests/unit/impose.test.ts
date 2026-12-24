import { describe, expect, it } from "vitest";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber } from "pdf-lib";
import * as pdfjs from "pdfjs-dist";
import { bookletOrder, fitToSheet, grid, impose, interleave, sheetOf, SHEETS } from "../../src/pages/impose";
import { fixture, pageTexts } from "./helpers";

const rectOf = (a: PDFDict) => (a.lookup(PDFName.of("Rect")) as PDFArray).asArray().map((n) => Math.round((n as PDFNumber).asNumber()));

describe("imposición", () => {
  it("un folleto ordena las páginas para doblar las hojas; faltando páginas, quedan en blanco", () => {
    expect(bookletOrder(8)).toEqual([
      [7, 0],
      [1, 6],
      [5, 2],
      [3, 4],
    ]);
    expect(bookletOrder(5)).toEqual([
      [null, 0],
      [1, null],
      [null, 2],
      [3, 4],
    ]);
    expect(bookletOrder(1)).toEqual([
      [null, 0],
      [null, null],
    ]);
  });

  it("intercala caras delanteras y traseras, también escaneadas al revés", () => {
    expect(interleave([1, 2, 3], ["a", "b", "c"], false)).toEqual([1, "a", 2, "b", 3, "c"]);
    expect(interleave([1, 2, 3], ["c", "b", "a"], true)).toEqual([1, "a", 2, "b", 3, "c"]);
    expect(interleave([1, 2, 3], ["a"], false)).toEqual([1, "a", 2, 3]);
  });

  it("la cuadrícula de cada cantidad por hoja y el papel de cada página", () => {
    expect(grid(2)).toEqual({ cols: 2, rows: 1, landscape: true });
    expect(grid(6)).toEqual({ cols: 3, rows: 2, landscape: true });
    expect(grid(16)).toEqual({ cols: 4, rows: 4, landscape: false });
    expect(sheetOf(612, 792)).toBe("letter");
    expect(sheetOf(842, 595)).toBe("a4");
    expect(sheetOf(500, 500)).toBeNull();
  });

  it("varias páginas por hoja: todas las páginas, en orden, en hojas del papel elegido", async () => {
    const bytes = await impose(fixture("anexo.pdf"), { layout: 4, sheet: "a4", border: true });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getPage(0).getSize()).toEqual({ width: SHEETS.a4.w, height: SHEETS.a4.h });
    const [text] = await pageTexts(bytes);
    const at = (s: string) => text.indexOf(s);
    expect(at("Pagina 1 de 3")).toBeGreaterThanOrEqual(0);
    expect(at("Pagina 1 de 3")).toBeLessThan(at("Pagina 2 de 3"));
    expect(at("Pagina 2 de 3")).toBeLessThan(at("Pagina 3 de 3"));
    const two = await PDFDocument.load(await impose(fixture("anexo.pdf"), { layout: 2, sheet: "letter", border: false }));
    expect(two.getPageCount()).toBe(2);
    expect(two.getPage(0).getSize()).toEqual({ width: 792, height: 612 });
  });

  it("un folleto: hojas apaisadas con dos páginas cada cara, y las páginas giradas se ven derechas", async () => {
    const bytes = await impose(fixture("anexo.pdf"), { layout: "booklet", sheet: "a4", border: false });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(2);
    expect(doc.getPage(0).getSize().width).toBeGreaterThan(doc.getPage(0).getSize().height);
    const texts = await pageTexts(bytes);
    // First side: the blank fourth page and page one; second: pages two and three.
    expect(texts[0]).toContain("Pagina 1 de 3");
    expect(texts[1]).toContain("Pagina 2 de 3");
    expect(texts[1]).toContain("Pagina 3 de 3");
    // A page turned a quarter comes out as it is shown: its title, which runs down the page there, runs down here too.
    const turned = await impose(fixture("rotado.pdf"), { layout: 2, sheet: "a4", border: false });
    const pdf = await pdfjs.getDocument({ data: turned, verbosity: 0 }).promise;
    const tc = await (await pdf.getPage(1)).getTextContent();
    const items = tc.items as Array<{ str: string; transform: number[] }>;
    const title = items.find((i) => i.str.includes("Rotate"))!;
    expect(Math.abs(title.transform[0])).toBeLessThan(1e-6);
    expect(title.transform[1]).toBeLessThan(0);
    const normal = items.find((i) => i.str.includes("normal"))!;
    expect(normal.transform[0]).toBeGreaterThan(0);
    await pdf.loadingTask.destroy();
  });

  it("cambiar el tamaño del papel: el contenido se ajusta y centra, y las anotaciones van con él", async () => {
    const doc = await PDFDocument.load(fixture("comentado.pdf"));
    const before = doc.getPage(0).node.Annots()!.lookup(0) as PDFDict;
    const r0 = rectOf(before);
    expect(fitToSheet(doc, "letter")).toBe(1);
    const page = doc.getPage(0);
    expect(page.getSize()).toEqual({ width: 612, height: 792 });
    // A4 into Letter: a little smaller (Letter is shorter), and centred across.
    const s = 792 / 841.89;
    const tx = (612 - 595.28 * s) / 2;
    const r1 = rectOf(page.node.Annots()!.lookup(0) as PDFDict);
    expect(r1[0]).toBeCloseTo(r0[0] * s + tx, -0.5);
    expect(r1[1]).toBeCloseTo(r0[1] * s, -0.5);
    const bytes = await doc.save();
    const [text] = await pageTexts(bytes);
    expect(text.length).toBeGreaterThan(10);
    // Already that size: nothing to do.
    const again = await PDFDocument.load(bytes);
    expect(fitToSheet(again, "letter")).toBe(0);
  });

  it("una página apaisada sigue apaisada en el papel nuevo", async () => {
    const doc = await PDFDocument.load(fixture("apaisado.pdf"));
    fitToSheet(doc, "letter");
    const page = doc.getPage(0);
    // Stored portrait and turned a quarter: the paper is stored the same way.
    expect(page.getRotation().angle).toBe(90);
    expect(page.getSize()).toEqual({ width: 612, height: 792 });
  });
});

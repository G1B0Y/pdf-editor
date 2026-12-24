import { describe, expect, it } from "vitest";
import * as pdfjs from "pdfjs-dist";
import { unzipSync, strFromU8 } from "fflate";
import { pageContent } from "../../src/convert/extract";
import { cellValue, findTables, tableIn, toHtml, toTsv } from "../../src/convert/tables";
import { buildXlsx, columnName, sheetNames } from "../../src/convert/xlsx";
import { convertPdf } from "../../src/convert/convert";
import { fixture } from "./helpers";

async function piecesOf(name: string, page = 1) {
  const pdf = await pdfjs.getDocument({ data: fixture(name), fontExtraProperties: true, verbosity: 0 }).promise;
  const content = await pageContent(pdf, page);
  await pdf.loadingTask.destroy();
  return content.pieces;
}

describe("tablas del PDF", () => {
  it("encuentra las tablas por sus columnas alineadas; el texto a dos columnas no es una tabla", async () => {
    const tables = findTables(await piecesOf("tablas.pdf"));
    expect(tables.map((t) => t.rows)).toEqual([
      [
        ["Región", "Ventas (S/)", "Variación", "Cierre"],
        ["Norte", "1 234 567,50", "12,5 %", "31/12/2026"],
        ["Sur", "860 000,00", "-3,2 %", "30/11/2026"],
        ["Centro", "990 450,75", "0,8 %", "15/12/2026"],
        ["Oriente", "45 300,00", "(1,5 %)", "01/12/2026"],
      ],
      [
        ["Concepto", "Enero", "Febrero", "Marzo"],
        ["Alquiler", "1.500", "1.500", "1.500"],
        ["Publicidad en redes", "320,40", "410,00", "275,90"],
        // A cell on two lines is one cell; an empty one stays empty.
        ["Mantenimiento del local", "80,00", "", "125,00"],
        ["Total", "1.900,40", "1.910,00", "1.900,90"],
      ],
    ]);
    // Each table says where it is: the first one is near the top.
    expect(tables[0].box.y).toBeLessThan(140);
    expect(tables[1].box.y).toBeGreaterThan(400);
    expect(findTables(await piecesOf("factura-chrome.pdf"))[0].rows).toEqual([
      ["Concepto", "Total"],
      ["Alquiler de diciembre", "S/ 1 500,00"],
    ]);
    expect(findTables(await piecesOf("carta.pdf"))).toEqual([]);
  });

  it("una parte elegida de la página sale como tabla, en texto con tabuladores y en HTML", async () => {
    const pieces = await piecesOf("tablas.pdf");
    const first = findTables(pieces)[0];
    const rows = tableIn(pieces, { ...first.box, h: 40 });
    expect(rows).toEqual([
      ["Región", "Ventas (S/)", "Variación", "Cierre"],
      ["Norte", "1 234 567,50", "12,5 %", "31/12/2026"],
    ]);
    expect(toTsv(rows)).toBe("Región\tVentas (S/)\tVariación\tCierre\nNorte\t1 234 567,50\t12,5 %\t31/12/2026");
    expect(toHtml([["a<b", "c"]])).toBe("<table><tr><td>a&lt;b</td><td>c</td></tr></table>");
  });

  it("los números se leen con sus separadores, moneda, signo y porcentaje; las fechas, como fechas", () => {
    expect(cellValue("1 234 567,50")).toEqual({ kind: "number", value: 1234567.5, format: "#,##0.00" });
    expect(cellValue("1.234.567,50")).toMatchObject({ value: 1234567.5 });
    expect(cellValue("1,234,567.50")).toMatchObject({ value: 1234567.5 });
    expect(cellValue("1.500")).toMatchObject({ value: 1500 });
    expect(cellValue("3,5")).toMatchObject({ value: 3.5, format: "#,##0.0" });
    expect(cellValue("12.75")).toMatchObject({ value: 12.75 });
    expect(cellValue("0,250")).toMatchObject({ value: 0.25 });
    expect(cellValue("42")).toEqual({ kind: "number", value: 42, format: "0" });
    expect(cellValue("-3,2 %")).toEqual({ kind: "number", value: -0.032, format: "0.0%" });
    expect(cellValue("(1,5 %)")).toMatchObject({ value: -0.015 });
    expect(cellValue("S/ 1 500,00")).toEqual({ kind: "number", value: 1500, format: '"S/ "#,##0.00' });
    expect(cellValue("US$ 20")).toMatchObject({ value: 20 });
    expect(cellValue("31/12/2026")).toEqual({ kind: "date", serial: 46387, format: "dd/mm/yyyy" });
    for (const t of ["Norte", "N.º 42", "1.2.3", "12,", "2026-12-31", "31/13/2026", "1,23,4"]) expect(cellValue(t).kind).toBe("text");
  });

  it("el libro de Excel: una hoja por tabla, valores numéricos con su formato, encabezado en negrita", () => {
    const bytes = buildXlsx([
      { name: "Página 1", rows: [["Región", "Ventas"], ["Norte", "1 234,50"], ["Sur", "31/12/2026"]] },
      { name: "Página 1", rows: [["a & b", "<x>"]] },
    ]);
    const files = unzipSync(bytes);
    expect(Object.keys(files).sort()).toEqual(["[Content_Types].xml", "_rels/.rels", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml"]);
    const wb = strFromU8(files["xl/workbook.xml"]);
    expect(wb).toContain('name="Página 1"');
    expect(wb).toContain('name="Página 1 (2)"');
    const s1 = strFromU8(files["xl/worksheets/sheet1.xml"]);
    expect(s1).toContain('<c r="A1" t="inlineStr" s="1"><is><t xml:space="preserve">Región</t></is></c>');
    expect(s1).toContain('<c r="B2" s="2"><v>1234.5</v></c>');
    expect(s1).toContain('<c r="B3" s="3"><v>46387</v></c>');
    expect(s1).toContain('state="frozen"');
    expect(strFromU8(files["xl/worksheets/sheet2.xml"])).toContain("a &amp; b");
    const styles = strFromU8(files["xl/styles.xml"]);
    expect(styles).toContain('formatCode="#,##0.00"');
    expect(styles).toContain('formatCode="dd/mm/yyyy"');
    expect(columnName(0)).toBe("A");
    expect(columnName(25)).toBe("Z");
    expect(columnName(26)).toBe("AA");
    expect(sheetNames(["a/b:c", "x".repeat(40), "x".repeat(40)])).toEqual(["a b c", "x".repeat(31), `${"x".repeat(27)} (2)`]);
  });

  it("exportar a Excel: las tablas de cada página; sin tablas, lo dice", async () => {
    const out = await convertPdf(fixture("tablas.pdf"), "xlsx", { base: "tablas", title: "", dpi: 72, first: 3, progress: () => {} });
    expect(out).toMatchObject({ name: "tablas (tablas).xlsx", tables: 2, noTables: false });
    expect(strFromU8(unzipSync(out.bytes)["xl/workbook.xml"])).toContain('name="Página 3 (2)"');
    const none = await convertPdf(fixture("carta.pdf"), "xlsx", { base: "carta", title: "", dpi: 72, first: 1, progress: () => {} });
    expect(none).toMatchObject({ noTables: true, tables: 0 });
  });
});

import { describe, expect, it } from "vitest";
import { PDFArray, PDFCheckBox, PDFDict, PDFDocument, PDFDropdown, PDFName, PDFOptionList, PDFRadioGroup, PDFSignature, PDFTextField, PDFHexString, PDFString } from "pdf-lib";
import * as pdfjs from "pdfjs-dist";
import { buildPdf } from "../../src/lib/export";
import { EMPTY_SETTINGS } from "../../src/pages/types";
import {
  calcScript,
  checkValue,
  computeValues,
  designKey,
  editText,
  formatScripts,
  formatValue,
  formProblems,
  newField,
  normalize,
  parseCalc,
  parseFormat,
  parseNumber,
  readDate,
  type FieldDef,
  type FieldTool,
  type FormDesign,
} from "../../src/forms/model";
import { adopt, duplicateField, moveField, removeField, reorderField, updateField } from "../../src/forms/design";
import { fieldExtras, pageWidgets } from "../../src/forms/fields";
import { fromWidget } from "../../src/forms/model";
import { applyData, clearedValues, dataBytes, DataError, formEntries, readData, writeData } from "../../src/forms/data";
import type { SourceDoc } from "../../src/store";
import { fixture, loadDoc } from "./helpers";

const pagesOf = (d: { id: string; sizes: unknown[] }) => d.sizes.map((_, index) => ({ id: `p${index}`, docId: d.id, index, rotation: 0 }));

let seq = 0;
function field(tool: FieldTool, pageId: string, box: { x: number; y: number; w: number; h: number }, patch: Partial<FieldDef> = {}, taken = new Set<string>(), group?: FieldDef[]) {
  const f = { ...newField(tool, `w${++seq}`, pageId, box, taken, group), ...patch };
  if (patch.name) f.key = designKey(patch.name);
  taken.add(f.name);
  return f;
}

/** The fields of a PDF as another program reads them: name, kind, value. */
async function readForm(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes);
  return Object.fromEntries(
    doc
      .getForm()
      .getFields()
      .map((f) => {
        const kind =
          f instanceof PDFTextField ? "text" : f instanceof PDFCheckBox ? "checkbox" : f instanceof PDFRadioGroup ? "radio" : f instanceof PDFDropdown ? "combo" : f instanceof PDFOptionList ? "list" : f instanceof PDFSignature ? "signature" : "other";
        const value =
          f instanceof PDFTextField ? f.getText() : f instanceof PDFCheckBox ? f.isChecked() : f instanceof PDFRadioGroup ? f.getSelected() : f instanceof PDFDropdown ? f.getSelected() : f instanceof PDFOptionList ? f.getSelected() : undefined;
        return [f.getName(), { kind, value, field: f }];
      }),
  );
}

function scriptOf(f: { acroField: { dict: PDFDict } }, k: string) {
  const aa = f.acroField.dict.lookup(PDFName.of("AA"));
  if (!(aa instanceof PDFDict)) return "";
  const a = aa.lookup(PDFName.of(k));
  const js = a instanceof PDFDict ? a.lookup(PDFName.of("JS")) : undefined;
  return js instanceof PDFString || js instanceof PDFHexString ? js.decodeText() : "";
}

describe("values: formats and checks", () => {
  it("reads numbers typed in either style", () => {
    expect(parseNumber("1,234.50")).toBe(1234.5);
    expect(parseNumber("S/ 1 234.5")).toBe(1234.5);
    expect(parseNumber("12,5")).toBe(12.5);
    expect(parseNumber("1.234,56", 2)).toBe(1234.56);
    expect(parseNumber("-3")).toBe(-3);
    expect(parseNumber("abc")).toBeNull();
    expect(parseNumber("1.2.3")).toBeNull();
  });

  it("keeps numbers plain and shows them formatted", () => {
    const money = { type: "number", decimals: 2, sep: 0, symbol: "S/" } as const;
    expect(normalize(money, "1,234.5")).toBe("1234.5");
    expect(formatValue(money, "1234.5")).toBe("S/ 1,234.50");
    expect(formatValue({ type: "number", decimals: 2, sep: 2, symbol: "€" }, "1234.5")).toBe("€ 1.234,50");
    expect(editText({ type: "number", decimals: 2, sep: 2, symbol: "" }, "1234.5")).toBe("1234,5");
    const pct = { type: "percent", decimals: 0, sep: 0 } as const;
    expect(normalize(pct, "15%")).toBe("0.15");
    expect(formatValue(pct, "0.15")).toBe("15%");
    expect(editText(pct, "0.15")).toBe("15");
  });

  it("reads and writes dates in the field's pattern", () => {
    const f = { type: "date", pattern: "dd/mm/yyyy" } as const;
    expect(normalize(f, "5-3-2026")).toBe("05/03/2026");
    expect(normalize(f, "2026-03-05")).toBe("05/03/2026");
    expect(readDate("31/02/2026", "dd/mm/yyyy")).toBeNull();
    expect(checkValue(f, "31/02/2026")).toMatch(/fecha/);
    expect(normalize({ type: "date", pattern: "mm/dd/yyyy" }, "03/05/26")).toBe("03/05/2026");
  });

  it("checks emails, phones and numbers", () => {
    expect(checkValue({ type: "email" }, "ana@correo.pe")).toBeNull();
    expect(checkValue({ type: "email" }, "ana@correo")).toMatch(/correo/);
    expect(checkValue({ type: "phone" }, "+51 987 654 321")).toBeNull();
    expect(checkValue({ type: "phone" }, "12")).toMatch(/teléfono/);
    expect(checkValue({ type: "number", decimals: 0, sep: 0, symbol: "" }, "doce")).toMatch(/número/);
    expect(checkValue(null, "lo que sea")).toBeNull();
    expect(checkValue({ type: "email" }, "")).toBeNull();
  });

  it("writes and reads back Acrobat's format and calculation scripts", () => {
    const money = { type: "number", decimals: 2, sep: 0, symbol: "S/" } as const;
    expect(formatScripts(money).F).toBe('AFNumber_Format(2, 0, 0, 0, "S/ ", true);');
    expect(parseFormat(formatScripts(money))).toEqual(money);
    for (const f of [
      { type: "percent", decimals: 1, sep: 2 },
      { type: "date", pattern: "yyyy-mm-dd" },
      { type: "email" },
      { type: "phone" },
      { type: "number", decimals: 0, sep: 0, symbol: "" },
    ] as const)
      expect(parseFormat(formatScripts(f))).toEqual(f);
    // As Acrobat itself writes them.
    expect(parseFormat({ F: 'AFNumber_Format(2, 1, 0, 0, "$", true);' })).toEqual({ type: "number", decimals: 2, sep: 0, symbol: "$" });
    expect(parseFormat({ F: 'AFDate_FormatEx("mm/dd/yy");' })).toEqual({ type: "date", pattern: "mm/dd/yyyy" });
    const calc = { op: "SUM", fields: ["a", 'b "x"'] } as const;
    expect(parseCalc(calcScript(calc))).toEqual(calc);
    expect(parseCalc('AFSimple_Calculate("AVG", new Array ("p1", "p2"));')).toEqual({ op: "AVG", fields: ["p1", "p2"] });
    expect(parseCalc('AFSimple_Calculate("PRD", "x, y");')).toEqual({ op: "PRD", fields: ["x", "y"] });
  });
});

describe("calculations and required fields", () => {
  const t = new Set<string>();
  const a = field("text", "p0", { x: 0, y: 0, w: 50, h: 20 }, { name: "a" }, t);
  const b = field("text", "p0", { x: 0, y: 30, w: 50, h: 20 }, { name: "b" }, t);
  const total = field("text", "p0", { x: 0, y: 60, w: 50, h: 20 }, { name: "total", calc: { op: "SUM", fields: ["a", "b"] } }, t);
  const iva = field("text", "p0", { x: 0, y: 90, w: 50, h: 20 }, { name: "doble", calc: { op: "SUM", fields: ["total", "total2"] } }, t);
  const avg = field("text", "p0", { x: 0, y: 120, w: 50, h: 20 }, { name: "prom", calc: { op: "AVG", fields: ["a", "b"] } }, t);
  const all = [a, b, total, iva, avg];

  it("works calculations out, chains included", () => {
    const c = computeValues(all, { [a.key]: "10", [b.key]: "2.5" });
    expect(c[total.key]).toBe("12.5");
    expect(c[iva.key]).toBe("12.5");
    expect(c[avg.key]).toBe("6.25");
    // An empty field counts as nothing; an average of nothing is empty.
    expect(computeValues(all, { [a.key]: "4" })[avg.key]).toBe("4");
    expect(computeValues(all, {})[avg.key]).toBe("");
    expect(computeValues(all, {})[total.key]).toBe("0");
  });

  it("finds required fields left empty and values that do not fit", () => {
    const req = field("text", "p0", { x: 0, y: 0, w: 50, h: 20 }, { name: "nombre", required: true }, t);
    const mail = field("text", "p0", { x: 0, y: 0, w: 50, h: 20 }, { name: "correo", format: { type: "email" } }, t);
    const check = field("checkbox", "p0", { x: 0, y: 0, w: 12, h: 12 }, { name: "acepto", required: true }, t);
    const p = formProblems([req, mail, check], { [mail.key]: "no-es-correo" });
    expect(p.map((x) => [x.name, x.reason])).toEqual([
      ["nombre", "required"],
      ["correo", "invalid"],
      ["acepto", "required"],
    ]);
    expect(formProblems([req, mail, check], { [req.key]: "Ana", [mail.key]: "ana@x.pe", [check.key]: true })).toEqual([]);
  });
});

describe("designing", () => {
  it("names new fields, groups radio buttons and keeps names unique", () => {
    const taken = new Set(["Texto 1"]);
    const f = newField("text", "w1", "p0", { x: 0, y: 0, w: 10, h: 10 }, taken);
    expect(f.name).toBe("Texto 2");
    const r1 = newField("radio", "r1", "p0", { x: 0, y: 0, w: 10, h: 10 }, taken);
    const r2 = newField("radio", "r2", "p0", { x: 0, y: 20, w: 10, h: 10 }, taken, [r1]);
    expect(r2.name).toBe(r1.name);
    expect(r2.key).toBe(r1.key);
    expect([r1.onValue, r2.onValue]).toEqual(["Opción 1", "Opción 2"]);
    expect(newField("date", "d", "p0", { x: 0, y: 0, w: 1, h: 1 }, taken).format).toEqual({ type: "date", pattern: "dd/mm/yyyy" });
  });

  it("renames a field, moves its value and follows into calculations", () => {
    const t = new Set<string>();
    const a = field("text", "p0", { x: 0, y: 0, w: 50, h: 20 }, { name: "precio" }, t);
    const s = field("text", "p0", { x: 0, y: 30, w: 50, h: 20 }, { name: "suma", calc: { op: "SUM", fields: ["precio"] } }, t);
    const form: FormDesign = { defs: [a, s], replaced: [] };
    const c = updateField(form, form.defs, { [a.key]: "5" }, a.id, { name: "costo", required: true });
    const na = c.form.defs[0];
    expect(na.name).toBe("costo");
    expect(na.key).toBe(designKey("costo"));
    expect(na.required).toBe(true);
    expect(c.values).toEqual({ [designKey("costo")]: "5" });
    expect(c.form.defs[1].calc!.fields).toEqual(["costo"]);
    // A taken name gets a number.
    expect(updateField(c.form, c.form.defs, {}, s.id, { name: "costo" }).form.defs[1].name).toBe("costo (2)");
  });

  it("adopts the PDF's own fields when they change, and drops the original", async () => {
    const d = await loadDoc(fixture("formulario.pdf"));
    const own = (await pageWidgets(d, 0)).map((w) => fromWidget(w, d.id, "p0"));
    const target = own.find((f) => f.kind === "text")!;
    const form: FormDesign = { defs: [], replaced: [] };
    const moved = moveField(form, own, { [target.key]: "Hola" }, target.id, { ...target.box, x: target.box.x + 20 });
    expect(moved.form.replaced).toEqual([target.key]);
    const def = moved.form.defs.find((x) => x.id === target.id)!;
    expect(def.box.x).toBe(target.box.x + 20);
    expect(def.origin).toBeUndefined();
    expect(moved.values).toEqual({ [def.key]: "Hola" });
    // Adopting twice changes nothing; removing leaves the original out.
    expect(adopt(moved.form, own, {}, target.key).form).toBe(moved.form);
    const removed = removeField(form, own, {}, target.id);
    expect(removed.form.replaced).toEqual([target.key]);
    expect(removed.form.defs.some((x) => x.id === target.id)).toBe(false);
  });

  it("duplicates fields and orders them for Tab", () => {
    const t = new Set<string>();
    const a = field("text", "p0", { x: 0, y: 0, w: 50, h: 20 }, { name: "a" }, t);
    const r = field("radio", "p0", { x: 0, y: 40, w: 12, h: 12 }, {}, t);
    const form: FormDesign = { defs: [a, r], replaced: [] };
    const d1 = duplicateField(form, form.defs, {}, a.id, "x1");
    expect(d1.form.defs[2].name).toBe("a (2)");
    expect(d1.form.defs[2].box.y).toBe(26);
    const d2 = duplicateField(form, form.defs, {}, r.id, "x2");
    expect(d2.form.defs[2].key).toBe(r.key);
    expect(d2.form.defs[2].onValue).toBe("Opción 1 (2)");
    const o = reorderField(form, form.defs, {}, r.id, -1);
    expect(o.form.defs.map((x) => x.id)).toEqual([r.id, a.id]);
  });
});

describe("writing designed fields into the PDF", () => {
  async function build(d: SourceDoc, defs: FieldDef[], values: Record<string, unknown> = {}, flatten = false, replaced: string[] = []) {
    const pages = pagesOf(d);
    return buildPdf(pages, { [d.id]: d }, [], { fields: values as never, flatten }, { settings: { ...EMPTY_SETTINGS, form: { defs, replaced } } });
  }

  it("writes every kind of field, with its value, settings and scripts", async () => {
    const d = await loadDoc(fixture("carta.pdf"));
    const t = new Set<string>();
    const nombre = field("text", "p0", { x: 72, y: 100, w: 200, h: 22 }, { name: "Nombre", required: true, tooltip: "Tu nombre completo", maxLen: 40 }, t);
    const precio = field("text", "p0", { x: 72, y: 130, w: 100, h: 22 }, { name: "Precio", format: { type: "number", decimals: 2, sep: 0, symbol: "S/" } }, t);
    const total = field("text", "p0", { x: 72, y: 160, w: 100, h: 22 }, { name: "Total", readOnly: true, calc: { op: "SUM", fields: ["Precio"] }, format: { type: "number", decimals: 2, sep: 0, symbol: "S/" } }, t);
    const fecha = field("date", "p0", { x: 300, y: 100, w: 90, h: 22 }, { name: "Fecha" }, t);
    const acepto = field("checkbox", "p0", { x: 72, y: 200, w: 12, h: 12 }, { name: "Acepto" }, t);
    const r1 = field("radio", "p0", { x: 72, y: 230, w: 12, h: 12 }, { name: "Pago" }, t);
    const r2 = { ...field("radio", "p0", { x: 120, y: 230, w: 12, h: 12 }, {}, t, [r1]), onValue: "Tarjeta" };
    const ciudad = field("combo", "p0", { x: 72, y: 260, w: 140, h: 22 }, { name: "Ciudad", options: ["Lima", "Cusco"].map((v) => ({ value: v, label: v })) }, t);
    const temas = field("list", "p0", { x: 240, y: 260, w: 140, h: 50 }, { name: "Temas", multiSelect: true, options: ["A", "B", "C"].map((v) => ({ value: v, label: v })) }, t);
    const firma = field("signature", "p0", { x: 300, y: 400, w: 180, h: 48 }, { name: "Firma cliente" }, t);
    const values = {
      [nombre.key]: "Ana Núñez",
      [precio.key]: "1234.5",
      [total.key]: "1234.5",
      [fecha.key]: "05/03/2026",
      [acepto.key]: true,
      [r1.key]: "Tarjeta",
      [ciudad.key]: "Cusco",
      [temas.key]: ["A", "C"],
    };
    const { bytes } = await build(d, [nombre, precio, total, fecha, acepto, r1, r2, ciudad, temas, firma], values);
    const f = await readForm(bytes);
    expect(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, [v.kind, v.value]]))).toEqual({
      Nombre: ["text", "Ana Núñez"],
      Precio: ["text", "1234.5"],
      Total: ["text", "1234.5"],
      Fecha: ["text", "05/03/2026"],
      Acepto: ["checkbox", true],
      Pago: ["radio", "Tarjeta"],
      Ciudad: ["combo", ["Cusco"]],
      Temas: ["list", ["A", "C"]],
      "Firma cliente": ["signature", undefined],
    });
    const n = f.Nombre.field as PDFTextField;
    expect(n.isRequired()).toBe(true);
    expect(n.getMaxLength()).toBe(40);
    expect((n.acroField.dict.lookup(PDFName.of("TU")) as PDFHexString).decodeText()).toBe("Tu nombre completo");
    expect((f.Total.field as PDFTextField).isReadOnly()).toBe(true);
    expect(scriptOf(f.Precio.field as PDFTextField, "F")).toBe('AFNumber_Format(2, 0, 0, 0, "S/ ", true);');
    expect(scriptOf(f.Total.field as PDFTextField, "C")).toBe('AFSimple_Calculate("SUM", new Array("Precio"));');
    expect(scriptOf(f.Fecha.field as PDFTextField, "F")).toBe('AFDate_FormatEx("dd/mm/yyyy");');
    // The calculated field is in the calculation order.
    const doc = await PDFDocument.load(bytes);
    const co = (doc.catalog.lookup(PDFName.of("AcroForm")) as PDFDict).lookup(PDFName.of("CO")) as PDFArray;
    expect(co.size()).toBe(1);
    // A reader without scripts sees the formatted price, drawn in the field.
    const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    const annots = await (await pdf.getPage(1)).getAnnotations();
    expect(annots.filter((a) => a.subtype === "Widget").length).toBe(10);
    const shown = annots.find((a) => a.fieldName === "Precio")!;
    expect(shown.fieldValue).toBe("1234.5");
    const ap = (f.Precio.field as PDFTextField).acroField.getWidgets()[0].getNormalAppearance();
    expect(ap).toBeTruthy();
    // Boxes sit where they were designed (page space, top-left origin).
    const r = (f.Nombre.field as PDFTextField).acroField.getWidgets()[0].getRectangle();
    expect([r.x, r.y, r.width, r.height].map(Math.round)).toEqual([72, Math.round(842.88 - 122), 200, 22]);
    await pdf.loadingTask.destroy();
  });

  it("places fields upright on a rotated page", async () => {
    const d = await loadDoc(fixture("rotado.pdf"));
    const f = field("text", "p0", { x: 100, y: 50, w: 200, h: 24 }, { name: "Campo" });
    const { bytes } = await build(d, [f], { [f.key]: "Hola" });
    const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    const page = await pdf.getPage(1);
    const vp = page.getViewport({ scale: 1 });
    const a = (await page.getAnnotations()).find((x) => x.fieldName === "Campo")!;
    const [x1, y1] = vp.convertToViewportPoint(a.rect[0], a.rect[1]);
    const [x2, y2] = vp.convertToViewportPoint(a.rect[2], a.rect[3]);
    expect([Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1)].map(Math.round)).toEqual([100, 50, 200, 24]);
    // Turned with the page, so its text reads upright.
    expect(a.rotation).toBe(90);
    await pdf.loadingTask.destroy();
  });

  it("replaces the PDF's own fields that were redesigned and renames clashes", async () => {
    const d = await loadDoc(fixture("formulario.pdf"));
    const own = (await pageWidgets(d, 0)).map((w) => fromWidget(w, d.id, "p0", undefined));
    const target = own.find((x) => x.kind === "text")!;
    const c = updateField({ defs: [], replaced: [] }, own, {}, target.id, { required: true });
    const before = await readForm(d.bytes);
    // A designed field named like one of the file's own (kept) fields.
    const other = own.find((x) => x.kind === "text" && x.key !== target.key)!;
    const extra = field("text", "p0", { x: 300, y: 700, w: 100, h: 20 }, { name: other.name });
    const { bytes } = await build(d, [...c.form.defs, extra], { ...c.values, [c.form.defs[0].key]: "nuevo" }, false, c.form.replaced);
    const after = await readForm(bytes);
    expect(Object.keys(after).length).toBe(Object.keys(before).length + 1);
    expect(after[target.name].value).toBe("nuevo");
    expect((after[target.name].field as PDFTextField).isRequired()).toBe(true);
    expect(after[`${other.name} (2)`].kind).toBe("text");
  });

  it("fixes designed fields into the page when asked", async () => {
    const d = await loadDoc(fixture("carta.pdf"));
    const f = field("text", "p0", { x: 72, y: 100, w: 200, h: 22 }, { name: "Nombre" });
    const { bytes } = await build(d, [f], { [f.key]: "Texto fijado" }, true);
    expect(Object.keys(await readForm(bytes))).toEqual([]);
    const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    const tc = await (await pdf.getPage(1)).getTextContent();
    expect(tc.items.map((i) => ("str" in i ? i.str : "")).join(" ")).toContain("Texto fijado");
    await pdf.loadingTask.destroy();
  });

  it("reads tooltips, required flags, formats and calculations of a PDF's own fields", async () => {
    const d = await loadDoc(fixture("carta.pdf"));
    const t = new Set<string>();
    const a = field("text", "p0", { x: 72, y: 100, w: 100, h: 20 }, { name: "a", required: true, tooltip: "Primero", format: { type: "percent", decimals: 1, sep: 0 } }, t);
    const s = field("text", "p0", { x: 72, y: 130, w: 100, h: 20 }, { name: "s", calc: { op: "MAX", fields: ["a"] } }, t);
    const { bytes } = await build(d, [a, s]);
    const back = await loadDoc(bytes);
    const extras = await fieldExtras(back);
    expect(extras.get("a")).toEqual({ tooltip: "Primero", required: true, editable: false, format: { type: "percent", decimals: 1, sep: 0 }, calc: null });
    expect(extras.get("s")!.calc).toEqual({ op: "MAX", fields: ["a"] });
  });
});

describe("form data: FDF, XFDF, JSON and CSV", () => {
  const t = new Set<string>();
  const nombre = field("text", "p0", { x: 0, y: 0, w: 10, h: 10 }, { name: "persona.nombre" }, t);
  const nota = field("paragraph", "p0", { x: 0, y: 0, w: 10, h: 10 }, { name: "nota" }, t);
  const monto = field("text", "p0", { x: 0, y: 0, w: 10, h: 10 }, { name: "monto", format: { type: "number", decimals: 2, sep: 0, symbol: "S/" } }, t);
  const acepto = field("checkbox", "p0", { x: 0, y: 0, w: 10, h: 10 }, { name: "acepto" }, t);
  const turno = { ...field("radio", "p0", { x: 0, y: 0, w: 10, h: 10 }, { name: "turno" }, t), onValue: "Mañana" };
  const ciudad = field("combo", "p0", { x: 0, y: 0, w: 10, h: 10 }, { name: "ciudad", options: [{ value: "LIM", label: "Lima" }, { value: "CUS", label: "Cusco" }] }, t);
  const temas = field("list", "p0", { x: 0, y: 0, w: 10, h: 10 }, { name: "temas", multiSelect: true, options: ["A", "B", "C"].map((v) => ({ value: v, label: v })) }, t);
  const total = field("text", "p0", { x: 0, y: 0, w: 10, h: 10 }, { name: "total", calc: { op: "SUM", fields: ["monto"] } }, t);
  const firma = field("signature", "p0", { x: 0, y: 0, w: 10, h: 10 }, { name: "firma" }, t);
  const all = [nombre, nota, monto, acepto, turno, ciudad, temas, total, firma];
  const values = {
    [nombre.key]: "Ana (Ñuñoa) \\ «x»",
    [nota.key]: "línea 1\nlínea 2, con \"comillas\"",
    [monto.key]: "1234.5",
    [acepto.key]: true,
    [turno.key]: "Mañana",
    [ciudad.key]: "CUS",
    [temas.key]: ["A", "C"],
  };
  const entries = formEntries(all, values, { [total.key]: "1234.5" });

  it("lists every answer but signatures, calculated ones included", () => {
    expect(entries.map((e) => e.name)).toEqual(["persona.nombre", "nota", "monto", "acepto", "turno", "ciudad", "temas", "total"]);
  });

  for (const format of ["fdf", "xfdf", "json", "csv"] as const) {
    it(`goes out to ${format.toUpperCase()} and comes back the same`, () => {
      const bytes = dataBytes(writeData(entries, format, "prueba.pdf"), format);
      const back = applyData(all, readData(bytes));
      expect(back.unknown).toEqual([]);
      expect(back.matched).toBe(7);
      // The calculated field keeps calculating; nothing is imported into it.
      expect(back.values).toEqual(values);
    });
  }

  it("reads FDF and XFDF written by other programs (hierarchies, names, hex strings)", () => {
    const acrobat = `%FDF-1.2\n1 0 obj\n<</FDF<</Fields[<</T(persona)/Kids[<</T(nombre)/V<FEFF004100F1006F>>>]>><</T(acepto)/V/Yes>><</T(turno)/V/Ma#C3#B1ana>><</T(temas)/V[(A)(B)]>><</T(ciudad)/V(Lima)>><</T(otro)/V(x)>>]>>>>\nendobj\ntrailer\n<</Root 1 0 R>>\n%%EOF`;
    const a = applyData(all, readData(new TextEncoder().encode(acrobat)));
    expect(a.values).toEqual({ [nombre.key]: "Año", [acepto.key]: true, [turno.key]: "Mañana", [temas.key]: ["A", "B"], [ciudad.key]: "LIM" });
    expect(a.unknown).toEqual(["otro"]);
    const x = `<?xml version="1.0"?><xfdf xmlns="http://ns.adobe.com/xfdf/"><fields><field name="persona"><field name="nombre"><value>R&amp;D &lt;1&gt;</value></field></field><field name="acepto"><value>Off</value></field><field name="monto"><value>S/ 2,000.10</value></field></fields></xfdf>`;
    expect(applyData(all, readData(new TextEncoder().encode(x))).values).toEqual({ [nombre.key]: "R&D <1>", [acepto.key]: false, [monto.key]: "2000.1" });
  });

  it("reads spreadsheets saved with semicolons or tabs, and says when a file is not form data", () => {
    const csv = "\ufeffpersona.nombre;acepto;temas\r\n\"Pérez; Ana\";sí;A; C\r\n";
    expect(applyData(all, readData(new TextEncoder().encode(csv))).values).toEqual({ [nombre.key]: "Pérez; Ana", [acepto.key]: true, [temas.key]: ["A"] });
    const tsv = "nota\tciudad\nhola\tCusco\n";
    expect(applyData(all, readData(new TextEncoder().encode(tsv))).values).toEqual({ [nota.key]: "hola", [ciudad.key]: "CUS" });
    expect(() => readData(new TextEncoder().encode("solo una línea"))).toThrow(DataError);
    expect(() => readData(new TextEncoder().encode("{ roto"))).toThrow(DataError);
  });

  it("empties every answer except calculated and read-only fields", () => {
    const ro = field("text", "p0", { x: 0, y: 0, w: 10, h: 10 }, { name: "fijo", readOnly: true }, t);
    expect(clearedValues([...all, ro])).toEqual({
      [nombre.key]: "",
      [nota.key]: "",
      [monto.key]: "",
      [acepto.key]: false,
      [turno.key]: "",
      [ciudad.key]: "",
      [temas.key]: [],
    });
  });
});

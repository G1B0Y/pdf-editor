import {
  PDFArray,
  PDFCheckBox,
  PDFDict,
  PDFDocument,
  PDFDropdown,
  PDFField,
  PDFFont,
  PDFHexString,
  PDFName,
  PDFOptionList,
  PDFPage,
  PDFRadioGroup,
  PDFRef,
  PDFString,
  PDFTextField,
  StandardFonts,
  TextAlignment,
  degrees,
  rgb,
  type PDFForm,
} from "pdf-lib";
import type { Box } from "../annotations/types";
import type { Fields } from "../store";
import type { FieldValue } from "./fields";
import { fieldFontSize } from "./fields";
import { calcScript, formatScripts, formatValue, uniqueName, type FieldDef, type Format } from "./model";
import { builtinFile, fontUrl } from "../annotations/fonts";

type Matrix = [number, number, number, number, number, number];

/** Where a page's fields go: the page, and how page space maps onto its PDF coordinates (worked out before cropping). */
export type FieldPlace = { page: PDFPage; matrix: Matrix; height: number; rotate: number };

const apply = (m: Matrix, x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/** The box in the page's own PDF coordinates. */
export function pdfRect(place: FieldPlace, b: Box) {
  const a = apply(place.matrix, b.x, place.height - b.y);
  const c = apply(place.matrix, b.x + b.w, place.height - b.y - b.h);
  const x = Math.min(a[0], c[0]);
  const y = Math.min(a[1], c[1]);
  return { x, y, width: Math.abs(c[0] - a[0]), height: Math.abs(c[1] - a[1]) };
}

/** "#rrggbb" or "rgb(r g b)" (0–255) as pdf-lib's colour. */
export function pdfColor(c: string) {
  if (c.startsWith("#")) {
    const n = parseInt(c.slice(1, 7).padEnd(6, "0"), 16);
    return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
  }
  const v = (c.match(/[\d.]+/g) ?? []).map(Number);
  return rgb((v[0] ?? 0) / 255, (v[1] ?? 0) / 255, (v[2] ?? 0) / 255);
}

const ALIGN = { left: TextAlignment.Left, center: TextAlignment.Center, right: TextAlignment.Right };

function js(doc: PDFDocument, code: string) {
  return doc.context.obj({ S: "JavaScript", JS: PDFHexString.fromText(code) });
}

/** Format, keystroke, validate and calculate scripts on the field, so Acrobat and other viewers behave as Pliego does. */
function setScripts(doc: PDFDocument, dict: PDFDict, format: Format | null, calc: FieldDef["calc"]) {
  const s = formatScripts(format);
  const aa = doc.context.obj({});
  for (const k of ["F", "K", "V"] as const) if (s[k]) aa.set(PDFName.of(k), js(doc, s[k]!));
  if (calc?.fields.length) aa.set(PDFName.of("C"), js(doc, calcScript(calc)));
  if (aa.keys().length) dict.set(PDFName.of("AA"), aa);
}

/** Text fields that show a formatted value: drawn formatted, kept plain (as Acrobat does). */
type Formatted = { field: PDFTextField; raw: string; shown: string };

/**
 * Draws the fields again with a font that can write their text: Helvetica when it can, otherwise
 * Pliego's own Sans. Formatted values are drawn as shown and kept plain.
 */
export async function drawAppearances(doc: PDFDocument, fields: PDFField[], formatted: Formatted[]) {
  for (const f of formatted) f.field.setText(f.shown || undefined);
  const update = (font: PDFFont) => {
    for (const f of fields) {
      if (f instanceof PDFTextField || f instanceof PDFDropdown || f instanceof PDFOptionList) f.updateAppearances(font);
      else if (f instanceof PDFCheckBox || f instanceof PDFRadioGroup) f.updateAppearances();
    }
  };
  try {
    update(await doc.embedFont(StandardFonts.Helvetica));
  } catch {
    const bytes = new Uint8Array(await (await fetch(fontUrl(builtinFile("sans", false, false)))).arrayBuffer());
    update(await doc.embedFont(bytes));
  }
  for (const f of formatted) {
    f.field.acroField.dict.set(PDFName.of("V"), PDFHexString.fromText(f.raw));
    doc.getForm().markFieldAsClean(f.field.ref);
  }
}

function setFlags(field: PDFField, def: FieldDef) {
  if (def.required) field.enableRequired();
  if (def.readOnly) field.enableReadOnly();
  if (def.tooltip.trim()) field.acroField.dict.set(PDFName.of("TU"), PDFHexString.fromText(def.tooltip.trim()));
}

function setOptions(field: PDFDropdown | PDFOptionList, def: FieldDef) {
  if (def.options.some((o) => o.value !== o.label)) {
    field.acroField.setOptions(def.options.map((o) => ({ value: PDFHexString.fromText(o.value), display: PDFHexString.fromText(o.label) })));
  } else {
    field.setOptions(def.options.map((o) => o.label));
  }
}

/** A signature field nobody signed yet: a box someone signs in later, in Acrobat or another program. */
function addSignatureField(doc: PDFDocument, form: PDFForm, name: string, defs: FieldDef[], places: Map<string, FieldPlace>) {
  const ctx = doc.context;
  const field = ctx.obj({ FT: "Sig", T: PDFHexString.fromText(name), Kids: [] as PDFRef[] });
  const def0 = defs[0];
  let ff = 0;
  if (def0.readOnly) ff |= 1;
  if (def0.required) ff |= 2;
  if (ff) field.set(PDFName.of("Ff"), ctx.obj(ff));
  if (def0.tooltip.trim()) field.set(PDFName.of("TU"), PDFHexString.fromText(def0.tooltip.trim()));
  const fieldRef = ctx.register(field);
  const kids = field.lookup(PDFName.of("Kids"), PDFArray);
  for (const def of defs) {
    const place = places.get(def.pageId)!;
    const r = pdfRect(place, def.box);
    const mk = (((place.rotate - def.turn) % 360) + 360) % 360;
    const ops: string[] = [];
    const [w, h] = mk % 180 ? [r.height, r.width] : [r.width, r.height];
    if (def.background) {
      const c = pdfColor(def.background);
      ops.push(`${c.red} ${c.green} ${c.blue} rg 0 0 ${w} ${h} re f`);
    }
    if (def.border) {
      const c = pdfColor(def.border.color);
      const bw = def.border.width;
      ops.push(`${c.red} ${c.green} ${c.blue} RG ${bw} w ${bw / 2} ${bw / 2} ${w - bw} ${h - bw} re S`);
    }
    const matrix = mk === 90 ? [0, 1, -1, 0, h, 0] : mk === 180 ? [-1, 0, 0, -1, w, h] : mk === 270 ? [0, -1, 1, 0, 0, w] : [1, 0, 0, 1, 0, 0];
    const ap = ctx.stream(ops.join("\n"), { Type: "XObject", Subtype: "Form", BBox: [0, 0, w, h], Matrix: matrix });
    const widget = ctx.obj({
      Type: "Annot",
      Subtype: "Widget",
      Rect: [r.x, r.y, r.x + r.width, r.y + r.height],
      F: 4,
      P: place.page.ref,
      Parent: fieldRef,
      MK: { R: mk, ...(def.border ? { BC: [pdfColor(def.border.color).red, pdfColor(def.border.color).green, pdfColor(def.border.color).blue] } : {}) },
      BS: { W: def.border?.width ?? 0 },
      AP: { N: ctx.register(ap) },
    });
    const ref = ctx.register(widget);
    kids.push(ref);
    place.page.node.addAnnot(ref);
  }
  form.acroForm.addField(fieldRef);
}

export type WriteResult = { written: number };

/**
 * Writes the fields designed in Pliego into the built document, with the values they hold.
 * Fields with one key become one PDF field with a box (widget) for each. Names already used by the
 * file's own fields get a number. Returns how many fields were written.
 */
export async function writeFields(
  doc: PDFDocument,
  defs: FieldDef[],
  places: Map<string, FieldPlace>,
  values: Fields,
  opts: { flatten: boolean },
): Promise<WriteResult> {
  const list = defs.filter((d) => places.has(d.pageId));
  if (!list.length) return { written: 0 };
  const form = doc.getForm();
  const taken = new Set(form.getFields().map((f) => f.getName()));
  const groups = new Map<string, FieldDef[]>();
  for (const d of list) groups.set(d.key, [...(groups.get(d.key) ?? []), d]);

  const made: PDFField[] = [];
  const formatted: Formatted[] = [];
  for (const [key, group] of groups) {
    const def = group[0];
    // Dots make a hierarchy of fields in a PDF; a name that clashes with one is written flat.
    let name = uniqueName(def.name, taken);
    const value: FieldValue = key in values ? values[key] : def.initial;
    const create = <T,>(make: (n: string) => T): T => {
      try {
        return make(name);
      } catch {
        name = uniqueName(name.replace(/\./g, "_"), taken);
        return make(name);
      }
    };
    const widgetOpts = (d: FieldDef) => {
      const place = places.get(d.pageId)!;
      const r = pdfRect(place, d.box);
      return {
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        rotate: degrees((((place.rotate - d.turn) % 360) + 360) % 360),
        textColor: pdfColor(d.color),
        backgroundColor: d.background ? pdfColor(d.background) : undefined,
        borderColor: d.border ? pdfColor(d.border.color) : undefined,
        borderWidth: d.border ? d.border.width : 0,
      };
    };
    // pdf-lib turns the box it is given for a rotated field; the exact box is put back afterwards.
    const place = (field: PDFField, d: FieldDef, add: () => void) => {
      const before = field.acroField.getWidgets().length;
      add();
      const w = field.acroField.getWidgets()[before];
      const r = pdfRect(places.get(d.pageId)!, d.box);
      w?.setRectangle(r);
    };

    if (def.kind === "signature") {
      name = uniqueName(name, taken);
      addSignatureField(doc, form, name, group, places);
      taken.add(name);
      continue;
    }
    if (def.kind === "text") {
      const f = create((n) => form.createTextField(n));
      if (def.multiline) f.enableMultiline();
      if (def.maxLen > 0) f.setMaxLength(def.maxLen);
      if (def.comb && def.maxLen > 0 && !def.multiline) f.enableCombing();
      f.setAlignment(ALIGN[def.align]);
      for (const d of group) place(f, d, () => f.addToPage(places.get(d.pageId)!.page, widgetOpts(d)));
      f.setFontSize(fieldFontSize(def));
      let text = String(value ?? "");
      if (def.maxLen > 0 && text.length > def.maxLen) text = text.slice(0, def.maxLen);
      if (text) f.setText(text);
      const shown = formatValue(def.format, text);
      if (shown !== text) formatted.push({ field: f, raw: text, shown });
      setScripts(doc, f.acroField.dict, def.format, def.calc);
      setFlags(f, def);
      made.push(f);
    } else if (def.kind === "checkbox") {
      const f = create((n) => form.createCheckBox(n));
      for (const d of group) place(f, d, () => f.addToPage(places.get(d.pageId)!.page, widgetOpts(d)));
      if (value === true) f.check();
      setFlags(f, def);
      made.push(f);
    } else if (def.kind === "radio") {
      const f = create((n) => form.createRadioGroup(n));
      const used = new Set<string>();
      for (const d of group) {
        // Each option needs its own value; a repeated one gets a number.
        const v = uniqueName(d.onValue || "Opción", used);
        used.add(v);
        place(f, d, () => f.addOptionToPage(v, places.get(d.pageId)!.page, widgetOpts(d)));
      }
      if (typeof value === "string" && used.has(value)) f.select(value);
      setFlags(f, def);
      made.push(f);
    } else if (def.kind === "combo") {
      const f = create((n) => form.createDropdown(n));
      setOptions(f, def);
      if (def.editable) f.enableEditing();
      for (const d of group) place(f, d, () => f.addToPage(places.get(d.pageId)!.page, widgetOpts(d)));
      f.setFontSize(fieldFontSize(def));
      if (typeof value === "string" && value) {
        try {
          f.select(value);
        } catch {
          /* A value the list does not hold is left out. */
        }
      }
      setFlags(f, def);
      made.push(f);
    } else if (def.kind === "list") {
      const f = create((n) => form.createOptionList(n));
      setOptions(f, def);
      if (def.multiSelect) f.enableMultiselect();
      for (const d of group) place(f, d, () => f.addToPage(places.get(d.pageId)!.page, widgetOpts(d)));
      f.setFontSize(fieldFontSize(def));
      const chosen = (Array.isArray(value) ? value : value ? [String(value)] : []).filter((v) => def.options.some((o) => o.value === v));
      if (chosen.length) {
        try {
          f.select(def.multiSelect ? chosen : chosen.slice(0, 1));
        } catch {
          /* Left empty. */
        }
      }
      setFlags(f, def);
      made.push(f);
    }
    taken.add(name);
  }

  await drawAppearances(doc, made, formatted);
  calcOrder(doc);
  if (opts.flatten) {
    form.flatten({ updateFieldAppearances: false });
    for (const page of doc.getPages()) {
      const annots = page.node.Annots();
      if (!annots) continue;
      for (let i = annots.size() - 1; i >= 0; i--) {
        const ref = annots.get(i);
        if (ref instanceof PDFRef && !doc.context.lookup(ref)) annots.remove(i);
      }
    }
  }
  return { written: groups.size };
}

/**
 * The order calculated fields are worked out in (the form's /CO): every field with a calculate
 * script, in the order the form lists them. Rebuilt after pages are copied, which loses the old one.
 */
export function calcOrder(doc: PDFDocument) {
  const acro = doc.catalog.lookup(PDFName.of("AcroForm"));
  if (!(acro instanceof PDFDict)) return;
  const out: PDFRef[] = [];
  const seen = new Set<string>();
  const walk = (ref: unknown) => {
    if (!(ref instanceof PDFRef) || seen.has(ref.toString())) return;
    seen.add(ref.toString());
    const dict = doc.context.lookup(ref);
    if (!(dict instanceof PDFDict)) return;
    const aa = dict.lookup(PDFName.of("AA"));
    if (aa instanceof PDFDict && aa.has(PDFName.of("C"))) out.push(ref);
    const kids = dict.lookup(PDFName.of("Kids"));
    if (kids instanceof PDFArray) for (let i = 0; i < kids.size(); i++) walk(kids.get(i));
  };
  const fields = acro.lookup(PDFName.of("Fields"));
  if (fields instanceof PDFArray) for (let i = 0; i < fields.size(); i++) walk(fields.get(i));
  if (out.length) acro.set(PDFName.of("CO"), doc.context.obj(out));
  else acro.delete(PDFName.of("CO"));
}

/** The text of a PDF string or hex string, for reading names back. */
export function textOf(o: unknown) {
  return o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : "";
}

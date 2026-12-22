import {
  PDFCheckBox,
  PDFDict,
  PDFDocument,
  PDFDropdown,
  PDFHexString,
  PDFString,
  PDFName,
  PDFObjectCopier,
  PDFOptionList,
  PDFRadioGroup,
  PDFRef,
  PDFTextField,
} from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { fitFontSize } from "./size";
import { loadWritable } from "../lib/decrypt";
import type { Fields, SourceDoc } from "../store";
import { builtinFile, fontUrl } from "../annotations/fonts";
import { formatValue, parseFormat } from "./model";
import { drawAppearances } from "./write";

const SEP = "\u0000";

export function hasForm(pdf: PDFDocument) {
  const acro = pdf.catalog.lookup(PDFName.of("AcroForm"));
  if (!(acro instanceof PDFDict)) return false;
  const fields = acro.lookup(PDFName.of("Fields"));
  return !!fields && "size" in (fields as object) && (fields as unknown as { size(): number }).size() > 0;
}

export type FilledSource = { pdf: PDFDocument; flattened: boolean; flattenFailed: boolean };

/**
 * The document pages are copied from: the file as opened when its form is untouched,
 * otherwise a fresh copy with the values written in (and the fields fixed into the page if asked).
 */
export async function filledSource(doc: SourceDoc, fields: Fields, flatten: boolean, drop: string[] = []): Promise<FilledSource> {
  const base = await doc.lib;
  const own = Object.entries(fields).filter(([k]) => k.startsWith(doc.id + SEP));
  if (!hasForm(base) || (!own.length && !flatten && !drop.length)) return { pdf: base, flattened: false, flattenFailed: false };

  const pdf = await fill(doc, own, drop);
  if (!flatten) return { pdf, flattened: false, flattenFailed: false };
  const form = pdf.getForm();
  try {
    // Fields with nothing drawn (an empty signature field, a bare button) get an empty drawing,
    // so flattening, which needs one for every field, leaves nothing where they were.
    for (const f of form.getFields()) {
      for (const w of f.acroField.getWidgets()) {
        if (w.getAppearances()?.normal) continue;
        const r = w.getRectangle();
        const blank = pdf.context.formXObject([], { BBox: [0, 0, r.width, r.height] });
        w.setNormalAppearance(pdf.context.register(blank));
      }
    }
    form.flatten({ updateFieldAppearances: false });
    dropDeletedAnnots(pdf);
    return { pdf, flattened: true, flattenFailed: false };
  } catch (err) {
    console.warn("Pliego: the form could not be flattened", err);
    // A half-flattened file is worse than an editable one: start again without flattening.
    return { pdf: await fill(doc, own, drop), flattened: false, flattenFailed: true };
  }
}

async function fill(doc: SourceDoc, own: [string, unknown][], drop: string[] = []) {
  const pdf = await loadWritable(doc.bytes, doc.password);
  pdf.registerFontkit(fontkit);
  const form = pdf.getForm();
  // Fields redesigned in Pliego leave: the new ones are written in their place.
  for (const name of drop) {
    const field = form.getFieldMaybe(name);
    if (field) form.removeField(field);
  }
  for (const [key, value] of own) {
    const field = form.getFieldMaybe(key.slice(key.indexOf(SEP) + 1));
    if (!field) continue;
    try {
      if (field instanceof PDFTextField) {
        let text = String(value ?? "");
        const max = field.getMaxLength();
        if (max && text.length > max) text = text.slice(0, max);
        field.setText(text || undefined);
        // Write the text at the size Pliego showed it (see fieldFontSize), not at a size that overflows the box.
        const size = writtenSize(field);
        if (size) field.setFontSize(size);
      } else if (field instanceof PDFCheckBox) {
        if (value === true) field.check();
        else field.uncheck();
      } else if (field instanceof PDFRadioGroup) {
        if (value) field.select(String(value));
        else field.clear();
      } else if (field instanceof PDFDropdown) {
        if (value) field.select(String(value));
        else field.clear();
      } else if (field instanceof PDFOptionList) {
        const list = Array.isArray(value) ? value.map(String) : value ? [String(value)] : [];
        if (list.length) field.select(list);
        else field.clear();
      }
    } catch {
      /* A value the field does not accept is left as it was. */
    }
  }
  try {
    form.updateFieldAppearances();
  } catch {
    // Helvetica cannot write some characters; a full Unicode font can.
    const bytes = new Uint8Array(await (await fetch(fontUrl(builtinFile("sans", false, false)))).arrayBuffer());
    form.updateFieldAppearances(await pdf.embedFont(bytes));
  }
  // Numbers, money and percentages are drawn as the field's format shows them (1,234.50), kept plain.
  const shown = [];
  const set = new Set(own.map(([k]) => k.slice(k.indexOf(SEP) + 1)));
  for (const field of form.getFields()) {
    if (!(field instanceof PDFTextField) || !set.has(field.getName())) continue;
    const format = formatOf(field);
    const raw = field.getText() ?? "";
    const text = formatValue(format, raw);
    if (format && raw && text !== raw) shown.push({ field, raw, shown: text });
  }
  if (shown.length) await drawAppearances(pdf, shown.map((s) => s.field), shown);
  return pdf;
}

function formatOf(field: PDFTextField) {
  const aa = [field.acroField.dict, ...field.acroField.getWidgets().map((w) => w.dict)]
    .map((d) => d.lookup(PDFName.of("AA")))
    .find((x): x is PDFDict => x instanceof PDFDict);
  if (!aa) return null;
  const text = (k: string) => {
    const a = aa.lookup(PDFName.of(k));
    const js = a instanceof PDFDict ? a.lookup(PDFName.of("JS")) : undefined;
    return js instanceof PDFString || js instanceof PDFHexString ? js.decodeText() : "";
  };
  return parseFormat({ F: text("F"), V: text("V") });
}

/** Mirrors fieldFontSize: the DA size when it fits, 11 pt for paragraphs, a size that fits the line otherwise. */
function writtenSize(field: PDFTextField): number | null {
  const widget = field.acroField.getWidgets()[0];
  const da = field.acroField.getDefaultAppearance() ?? widget?.getDefaultAppearance() ?? "";
  const m = /([\d.]+)\s+Tf/.exec(da);
  const size = m ? Number(m[1]) : 0;
  const rect = widget?.getRectangle();
  if (!rect) return null;
  // The text runs along the field unless the field itself is turned (MK /R).
  const turned = (widget.getAppearanceCharacteristics()?.getRotation() ?? 0) % 180 !== 0;
  const fit = fitFontSize(size, (turned ? rect.width : rect.height) - 2, field.isMultiline());
  return fit === size ? null : fit;
}

/** Flattening deletes the field widgets but can leave the page pointing at them. */
function dropDeletedAnnots(pdf: PDFDocument) {
  for (const page of pdf.getPages()) {
    const annots = page.node.Annots();
    if (!annots) continue;
    for (let i = annots.size() - 1; i >= 0; i--) {
      const ref = annots.get(i);
      if (ref instanceof PDFRef && !pdf.context.lookup(ref)) annots.remove(i);
    }
  }
}

/**
 * Pages copied into a new document keep their field widgets but lose the form that lists them.
 * This lists them again, so the downloaded PDF can still be filled in.
 */
export function rebuildForm(out: PDFDocument, sources: PDFDocument[]) {
  const ctx = out.context;
  const roots: PDFRef[] = [];
  const seen = new Set<string>();
  for (const page of out.getPages()) {
    const annots = page.node.Annots();
    if (!annots) continue;
    for (let i = 0; i < annots.size(); i++) {
      const ref = annots.get(i);
      if (!(ref instanceof PDFRef)) continue;
      let dict = ctx.lookup(ref);
      if (!(dict instanceof PDFDict) || dict.get(PDFName.of("Subtype")) !== PDFName.of("Widget")) continue;
      let root = ref;
      let parent = dict.get(PDFName.of("Parent"));
      while (parent instanceof PDFRef) {
        root = parent;
        dict = ctx.lookup(parent);
        if (!(dict instanceof PDFDict)) break;
        parent = dict.get(PDFName.of("Parent"));
      }
      if (!seen.has(root.toString())) {
        seen.add(root.toString());
        roots.push(root);
      }
    }
  }
  if (!roots.length) return;
  // Two copies of one form (the same file added twice) would share field names, and a viewer
  // treats fields with one name as one: typing in either would change both. Later copies are renamed.
  const taken = new Set<string>();
  for (const root of roots) {
    const dict = ctx.lookup(root);
    if (!(dict instanceof PDFDict)) continue;
    const t = dict.lookup(PDFName.of("T"));
    if (!(t instanceof PDFString || t instanceof PDFHexString)) continue;
    const name = t.decodeText();
    let unique = name;
    for (let n = 2; taken.has(unique); n++) unique = `${name} (${n})`;
    taken.add(unique);
    if (unique !== name) dict.set(PDFName.of("T"), PDFHexString.fromText(unique));
  }
  const acro = ctx.obj({ Fields: roots });
  const src = sources.find(hasForm);
  const srcAcro = src?.catalog.lookup(PDFName.of("AcroForm"));
  if (src && srcAcro instanceof PDFDict) {
    const copier = PDFObjectCopier.for(src.context, ctx);
    for (const k of ["DA", "DR", "Q"]) {
      const v = srcAcro.get(PDFName.of(k));
      if (v) acro.set(PDFName.of(k), copier.copy(v));
    }
  }
  out.catalog.set(PDFName.of("AcroForm"), ctx.register(acro));
}

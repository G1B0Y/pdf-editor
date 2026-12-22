import {
  PDFButton,
  PDFDict,
  PDFDropdown,
  PDFHexString,
  PDFName,
  PDFRawStream,
  PDFSignature,
  PDFString,
  PDFTextField,
  decodePDFRawStream,
  type PDFObject,
} from "pdf-lib";
import { parseCalc, parseFormat, type FieldExtra } from "./model";
import type { SourceDoc } from "../store";
import { hasForm } from "./fill";
import { fitFontSize } from "./size";
import type { Box } from "../annotations/types";

/**
 * Form fields of the original PDF, read with pdf.js.
 * A field can have several widgets (the boxes you see), on one or more pages; they share one value.
 */

export type FieldValue = string | boolean | string[];

export type WidgetKind = "text" | "checkbox" | "radio" | "combo" | "list" | "signature";

export type Widget = {
  /** pdf.js annotation id, unique in its document. */
  id: string;
  /** The field's full name; widgets with the same name share a value. */
  name: string;
  kind: WidgetKind;
  /** The box in page space (the page as its own /Rotate shows it, points, origin top-left). */
  box: Box;
  /** Extra turn of the widget's content as seen, clockwise in degrees. */
  turn: number;
  readOnly: boolean;
  multiline: boolean;
  maxLen: number;
  comb: boolean;
  align: "left" | "center" | "right";
  /** Font size from the field's settings; 0 lets Pliego pick one that fits. */
  fontSize: number;
  color: string;
  /** For check boxes and radio buttons: the value this widget stands for when on. */
  onValue: string;
  options: { value: string; label: string }[];
  multiSelect: boolean;
  /** The value stored in the file. */
  initial: FieldValue;
  /** The field's own frame and fill, as its settings describe them. */
  border: { color: string; width: number } | null;
  background: string | null;
};

type PdfjsAnnotation = {
  id: string;
  subtype: string;
  fieldType?: string;
  fieldName?: string;
  rect: number[];
  rotation?: number;
  fieldValue?: unknown;
  checkBox?: boolean;
  radioButton?: boolean;
  pushButton?: boolean;
  exportValue?: string;
  buttonValue?: string;
  options?: { exportValue: string; displayValue: string }[];
  multiLine?: boolean;
  combo?: boolean;
  multiSelect?: boolean;
  readOnly?: boolean;
  hidden?: boolean;
  maxLen?: number;
  comb?: boolean;
  textAlignment?: number | null;
  defaultAppearanceData?: { fontSize?: number; fontColor?: Record<string, number> };
  borderColor?: ArrayLike<number> | null;
  backgroundColor?: ArrayLike<number> | null;
  borderStyle?: { width?: number };
};

const cache = new Map<string, Promise<Widget[]>>();

export const fieldKey = (docId: string, name: string) => `${docId}\u0000${name}`;

function hexColor(c?: Record<string, number>) {
  if (!c) return "#000000";
  const v = [c[0] ?? 0, c[1] ?? 0, c[2] ?? 0];
  return "#" + v.map((n) => Math.round(n).toString(16).padStart(2, "0")).join("");
}

function rgbOf(c: ArrayLike<number>) {
  return `rgb(${c[0] ?? 0} ${c[1] ?? 0} ${c[2] ?? 0})`;
}

function initialOf(a: PdfjsAnnotation, kind: WidgetKind): FieldValue {
  const v = a.fieldValue;
  switch (kind) {
    case "checkbox":
      return typeof v === "string" && v !== "Off" && (!a.exportValue || v === a.exportValue);
    case "radio":
      return typeof v === "string" && v !== "Off" ? v : "";
    case "list":
      return Array.isArray(v) ? v.map(String) : typeof v === "string" && v ? [v] : [];
    case "combo":
      return Array.isArray(v) ? String(v[0] ?? "") : typeof v === "string" ? v : "";
    default:
      return typeof v === "string" ? v : "";
  }
}

/** The widgets of one page, in reading order (top to bottom, then left to right). */
export function pageWidgets(doc: SourceDoc, index: number): Promise<Widget[]> {
  const key = `${doc.id}:${index}`;
  let p = cache.get(key);
  if (!p) {
    p = read(doc, index).catch(() => []);
    cache.set(key, p);
  }
  return p;
}

async function read(doc: SourceDoc, index: number): Promise<Widget[]> {
  const page = await doc.proxy.getPage(index + 1);
  const vp = page.getViewport({ scale: 1 });
  const annots = (await page.getAnnotations()) as PdfjsAnnotation[];
  const out: Widget[] = [];
  for (const a of annots) {
    if (a.subtype !== "Widget" || !a.fieldName || a.hidden) continue;
    let kind: WidgetKind | null = null;
    if (a.fieldType === "Tx") kind = "text";
    else if (a.fieldType === "Btn") kind = a.checkBox ? "checkbox" : a.radioButton ? "radio" : null;
    else if (a.fieldType === "Ch") kind = a.combo ? "combo" : "list";
    else if (a.fieldType === "Sig") kind = "signature";
    if (!kind) continue;
    const [x1, y1] = vp.convertToViewportPoint(a.rect[0], a.rect[1]) as number[];
    const [x2, y2] = vp.convertToViewportPoint(a.rect[2], a.rect[3]) as number[];
    const box = { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
    if (box.w < 1 || box.h < 1) continue;
    out.push({
      id: a.id,
      name: a.fieldName,
      kind,
      box,
      // /MK /R turns the content counter-clockwise; the page's /Rotate turns everything clockwise.
      turn: (((page.rotate - (a.rotation ?? 0)) % 360) + 360) % 360,
      readOnly: !!a.readOnly,
      multiline: !!a.multiLine,
      maxLen: a.maxLen ?? 0,
      comb: !!a.comb,
      align: a.textAlignment === 1 ? "center" : a.textAlignment === 2 ? "right" : "left",
      fontSize: a.defaultAppearanceData?.fontSize ?? 0,
      color: hexColor(a.defaultAppearanceData?.fontColor),
      onValue: (kind === "radio" ? a.buttonValue : a.exportValue) ?? "Yes",
      options: (a.options ?? []).map((o) => ({ value: o.exportValue, label: o.displayValue })),
      multiSelect: !!a.multiSelect,
      initial: initialOf(a, kind),
      border: a.borderColor && (a.borderStyle?.width ?? 1) > 0 ? { color: rgbOf(a.borderColor), width: a.borderStyle?.width ?? 1 } : null,
      background: a.backgroundColor ? rgbOf(a.backgroundColor) : null,
    });
  }
  out.sort((a, b) => (Math.abs(a.box.y - b.box.y) < 4 ? a.box.x - b.box.x : a.box.y - b.box.y));
  return out;
}

export type FormInfo = { fields: number };

const infoCache = new Map<string, Promise<FormInfo | null>>();

/** Whether a document has a form people can fill, and how many fields it has. */
export function formInfo(doc: SourceDoc): Promise<FormInfo | null> {
  let p = infoCache.get(doc.id);
  if (!p) {
    p = doc.lib
      .then((pdf) => {
        if (!hasForm(pdf)) return null;
        const n = pdf
          .getForm()
          .getFields()
          .filter((f) => !(f instanceof PDFButton) && !(f instanceof PDFSignature)).length;
        return n ? { fields: n } : null;
      })
      .catch(() => null);
    infoCache.set(doc.id, p);
  }
  return p;
}

/** The size text takes in a field on screen; see fitFontSize. */
export function fieldFontSize(w: Widget) {
  return fitFontSize(w.fontSize, (w.turn % 180 ? w.box.w : w.box.h) - 2, w.multiline);
}

const extraCache = new Map<string, Promise<Map<string, FieldExtra>>>();

function jsText(obj: PDFObject | undefined): string {
  if (obj instanceof PDFDict) return jsText(obj.lookup(PDFName.of("JS")));
  if (obj instanceof PDFString || obj instanceof PDFHexString) return obj.decodeText();
  if (obj instanceof PDFRawStream) {
    try {
      return new TextDecoder("latin1").decode(decodePDFRawStream(obj).decode());
    } catch {
      return "";
    }
  }
  return "";
}

/**
 * What pdf.js leaves out about each field of a file, by name: its tooltip, whether it is required,
 * and the format and calculation its scripts set up (Acrobat's AFNumber_Format, AFSimple_Calculate…).
 */
export function fieldExtras(doc: SourceDoc): Promise<Map<string, FieldExtra>> {
  let p = extraCache.get(doc.id);
  if (!p) {
    p = doc.lib
      .then((pdf) => {
        const map = new Map<string, FieldExtra>();
        if (!hasForm(pdf)) return map;
        for (const f of pdf.getForm().getFields()) {
          const dict = f.acroField.dict;
          const tu = dict.lookup(PDFName.of("TU"));
          // Scripts sit on the field, or on its only widget when the two are one dictionary.
          const aa = [dict, ...f.acroField.getWidgets().map((w) => w.dict)]
            .map((d) => d.lookup(PDFName.of("AA")))
            .find((x): x is PDFDict => x instanceof PDFDict);
          const script = (k: string) => (aa ? jsText(aa.lookup(PDFName.of(k))) : "");
          map.set(f.getName(), {
            tooltip: tu instanceof PDFString || tu instanceof PDFHexString ? tu.decodeText() : "",
            required: f.isRequired(),
            editable: f instanceof PDFDropdown && f.isEditable(),
            format: f instanceof PDFTextField ? parseFormat({ F: script("F"), V: script("V") }) : null,
            calc: f instanceof PDFTextField ? parseCalc(script("C")) : null,
          });
        }
        return map;
      })
      .catch(() => new Map<string, FieldExtra>());
    extraCache.set(doc.id, p);
  }
  return p;
}

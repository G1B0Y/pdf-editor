import type { Box } from "../annotations/types";
import type { FieldValue, Widget, WidgetKind } from "./fields";

/**
 * Every field Pliego shows, in one shape: those the PDF brought (read with pdf.js) and those
 * designed here. One FieldDef is one box on a page; boxes with the same key share their value.
 */

export type FieldKind = WidgetKind;

/** How a text field shows and checks its value. Numbers are kept plain ("1234.5") and shown formatted. */
export type Format =
  | { type: "number"; decimals: number; sep: 0 | 2; symbol: string }
  | { type: "percent"; decimals: number; sep: 0 | 2 }
  | { type: "date"; pattern: DatePattern }
  | { type: "email" }
  | { type: "phone" };

export type DatePattern = "dd/mm/yyyy" | "mm/dd/yyyy" | "yyyy-mm-dd";
export const DATE_PATTERNS: DatePattern[] = ["dd/mm/yyyy", "mm/dd/yyyy", "yyyy-mm-dd"];

export type CalcOp = "SUM" | "AVG" | "PRD" | "MIN" | "MAX";
export const CALC_OPS: Array<{ op: CalcOp; label: string }> = [
  { op: "SUM", label: "Suma" },
  { op: "AVG", label: "Promedio" },
  { op: "PRD", label: "Producto" },
  { op: "MIN", label: "Mínimo" },
  { op: "MAX", label: "Máximo" },
];

/** A value worked out from other fields, by their names. */
export type Calc = { op: CalcOp; fields: string[] };

export type FieldDef = Omit<Widget, "initial"> & {
  pageId: string;
  /** Where its value is kept in the store: fields with one key are one field. */
  key: string;
  /** The value it starts with. */
  initial: FieldValue;
  tooltip: string;
  required: boolean;
  /** A list that also takes text typed in. */
  editable: boolean;
  format: Format | null;
  calc: Calc | null;
  /** Set on fields the PDF brought and that were not changed here: the document it came from. */
  origin?: string;
};

/** Fields designed here, and the PDF's own fields they stand in for (by key), which leave the file. */
export type FormDesign = { defs: FieldDef[]; replaced: string[] };
export const EMPTY_FORM: FormDesign = { defs: [], replaced: [] };

/** Keys of designed fields: they belong to no source document. */
export const DESIGN_NS = "form";
const SEP = "\u0000";
export const designKey = (name: string) => `${DESIGN_NS}${SEP}${name}`;
export const keyName = (key: string) => key.slice(key.indexOf(SEP) + 1);
export const keySpace = (key: string) => key.slice(0, key.indexOf(SEP));

export const KIND_LABELS: Record<FieldKind, string> = {
  text: "Texto",
  checkbox: "Casilla",
  radio: "Opción",
  combo: "Lista desplegable",
  list: "Lista",
  signature: "Firma",
};

/** What a designer tool makes: the kinds, plus paragraphs and dates, which are text fields set up for them. */
export type FieldTool = "text" | "paragraph" | "date" | "checkbox" | "radio" | "combo" | "list" | "signature";

const SIZES: Record<FieldTool, [number, number]> = {
  text: [160, 22],
  paragraph: [240, 64],
  date: [96, 22],
  checkbox: [14, 14],
  radio: [14, 14],
  combo: [140, 22],
  list: [140, 64],
  signature: [180, 48],
};

const BASE_NAMES: Record<FieldTool, string> = {
  text: "Texto",
  paragraph: "Párrafo",
  date: "Fecha",
  checkbox: "Casilla",
  radio: "Grupo",
  combo: "Lista desplegable",
  list: "Lista",
  signature: "Firma",
};

export function defaultSize(tool: FieldTool) {
  return { w: SIZES[tool][0], h: SIZES[tool][1] };
}

/** The first "Base N" not taken. */
export function freeName(base: string, taken: Set<string>) {
  for (let n = 1; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`;
}

/** Makes a name unique among those taken, keeping it as it is when it already is. */
export function uniqueName(name: string, taken: Set<string>) {
  if (!taken.has(name)) return name;
  for (let n = 2; ; n++) if (!taken.has(`${name} (${n})`)) return `${name} (${n})`;
}

/**
 * A new field. A radio button joins `group` when given (the selected radio's field), as its next option.
 */
export function newField(
  tool: FieldTool,
  id: string,
  pageId: string,
  box: Box,
  taken: Set<string>,
  group?: FieldDef[],
): FieldDef {
  const kind: FieldKind = tool === "paragraph" || tool === "date" ? "text" : tool;
  let name = freeName(BASE_NAMES[tool], taken);
  let onValue = "Yes";
  if (kind === "radio") {
    const values = new Set((group ?? []).map((g) => g.onValue));
    onValue = freeName("Opción", values);
    if (group?.length) name = group[0].name;
  }
  const base = group?.[0];
  return {
    id,
    pageId,
    key: designKey(name),
    name,
    kind,
    box,
    turn: 0,
    readOnly: base?.readOnly ?? false,
    required: base?.required ?? false,
    multiline: tool === "paragraph",
    maxLen: 0,
    comb: false,
    align: "left",
    fontSize: 0,
    color: "#000000",
    onValue,
    options: kind === "combo" || kind === "list" ? ["Opción 1", "Opción 2", "Opción 3"].map((v) => ({ value: v, label: v })) : [],
    multiSelect: false,
    editable: false,
    initial: kind === "checkbox" ? false : kind === "list" ? [] : "",
    border: kind === "signature" ? { color: "#1d2a4d", width: 1 } : { color: "#5f6672", width: 1 },
    background: null,
    tooltip: "",
    format: tool === "date" ? { type: "date", pattern: "dd/mm/yyyy" } : null,
    calc: null,
  };
}

/** The PDF's own field as a FieldDef: the same box, the same settings. */
export function fromWidget(w: Widget, docId: string, pageId: string, extra?: FieldExtra): FieldDef {
  return {
    ...w,
    id: `${pageId}:${w.id}`,
    pageId,
    key: `${docId}${SEP}${w.name}`,
    tooltip: extra?.tooltip ?? "",
    required: extra?.required ?? false,
    editable: extra?.editable ?? false,
    format: extra?.format ?? null,
    calc: extra?.calc ?? null,
    origin: docId,
  };
}

/** What pdf.js does not tell about a field, read from the file itself (see fieldExtras). */
export type FieldExtra = { tooltip: string; required: boolean; editable: boolean; format: Format | null; calc: Calc | null };

/* ---------- Values: numbers, dates, checks ---------- */

/** A number typed by someone, in either style ("1,234.5" or "1.234,5"), as a plain number. */
export function parseNumber(text: string, sep: 0 | 2 = 0): number | null {
  let s = text.replace(/[^\d.,-]/g, "");
  if (!s || s === "-") return null;
  if (sep === 2) s = s.replace(/\./g, "").replace(",", ".");
  else if (/,\d{1,2}$/.test(s) && !s.includes(".")) s = s.replace(",", ".");
  else s = s.replace(/,/g, "");
  const neg = s.startsWith("-");
  s = s.replace(/-/g, "");
  if (!/^\d*\.?\d*$/.test(s) || s === ".") return null;
  const n = Number(s);
  return Number.isFinite(n) ? (neg ? -n : n) : null;
}

/** A plain number as text, without the noise of floating point. */
export function plain(n: number) {
  return String(Number(n.toPrecision(15)));
}

function groupDigits(n: number, decimals: number, sep: 0 | 2) {
  const fixed = Math.abs(n).toFixed(decimals);
  const [int, frac] = fixed.split(".");
  const g = sep === 2 ? "." : ",";
  const d = sep === 2 ? "," : ".";
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, g);
  return (n < 0 && Number(fixed) !== 0 ? "-" : "") + grouped + (frac ? d + frac : "");
}

/** The value as the field shows it (and as the downloaded PDF draws it). */
export function formatValue(format: Format | null, raw: string): string {
  if (!format || !raw) return raw;
  if (format.type === "number") {
    const n = parseNumber(raw);
    if (n === null) return raw;
    const s = groupDigits(n, format.decimals, format.sep);
    return format.symbol ? `${format.symbol} ${s}` : s;
  }
  if (format.type === "percent") {
    const n = parseNumber(raw);
    if (n === null) return raw;
    return `${groupDigits(n * 100, format.decimals, format.sep)}%`;
  }
  return raw;
}

/**
 * What is kept from what someone typed: numbers become plain ("1234.5"), percentages a fraction,
 * dates are written in the field's pattern. Text that cannot be read is kept as typed (checkValue flags it).
 */
export function normalize(format: Format | null, text: string): string {
  const t = text.trim();
  if (!format || !t) return format ? t : text;
  if (format.type === "number") {
    const n = parseNumber(t, format.sep);
    return n === null ? t : plain(n);
  }
  if (format.type === "percent") {
    const n = parseNumber(t.replace("%", ""), format.sep);
    return n === null ? t : plain(n / 100);
  }
  if (format.type === "date") {
    const d = readDate(t, format.pattern);
    return d ? writeDate(d, format.pattern) : t;
  }
  return t;
}

/** How a kept value is typed back when the field is being edited. */
export function editText(format: Format | null, raw: string): string {
  if (!format || !raw) return raw;
  if (format.type === "percent") {
    const n = parseNumber(raw);
    return n === null ? raw : plain(n * 100);
  }
  if (format.type === "number" && format.sep === 2) {
    const n = parseNumber(raw);
    return n === null ? raw : plain(n).replace(".", ",");
  }
  return raw;
}

type Ymd = { y: number; m: number; d: number };

export function readDate(text: string, pattern: DatePattern): Ymd | null {
  const parts = text.split(/[^\d]+/).filter(Boolean).map(Number);
  if (parts.length !== 3) return null;
  let y: number, m: number, d: number;
  // A four-digit first number is a year, whatever the pattern.
  if (String(text.trim().split(/[^\d]+/)[0]).length === 4 || pattern === "yyyy-mm-dd") [y, m, d] = parts;
  else if (pattern === "mm/dd/yyyy") [m, d, y] = parts;
  else [d, m, y] = parts;
  if (y < 100) y += 2000;
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return { y, m, d };
}

export function writeDate({ y, m, d }: Ymd, pattern: DatePattern) {
  const dd = String(d).padStart(2, "0");
  const mm = String(m).padStart(2, "0");
  const yyyy = String(y).padStart(4, "0");
  return pattern === "yyyy-mm-dd" ? `${yyyy}-${mm}-${dd}` : pattern === "mm/dd/yyyy" ? `${mm}/${dd}/${yyyy}` : `${dd}/${mm}/${yyyy}`;
}

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PHONE = /^\+?[\d\s()-]{6,20}$/;

/** Why a value does not fit its field's format, in words for the person filling it; null when it does. */
export function checkValue(format: Format | null, raw: string): string | null {
  if (!format || !raw.trim()) return null;
  switch (format.type) {
    case "number":
    case "percent":
      return parseNumber(raw) === null ? "Escribe un número." : null;
    case "date":
      return readDate(raw, format.pattern) ? null : `Escribe una fecha como ${format.pattern.replace("yyyy", "aaaa")}.`;
    case "email":
      return EMAIL.test(raw.trim()) ? null : "Escribe un correo como nombre@dominio.com.";
    case "phone":
      return PHONE.test(raw.trim()) && raw.replace(/\D/g, "").length >= 6 ? null : "Escribe un número de teléfono.";
  }
}

export function isEmpty(v: FieldValue | undefined) {
  return v === undefined || v === false || v === "" || (Array.isArray(v) && v.length === 0);
}

/** One field per key: the first box stands for the field. */
export function uniqueFields(all: FieldDef[]) {
  const seen = new Map<string, FieldDef>();
  for (const f of all) if (!seen.has(f.key)) seen.set(f.key, f);
  return [...seen.values()];
}

/** The key of the field a calculation names: in the same document first, then anywhere. */
function lookup(byName: Map<string, FieldDef[]>, name: string, space: string) {
  const list = byName.get(name);
  if (!list) return null;
  return (list.find((f) => keySpace(f.key) === space) ?? list[0]).key;
}

/**
 * Values worked out by calculated fields, from the values given (and the fields' own when unchanged).
 * Calculated fields that use others are worked out in turn until nothing changes.
 */
export function computeValues(all: FieldDef[], values: Record<string, FieldValue>): Record<string, string> {
  const fields = uniqueFields(all);
  const calcs = fields.filter((f) => f.calc && f.kind === "text");
  if (!calcs.length) return {};
  const byName = new Map<string, FieldDef[]>();
  for (const f of fields) byName.set(f.name, [...(byName.get(f.name) ?? []), f]);
  const initial = new Map(fields.map((f) => [f.key, f.initial]));
  const out: Record<string, string> = {};
  const valueOf = (key: string): number | null => {
    const v = key in out ? out[key] : key in values ? values[key] : initial.get(key);
    return typeof v === "string" ? parseNumber(v) : null;
  };
  for (let pass = 0; pass < 8; pass++) {
    let changed = false;
    for (const f of calcs) {
      const keys = f.calc!.fields.map((n) => lookup(byName, n, keySpace(f.key))).filter((k): k is string => !!k && k !== f.key);
      const nums = keys.map(valueOf);
      const given = nums.filter((n): n is number => n !== null);
      let r: number | null;
      switch (f.calc!.op) {
        case "SUM":
          r = given.reduce((a, b) => a + b, 0);
          break;
        case "PRD":
          r = given.length ? given.reduce((a, b) => a * b, 1) : null;
          break;
        case "AVG":
          r = given.length ? given.reduce((a, b) => a + b, 0) / given.length : null;
          break;
        case "MIN":
          r = given.length ? Math.min(...given) : null;
          break;
        case "MAX":
          r = given.length ? Math.max(...given) : null;
          break;
      }
      const text = r === null ? "" : plain(r);
      if (out[f.key] !== text) {
        out[f.key] = text;
        changed = true;
      }
    }
    if (!changed) break;
  }
  return out;
}

export type Problem = { key: string; name: string; pageId: string; reason: "required" | "invalid"; message: string };

/** Required fields left empty and values that do not fit their format, in page order. */
export function formProblems(all: FieldDef[], values: Record<string, FieldValue>, computed: Record<string, string> = {}): Problem[] {
  const out: Problem[] = [];
  for (const f of uniqueFields(all)) {
    if (f.kind === "signature") continue;
    const v = f.key in computed ? computed[f.key] : f.key in values ? values[f.key] : f.initial;
    if (f.required && isEmpty(v)) {
      out.push({ key: f.key, name: f.name, pageId: f.pageId, reason: "required", message: "Este campo es obligatorio." });
      continue;
    }
    if (f.kind === "text" && typeof v === "string" && !f.calc) {
      const why = checkValue(f.format, v);
      if (why) out.push({ key: f.key, name: f.name, pageId: f.pageId, reason: "invalid", message: why });
    }
  }
  return out;
}

/* ---------- Acrobat scripts: how other programs format and calculate ---------- */

const q = (s: string) => JSON.stringify(s);

/** Format (F), keystroke (K) and validate (V) scripts in the form Acrobat and most viewers know. */
export function formatScripts(f: Format | null): { F?: string; K?: string; V?: string } {
  if (!f) return {};
  switch (f.type) {
    case "number": {
      const args = `${f.decimals}, ${f.sep}, 0, 0, ${q(f.symbol ? f.symbol + " " : "")}, true`;
      return { F: `AFNumber_Format(${args});`, K: `AFNumber_Keystroke(${args});` };
    }
    case "percent":
      return { F: `AFPercent_Format(${f.decimals}, ${f.sep});`, K: `AFPercent_Keystroke(${f.decimals}, ${f.sep});` };
    case "date":
      return { F: `AFDate_FormatEx(${q(f.pattern)});`, K: `AFDate_KeystrokeEx(${q(f.pattern)});` };
    case "email":
      return {
        V: `/* pliego:email */ if (event.value && !/^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$/.test(event.value)) { app.alert("Escribe un correo como nombre@dominio.com."); event.rc = false; }`,
      };
    case "phone":
      return {
        V: `/* pliego:phone */ if (event.value && !/^\\+?[\\d\\s()-]{6,20}$/.test(event.value)) { app.alert("Escribe un número de teléfono."); event.rc = false; }`,
      };
  }
}

export function calcScript(c: Calc) {
  return `AFSimple_Calculate(${q(c.op)}, new Array(${c.fields.map(q).join(", ")}));`;
}

/** Reads the format back from a field's scripts (those above, and Acrobat's own). */
export function parseFormat(scripts: { F?: string; V?: string }): Format | null {
  const F = scripts.F ?? "";
  let m = /AFNumber_Format\(\s*(\d+)\s*,\s*(\d+)\s*,\s*\d+\s*,\s*\d+\s*,\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/.exec(F);
  if (m) {
    const symbol = m[3].slice(1, -1).replace(/\\(.)/g, "$1").trim();
    return { type: "number", decimals: Number(m[1]), sep: Number(m[2]) >= 2 ? 2 : 0, symbol };
  }
  m = /AFPercent_Format\(\s*(\d+)\s*,\s*(\d+)/.exec(F);
  if (m) return { type: "percent", decimals: Number(m[1]), sep: Number(m[2]) >= 2 ? 2 : 0 };
  m = /AFDate_Format(?:Ex)?\(\s*["']([^"']+)["']/.exec(F);
  if (m) {
    const p = m[1].toLowerCase();
    const pattern: DatePattern = p.startsWith("y") ? "yyyy-mm-dd" : p.startsWith("m") ? "mm/dd/yyyy" : "dd/mm/yyyy";
    return { type: "date", pattern };
  }
  const V = scripts.V ?? "";
  if (V.includes("pliego:email")) return { type: "email" };
  if (V.includes("pliego:phone")) return { type: "phone" };
  return null;
}

export function parseCalc(js: string | undefined): Calc | null {
  const m = /AFSimple_Calculate\(\s*["'](SUM|AVG|PRD|MIN|MAX)["']\s*,\s*(?:new\s+Array\s*\(([^)]*)\)|\[([^\]]*)\]|["']([^"']*)["'])/.exec(js ?? "");
  if (!m) return null;
  const list = m[2] ?? m[3];
  const fields = list !== undefined ? [...list.matchAll(/"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'/g)].map((x) => (x[1] ?? x[2]).replace(/\\(.)/g, "$1")) : m[4].split(",").map((s) => s.trim()).filter(Boolean);
  return { op: m[1] as CalcOp, fields };
}

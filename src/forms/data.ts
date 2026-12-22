import type { Fields } from "../store";
import type { FieldValue } from "./fields";
import { normalize, uniqueFields, type FieldDef, type FieldKind } from "./model";

/**
 * The answers of a form, out to a file and back: FDF and XFDF (what Acrobat and most PDF programs
 * read and write), JSON, and CSV for spreadsheets. Fields are matched by name.
 */

export type DataFormat = "fdf" | "xfdf" | "json" | "csv";

export const DATA_FORMATS: Array<{ format: DataFormat; label: string; hint: string; ext: string; mime: string }> = [
  { format: "xfdf", label: "XFDF", hint: "Para Acrobat y otros programas de PDF. Lo recomendado.", ext: "xfdf", mime: "application/vnd.adobe.xfdf" },
  { format: "fdf", label: "FDF", hint: "El formato clásico de datos de formularios PDF.", ext: "fdf", mime: "application/vnd.fdf" },
  { format: "csv", label: "CSV", hint: "Para abrir en Excel o Google Sheets: una columna por campo.", ext: "csv", mime: "text/csv" },
  { format: "json", label: "JSON", hint: "Para programas y automatizaciones.", ext: "json", mime: "application/json" },
];

export type Entry = { name: string; kind: FieldKind; value: FieldValue; onValue: string };

/** One entry per field (signatures have no answer to export), with its value now. */
export function formEntries(all: FieldDef[], values: Fields, computed: Record<string, string> = {}): Entry[] {
  return uniqueFields(all)
    .filter((f) => f.kind !== "signature")
    .map((f) => ({
      name: f.name,
      kind: f.kind,
      value: f.key in computed ? computed[f.key] : f.key in values ? values[f.key] : f.initial,
      onValue: f.onValue,
    }));
}

/* ---------- Writing ---------- */

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function listOf(e: Entry): string[] {
  if (Array.isArray(e.value)) return e.value;
  if (e.kind === "checkbox") return [e.value === true ? e.onValue || "Yes" : "Off"];
  if (e.kind === "radio") return [e.value ? String(e.value) : "Off"];
  return [String(e.value ?? "")];
}

/** A PDF text string: plain ASCII as it is, anything else as UTF-16 with its byte order mark. */
function pdfString(s: string) {
  if (/^[\x20-\x7e]*$/.test(s)) return `(${s.replace(/[\\()]/g, (c) => "\\" + c)})`;
  let hex = "FEFF";
  for (let i = 0; i < s.length; i++) hex += s.charCodeAt(i).toString(16).padStart(4, "0").toUpperCase();
  return `<${hex}>`;
}

/** A PDF name: what is not a plain character is written as #xx (its UTF-8 bytes). */
function pdfName(s: string) {
  let out = "/";
  for (const b of new TextEncoder().encode(s)) {
    const c = String.fromCharCode(b);
    out += b > 0x20 && b < 0x7f && !"#()<>[]{}/%".includes(c) ? c : "#" + b.toString(16).padStart(2, "0");
  }
  return out;
}

function fdf(entries: Entry[], file: string) {
  const fields = entries.map((e) => {
    let v: string;
    if (e.kind === "checkbox" || e.kind === "radio") v = pdfName(listOf(e)[0]);
    else if (e.kind === "list") v = `[${listOf(e).map(pdfString).join(" ")}]`;
    else v = pdfString(listOf(e)[0]);
    return `<< /T ${pdfString(e.name)} /V ${v} >>`;
  });
  return [
    "%FDF-1.2",
    "%\u00e2\u00e3\u00cf\u00d3",
    "1 0 obj",
    `<< /FDF << /Fields [\n${fields.join("\n")}\n] /F ${pdfString(file)} >> >>`,
    "endobj",
    "trailer",
    "<< /Root 1 0 R >>",
    "%%EOF",
    "",
  ].join("\n");
}

type Tree = Map<string, { entry?: Entry; kids: Tree }>;

function xfdf(entries: Entry[], file: string) {
  // Names with dots are a hierarchy: written as nested fields, as Acrobat does.
  const root: Tree = new Map();
  for (const e of entries) {
    let node = root;
    const parts = e.name.split(".");
    parts.forEach((p, i) => {
      if (!node.has(p)) node.set(p, { kids: new Map() });
      const n = node.get(p)!;
      if (i === parts.length - 1) n.entry = e;
      node = n.kids;
    });
  }
  const write = (t: Tree, pad: string): string =>
    [...t]
      .map(([name, n]) => {
        const values = n.entry ? listOf(n.entry).map((v) => `${pad}  <value>${xml(v)}</value>\n`).join("") : "";
        return `${pad}<field name="${xml(name)}">\n${values}${write(n.kids, pad + "  ")}${pad}</field>\n`;
      })
      .join("");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<xfdf xmlns="http://ns.adobe.com/xfdf/" xml:space="preserve">\n  <f href="${xml(file)}"/>\n  <fields>\n${write(root, "    ")}  </fields>\n</xfdf>\n`;
}

function csvCell(s: string) {
  return /[",;\n\r]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

function csvValue(e: Entry) {
  if (e.kind === "checkbox") return e.value === true ? "Sí" : "No";
  if (Array.isArray(e.value)) return e.value.join("; ");
  return String(e.value ?? "");
}

/** The file's text, in the format chosen. `file` is the PDF the answers belong to. */
export function writeData(entries: Entry[], format: DataFormat, file: string): string {
  switch (format) {
    case "fdf":
      return fdf(entries, file);
    case "xfdf":
      return xfdf(entries, file);
    case "json":
      return JSON.stringify(Object.fromEntries(entries.map((e) => [e.name, e.value])), null, 2) + "\n";
    case "csv":
      // With a byte order mark, so Excel reads accents right.
      return "\ufeff" + [entries.map((e) => csvCell(e.name)).join(","), entries.map((e) => csvCell(csvValue(e))).join(",")].join("\r\n") + "\r\n";
  }
}

/** FDF is written in Latin-1 bytes (its strings carry their own encoding); the rest in UTF-8. */
export function dataBytes(text: string, format: DataFormat) {
  if (format !== "fdf") return new TextEncoder().encode(text);
  return Uint8Array.from(text, (c) => c.charCodeAt(0) & 0xff);
}

/* ---------- Reading ---------- */

export type Parsed = Map<string, string | string[] | boolean>;

export class DataError extends Error {}

/** Reads answers from a file of any of the four formats (told apart by their content). */
export function readData(bytes: Uint8Array): Parsed {
  const head = new TextDecoder("latin1").decode(bytes.slice(0, 2048)).replace(/^\ufeff|^ï»¿/, "").trimStart();
  if (head.startsWith("%FDF")) return readFdf(new TextDecoder("latin1").decode(bytes));
  const text = new TextDecoder("utf-8").decode(bytes).replace(/^\ufeff/, "");
  if (/<xfdf[\s>]/.test(head)) return readXfdf(text);
  if (/^[{[]/.test(text.trimStart())) return readJson(text);
  return readCsv(text);
}

function readJson(text: string): Parsed {
  let obj: unknown;
  try {
    obj = JSON.parse(text);
  } catch {
    throw new DataError("json");
  }
  if (Array.isArray(obj)) obj = obj[0];
  if (!obj || typeof obj !== "object") throw new DataError("json");
  const out: Parsed = new Map();
  const walk = (o: Record<string, unknown>, prefix: string) => {
    for (const [k, v] of Object.entries(o)) {
      const name = prefix + k;
      if (v && typeof v === "object" && !Array.isArray(v)) walk(v as Record<string, unknown>, name + ".");
      else if (Array.isArray(v)) out.set(name, v.map(String));
      else if (typeof v === "boolean") out.set(name, v);
      else if (v !== null && v !== undefined) out.set(name, String(v));
    }
  };
  walk(obj as Record<string, unknown>, "");
  return out;
}

function readXfdf(text: string): Parsed {
  return new XfdfReader(text).fields();
}

/**
 * A small reader for XFDF's <field name><value/></field> tree, so it works the same in the
 * browser and in tests (no DOM needed).
 */
class XfdfReader {
  constructor(private text: string) {}
  fields(): Parsed {
    const out: Parsed = new Map();
    const stack: string[] = [];
    const values = new Map<string, string[]>();
    const re = /<(\/?)(field|value)\b([^>]*?)(\/?)>|<!\[CDATA\[([\s\S]*?)\]\]>/g;
    let m: RegExpExecArray | null;
    let inValue = false;
    let buf = "";
    let last = 0;
    while ((m = re.exec(this.text))) {
      if (inValue) buf += m[5] !== undefined ? m[5] : unxml(this.text.slice(last, m.index));
      last = re.lastIndex;
      if (m[5] !== undefined) continue;
      const [, close, tag, attrs, selfClose] = m;
      if (tag === "field") {
        if (close) stack.pop();
        else {
          const name = /name\s*=\s*"([^"]*)"|name\s*=\s*'([^']*)'/.exec(attrs);
          const n = unxml(name?.[1] ?? name?.[2] ?? "");
          if (!selfClose) stack.push(n);
          else values.set([...stack, n].join("."), values.get([...stack, n].join(".")) ?? []);
        }
      } else if (tag === "value") {
        if (close) {
          const key = stack.join(".");
          values.set(key, [...(values.get(key) ?? []), buf]);
          inValue = false;
        } else if (selfClose) {
          const key = stack.join(".");
          values.set(key, [...(values.get(key) ?? []), ""]);
        } else {
          inValue = true;
          buf = "";
        }
      }
    }
    if (!/<fields[\s>]/.test(this.text)) throw new DataError("xfdf");
    for (const [k, v] of values) if (k) out.set(k, v.length === 1 ? v[0] : v);
    return out;
  }
}

function unxml(s: string) {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, "&");
}

/* FDF: just enough of PDF's object syntax to read the field list. */

type PdfVal = string | number | boolean | null | { name: string } | PdfVal[] | Map<string, PdfVal>;

function decodePdfText(bytes: number[]) {
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    let s = "";
    for (let i = 2; i + 1 < bytes.length; i += 2) s += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    return s;
  }
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder().decode(Uint8Array.from(bytes.slice(3)));
  return String.fromCharCode(...bytes);
}

class FdfReader {
  i = 0;
  constructor(private s: string) {}
  ws() {
    for (;;) {
      while (this.i < this.s.length && /\s/.test(this.s[this.i])) this.i++;
      if (this.s[this.i] === "%") while (this.i < this.s.length && this.s[this.i] !== "\n" && this.s[this.i] !== "\r") this.i++;
      else return;
    }
  }
  value(): PdfVal {
    this.ws();
    const c = this.s[this.i];
    if (c === "<" && this.s[this.i + 1] === "<") {
      this.i += 2;
      const d = new Map<string, PdfVal>();
      for (;;) {
        this.ws();
        if (this.s.startsWith(">>", this.i)) {
          this.i += 2;
          return d;
        }
        if (this.i >= this.s.length) throw new DataError("fdf");
        const k = this.value();
        const v = this.value();
        if (k && typeof k === "object" && "name" in k) d.set(k.name, v);
      }
    }
    if (c === "[") {
      this.i++;
      const a: PdfVal[] = [];
      for (;;) {
        this.ws();
        if (this.s[this.i] === "]") {
          this.i++;
          return a;
        }
        if (this.i >= this.s.length) throw new DataError("fdf");
        a.push(this.value());
      }
    }
    if (c === "(") return this.literal();
    if (c === "<") {
      const end = this.s.indexOf(">", this.i);
      const hex = this.s.slice(this.i + 1, end).replace(/\s/g, "");
      this.i = end + 1;
      const bytes: number[] = [];
      for (let k = 0; k < hex.length; k += 2) bytes.push(parseInt(hex.slice(k, k + 2).padEnd(2, "0"), 16));
      return decodePdfText(bytes);
    }
    if (c === "/") {
      this.i++;
      let n = "";
      while (this.i < this.s.length && !/[\s/[\]<>()%{}]/.test(this.s[this.i])) n += this.s[this.i++];
      const raw = n.replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
      const bytes = Uint8Array.from(raw, (ch) => ch.charCodeAt(0));
      let name: string;
      try {
        name = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        name = raw;
      }
      return { name };
    }
    const m = /^(true|false|null|[+-]?\d*\.?\d+(?:\s+\d+\s+R)?)/.exec(this.s.slice(this.i, this.i + 40));
    if (m) {
      this.i += m[0].length;
      if (m[0] === "true" || m[0] === "false") return m[0] === "true";
      if (m[0] === "null" || m[0].endsWith("R")) return null;
      return Number(m[0]);
    }
    this.i++;
    return null;
  }
  literal(): string {
    this.i++;
    const bytes: number[] = [];
    let depth = 1;
    while (this.i < this.s.length) {
      const ch = this.s[this.i++];
      if (ch === "\\") {
        const n = this.s[this.i++];
        const map: Record<string, number> = { n: 10, r: 13, t: 9, b: 8, f: 12, "(": 40, ")": 41, "\\": 92 };
        if (n in map) bytes.push(map[n]);
        else if (/[0-7]/.test(n)) {
          let o = n;
          while (o.length < 3 && /[0-7]/.test(this.s[this.i])) o += this.s[this.i++];
          bytes.push(parseInt(o, 8) & 0xff);
        } else if (n === "\r") {
          if (this.s[this.i] === "\n") this.i++;
        } else if (n !== "\n") bytes.push(n.charCodeAt(0));
        continue;
      }
      if (ch === "(") depth++;
      if (ch === ")" && --depth === 0) break;
      bytes.push(ch.charCodeAt(0) & 0xff);
    }
    return decodePdfText(bytes);
  }
}

function readFdf(text: string): Parsed {
  const at = text.indexOf("/Fields");
  if (at < 0) throw new DataError("fdf");
  const r = new FdfReader(text);
  r.i = at + "/Fields".length;
  const fields = r.value();
  if (!Array.isArray(fields)) throw new DataError("fdf");
  const out: Parsed = new Map();
  const walk = (list: PdfVal[], prefix: string) => {
    for (const f of list) {
      if (!(f instanceof Map)) continue;
      const t = f.get("T");
      const name = typeof t === "string" ? prefix + t : prefix.replace(/\.$/, "");
      const kids = f.get("Kids");
      if (Array.isArray(kids)) walk(kids, name ? name + "." : "");
      if (!f.has("V") || !name) continue;
      const v = f.get("V")!;
      const one = (x: PdfVal) => (typeof x === "string" ? x : x && typeof x === "object" && "name" in x ? x.name : typeof x === "number" ? String(x) : "");
      out.set(name, Array.isArray(v) ? v.map(one) : one(v));
    }
  };
  walk(fields, "");
  return out;
}

/** CSV or tab-separated text, as a spreadsheet saves it: names in the first row, answers in the second. */
function readCsv(text: string): Parsed {
  const first = text.split(/\r?\n/, 1)[0] ?? "";
  const delim = [",", ";", "\t"].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === delim) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  const [names, values] = rows.filter((r) => r.some((c) => c.trim()));
  if (!names || !values) throw new DataError("csv");
  const out: Parsed = new Map();
  names.forEach((n, i) => n.trim() && out.set(n.trim(), values[i] ?? ""));
  return out;
}

/* ---------- Matching answers to fields ---------- */

const TRUE = new Set(["true", "yes", "on", "sí", "si", "1", "x", "verdadero"]);

function asValue(f: FieldDef, raw: string | string[] | boolean): FieldValue | undefined {
  const list = Array.isArray(raw) ? raw : [typeof raw === "boolean" ? String(raw) : raw];
  const first = list[0] ?? "";
  const pick = (v: string) => f.options.find((o) => o.value === v)?.value ?? f.options.find((o) => o.label.toLowerCase() === v.toLowerCase())?.value;
  switch (f.kind) {
    case "checkbox":
      return raw === true || TRUE.has(first.trim().toLowerCase()) || (!!f.onValue && first === f.onValue);
    case "radio":
      if (!first || first === "Off") return "";
      return first;
    case "combo":
      if (!first) return "";
      return pick(first) ?? (f.editable ? first : undefined);
    case "list": {
      const items = list.flatMap((v) => (Array.isArray(raw) ? [v] : v.split(/\s*;\s*/))).filter(Boolean);
      const vals = items.map(pick).filter((v): v is string => !!v);
      return f.multiSelect ? vals : vals.slice(0, 1);
    }
    case "text":
      return normalize(f.format, list.join(f.multiline ? "\n" : ", "));
    default:
      return undefined;
  }
}

export type Applied = { values: Fields; matched: number; unknown: string[] };

/** The values the answers give to the form's fields; names no field has are listed apart. Calculated fields keep calculating. */
export function applyData(all: FieldDef[], parsed: Parsed): Applied {
  const byName = new Map<string, FieldDef[]>();
  for (const f of uniqueFields(all)) byName.set(f.name, [...(byName.get(f.name) ?? []), f]);
  const values: Fields = {};
  const unknown: string[] = [];
  let matched = 0;
  for (const [name, raw] of parsed) {
    const fields = byName.get(name) ?? byName.get(name.trim());
    if (!fields) {
      unknown.push(name);
      continue;
    }
    let used = false;
    for (const f of fields) {
      if (f.calc || f.kind === "signature") continue;
      const v = asValue(f, raw);
      if (v === undefined) continue;
      values[f.key] = v;
      used = true;
    }
    if (used) matched++;
  }
  return { values, matched, unknown };
}

/** Every answer back to empty (calculated fields follow by themselves). */
export function clearedValues(all: FieldDef[]): Fields {
  const out: Fields = {};
  for (const f of uniqueFields(all)) {
    if (f.calc || f.kind === "signature" || f.readOnly) continue;
    out[f.key] = f.kind === "checkbox" ? false : f.kind === "list" ? [] : "";
  }
  return out;
}

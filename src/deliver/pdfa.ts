import fontkit from "@pdf-lib/fontkit";
import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  type PDFDocument,
  type PDFObject,
} from "pdf-lib";
import { Lexer } from "../textedit/contentStream";

/**
 * PDF/A: the version of PDF made to be kept and read the same way for decades. Archives and many
 * public offices ask for it. Everything the file needs to be drawn travels inside it (the fonts,
 * a colour profile), it describes itself in standard metadata, and it carries nothing that could
 * change or run (scripts, passwords).
 *
 * The file is made PDF/A-2b; with attached files it is PDF/A-3b, the part that allows them.
 * What cannot be put right (a font that is not inside the file and is not one of the standard
 * ones, colours for printing presses) is reported: then the file is not declared PDF/A.
 */

export type FontFace = "sans" | "serif" | "mono";
/** The bytes of a bundled font (Liberation, measured like Helvetica, Times and Courier). */
export type FontLoader = (face: FontFace, bold: boolean, italic: boolean) => Promise<Uint8Array>;

export type PdfaProblem =
  /** A font used on the pages is not inside the file and has no stand-in. */
  | { kind: "font"; name: string }
  /** Colours meant for a printing press (CMYK), with no profile to read them. */
  | { kind: "cmyk" }
  /** Encrypted with a password. */
  | { kind: "encrypted" };

export type PdfaReport = {
  /** 2 or 3: the part of PDF/A the file declares; null when it could not be made PDF/A. */
  part: 2 | 3 | null;
  problems: PdfaProblem[];
  /** Standard fonts now inside the file. */
  fontsEmbedded: string[];
  /** Scripts and actions taken out. */
  scriptsRemoved: number;
  /** Annotations that could not be shown the same everywhere, taken out. */
  annotsRemoved: number;
};

export type PdfaMeta = {
  title: string;
  author: string;
  subject: string;
  keywords: string[];
  date: Date;
  /** The file also meets PDF/UA (accessible): the metadata says so. */
  ua?: boolean;
};

/* ---------- Colour profile ---------- */

/**
 * A small sRGB ICC profile (version 2, display class), written here rather than shipped: the
 * standard primaries adapted to D50 and a 2.2 curve. Enough for readers to know what the RGB
 * numbers of the file mean.
 */
export function srgbProfile(): Uint8Array {
  const tags: Array<[string, Uint8Array]> = [];
  const enc = new TextEncoder();
  const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const s15 = (v: number) => u32(Math.round(v * 65536) >>> 0);
  const xyz = (x: number, y: number, z: number) => new Uint8Array([...enc.encode("XYZ "), 0, 0, 0, 0, ...s15(x), ...s15(y), ...s15(z)]);
  const desc = (t: string) => {
    const a = enc.encode(t);
    return new Uint8Array([...enc.encode("desc"), 0, 0, 0, 0, ...u32(a.length + 1), ...a, 0, ...u32(0), ...u32(0), 0, 0, 0, ...Array.from({ length: 67 }, () => 0)]);
  };
  const curve = new Uint8Array([...enc.encode("curv"), 0, 0, 0, 0, ...u32(1), 2, 51]); // gamma 2.2 as u8.8 (563)
  tags.push(["desc", desc("sRGB IEC61966-2.1")]);
  tags.push(["cprt", new Uint8Array([...enc.encode("text"), 0, 0, 0, 0, ...enc.encode("No copyright, use freely"), 0])]);
  tags.push(["wtpt", xyz(0.9642, 1, 0.8249)]);
  tags.push(["rXYZ", xyz(0.4361, 0.2225, 0.0139)]);
  tags.push(["gXYZ", xyz(0.3851, 0.7169, 0.0971)]);
  tags.push(["bXYZ", xyz(0.1431, 0.0606, 0.7141)]);
  tags.push(["rTRC", curve]);
  tags.push(["gTRC", curve]);
  tags.push(["bTRC", curve]);
  const pad = (n: number) => (n + 3) & ~3;
  let offset = 128 + 4 + tags.length * 12;
  const table: number[] = [...u32(tags.length)];
  const data: number[] = [];
  const placed = new Map<Uint8Array, number>();
  for (const [sig, bytes] of tags) {
    let at = placed.get(bytes);
    if (at === undefined) {
      at = offset;
      placed.set(bytes, at);
      data.push(...bytes, ...Array.from({ length: pad(bytes.length) - bytes.length }, () => 0));
      offset += pad(bytes.length);
    }
    table.push(...enc.encode(sig), ...u32(at), ...u32(bytes.length));
  }
  const size = 128 + table.length + data.length;
  const header = [
    ...u32(size),
    0, 0, 0, 0, // preferred CMM
    2, 0x10, 0, 0, // version 2.1
    ...enc.encode("mntr"),
    ...enc.encode("RGB "),
    ...enc.encode("XYZ "),
    0x07, 0xea, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, // 2026-01-01
    ...enc.encode("acsp"),
    0, 0, 0, 0, // platform
    0, 0, 0, 0, // flags
    0, 0, 0, 0, // manufacturer
    0, 0, 0, 0, // model
    0, 0, 0, 0, 0, 0, 0, 0, // attributes
    0, 0, 0, 0, // perceptual
    ...s15(0.9642), ...s15(1), ...s15(0.8249), // D50
    0, 0, 0, 0, // creator
    ...Array.from({ length: 16 }, () => 0), // profile id
    ...Array.from({ length: 28 }, () => 0),
  ];
  return new Uint8Array([...header, ...table, ...data]);
}

/* ---------- Fonts ---------- */

/** The standard fonts a reader is supposed to have, and the bundled face that measures the same. */
function standIn(base: string): { face: FontFace; bold: boolean; italic: boolean } | null {
  const name = base.replace(/^[A-Z]{6}\+/, "");
  const lower = name.toLowerCase().replace(/[\s_-]/g, "");
  const bold = /bold|black|heavy/.test(lower);
  const italic = /italic|oblique/.test(lower);
  if (/^(helvetica|arial|liberationsans)/.test(lower)) return { face: "sans", bold, italic };
  if (/^(times|liberationserif)/.test(lower)) return { face: "serif", bold, italic };
  if (/^(courier|liberationmono)/.test(lower)) return { face: "mono", bold, italic };
  return null;
}

/** Windows' Latin encoding, codes 128 to 159 (the rest is Latin-1). */
const WIN_HIGH: Record<number, number> = {
  128: 0x20ac, 130: 0x201a, 131: 0x0192, 132: 0x201e, 133: 0x2026, 134: 0x2020, 135: 0x2021, 136: 0x02c6, 137: 0x2030, 138: 0x0160, 139: 0x2039, 140: 0x0152, 142: 0x017d,
  145: 0x2018, 146: 0x2019, 147: 0x201c, 148: 0x201d, 149: 0x2022, 150: 0x2013, 151: 0x2014, 152: 0x02dc, 153: 0x2122, 154: 0x0161, 155: 0x203a, 156: 0x0153, 158: 0x017e, 159: 0x0178,
};
const winAnsi = (code: number) => (code >= 128 && code < 160 ? (WIN_HIGH[code] ?? null) : code);

type Fk = {
  unitsPerEm: number;
  ascent: number;
  descent: number;
  capHeight: number;
  italicAngle: number;
  bbox: { minX: number; minY: number; maxX: number; maxY: number };
  postscriptName: string;
  numGlyphs: number;
  glyphForCodePoint: (c: number) => { advanceWidth: number; id: number };
  getGlyph: (id: number) => { name?: string; advanceWidth: number };
};

/** Puts a bundled font inside the file in place of a standard font the file only named. */
function embedStandIn(ctx: PDFDocument["context"], font: PDFDict, bytes: Uint8Array) {
  const fk = fontkit.create(bytes) as unknown as Fk;
  const k = 1000 / fk.unitsPerEm;
  // The code each byte of the text stands for: Windows' Latin encoding, with the file's own changes.
  const enc = font.lookup(PDFName.of("Encoding"));
  const names = new Map<number, string>();
  if (enc instanceof PDFDict) {
    const diffs = enc.lookup(PDFName.of("Differences"));
    if (diffs instanceof PDFArray) {
      let code = 0;
      for (let i = 0; i < diffs.size(); i++) {
        const v = diffs.lookup(i);
        if (v instanceof PDFNumber) code = v.asNumber();
        else if (v instanceof PDFName) names.set(code++, v.decodeText());
      }
    }
  }
  let byName: Map<string, number> | null = null;
  const widthOf = (code: number) => {
    const named = names.get(code);
    if (named) {
      if (!byName) {
        byName = new Map();
        for (let id = 0; id < fk.numGlyphs; id++) {
          const n = fk.getGlyph(id).name;
          if (n && !byName.has(n)) byName.set(n, id);
        }
      }
      const id = byName.get(named);
      return id === undefined ? 0 : fk.getGlyph(id).advanceWidth * k;
    }
    const cp = winAnsi(code);
    return cp === null ? 0 : fk.glyphForCodePoint(cp).advanceWidth * k;
  };
  const widths = Array.from({ length: 256 - 32 }, (_, i) => Math.round(widthOf(i + 32)));
  const file = ctx.flateStream(bytes, { Length1: bytes.length });
  const descriptor = ctx.obj({
    Type: "FontDescriptor",
    FontName: fk.postscriptName,
    // Not symbolic: its letters are the Latin ones.
    Flags: 32 | (fk.italicAngle ? 64 : 0),
    FontBBox: [fk.bbox.minX * k, fk.bbox.minY * k, fk.bbox.maxX * k, fk.bbox.maxY * k].map(Math.round),
    ItalicAngle: fk.italicAngle,
    Ascent: Math.round(fk.ascent * k),
    Descent: Math.round(fk.descent * k),
    CapHeight: Math.round((fk.capHeight || fk.ascent * 0.7) * k),
    StemV: 80,
    FontFile2: ctx.register(file),
  });
  font.set(PDFName.of("Subtype"), PDFName.of("TrueType"));
  font.set(PDFName.of("BaseFont"), PDFName.of(fk.postscriptName));
  font.set(PDFName.of("FirstChar"), PDFNumber.of(32));
  font.set(PDFName.of("LastChar"), PDFNumber.of(255));
  font.set(PDFName.of("Widths"), ctx.obj(widths));
  font.set(PDFName.of("FontDescriptor"), ctx.register(descriptor));
  if (enc instanceof PDFDict) enc.set(PDFName.of("BaseEncoding"), PDFName.of("WinAnsiEncoding"));
  else font.set(PDFName.of("Encoding"), PDFName.of("WinAnsiEncoding"));
}

/**
 * Puts inside the file the standard fonts it only names (Helvetica, Times, Courier), with bundled
 * faces that measure the same. Returns those put in, and the names of others missing that cannot be.
 */
export async function embedStandardFonts(doc: PDFDocument, loadFont: FontLoader) {
  const ctx = doc.context;
  const fonts = new Set<PDFDict>();
  for (const res of resourceDicts(doc)) {
    const d = res.lookup(PDFName.of("Font"));
    if (!(d instanceof PDFDict)) continue;
    for (const [, v] of d.entries()) {
      const f = ctx.lookup(v);
      if (f instanceof PDFDict) fonts.add(f);
    }
  }
  const missing = new Set<string>();
  const done: string[] = [];
  for (const f of fonts) {
    if (embedded(f)) continue;
    const base = f.lookup(PDFName.of("BaseFont"));
    const name = base instanceof PDFName ? base.decodeText() : "sin nombre";
    const sub = f.lookup(PDFName.of("Subtype"));
    const simple = sub === PDFName.of("Type1") || sub === PDFName.of("TrueType") || sub === PDFName.of("MMType1");
    const s = simple ? standIn(name) : null;
    if (!s) {
      missing.add(name.replace(/^[A-Z]{6}\+/, ""));
      continue;
    }
    embedStandIn(ctx, f, await loadFont(s.face, s.bold, s.italic));
    done.push(name);
  }
  return { embedded: done, missing: [...missing] };
}

function embedded(font: PDFDict): boolean {
  const sub = font.lookup(PDFName.of("Subtype"));
  if (sub === PDFName.of("Type3")) return true;
  let fd: PDFObject | undefined = font.lookup(PDFName.of("FontDescriptor"));
  if (sub === PDFName.of("Type0")) {
    const kids = font.lookup(PDFName.of("DescendantFonts"));
    const kid = kids instanceof PDFArray ? kids.lookup(0) : undefined;
    fd = kid instanceof PDFDict ? kid.lookup(PDFName.of("FontDescriptor")) : undefined;
  }
  if (!(fd instanceof PDFDict)) return false;
  return ["FontFile", "FontFile2", "FontFile3"].some((k) => fd.has(PDFName.of(k)));
}

/* ---------- Walking the file ---------- */

/** Every resource dictionary drawn: of the pages, of their forms and patterns, of annotation appearances. */
function resourceDicts(doc: PDFDocument): PDFDict[] {
  const out: PDFDict[] = [];
  const seen = new Set<PDFDict>();
  const visit = (res: unknown, depth = 0) => {
    if (!(res instanceof PDFDict) || seen.has(res) || depth > 12) return;
    seen.add(res);
    out.push(res);
    for (const key of ["XObject", "Pattern"]) {
      const d = res.lookup(PDFName.of(key));
      if (!(d instanceof PDFDict)) continue;
      for (const [, v] of d.entries()) {
        const x = doc.context.lookup(v);
        if (x instanceof PDFStream) visit(x.dict.lookup(PDFName.of("Resources")), depth + 1);
        else if (x instanceof PDFDict) visit(x.lookup(PDFName.of("Resources")), depth + 1);
      }
    }
    const fonts = res.lookup(PDFName.of("Font"));
    if (fonts instanceof PDFDict) {
      for (const [, v] of fonts.entries()) {
        const f = doc.context.lookup(v);
        if (f instanceof PDFDict && f.lookup(PDFName.of("Subtype")) === PDFName.of("Type3")) visit(f.lookup(PDFName.of("Resources")), depth + 1);
      }
    }
  };
  for (const page of doc.getPages()) {
    visit(page.node.Resources());
    const annots = page.node.lookup(PDFName.of("Annots"));
    if (!(annots instanceof PDFArray)) continue;
    for (let i = 0; i < annots.size(); i++) {
      const a = annots.lookup(i);
      const ap = a instanceof PDFDict ? a.lookup(PDFName.of("AP")) : undefined;
      if (!(ap instanceof PDFDict)) continue;
      for (const [, v] of ap.entries()) {
        const x = doc.context.lookup(v);
        const streams = x instanceof PDFStream ? [x] : x instanceof PDFDict ? x.values().map((y) => doc.context.lookup(y)) : [];
        for (const s of streams) if (s instanceof PDFStream) visit(s.dict.lookup(PDFName.of("Resources")));
      }
    }
  }
  return out;
}

function streamBytes(s: PDFStream): Uint8Array | null {
  try {
    return s instanceof PDFRawStream ? decodePDFRawStream(s).decode() : s.getContents();
  } catch {
    return null;
  }
}

/** Whether content uses device CMYK colours: the k and K operators, or the colour space named. */
function usesCmyk(bytes: Uint8Array): boolean {
  const lx = new Lexer(bytes);
  let last: string | null = null;
  for (let t = lx.next(); t; t = lx.next()) {
    if (t.t === "op") {
      if (t.v === "k" || t.v === "K") return true;
      if ((t.v === "cs" || t.v === "CS") && last === "DeviceCMYK") return true;
      if (t.v === "BI") lx.skipInlineImage();
      last = null;
    } else last = t.t === "name" ? t.v : null;
  }
  return false;
}

const isCmykSpace = (cs: unknown) => cs === PDFName.of("DeviceCMYK") || (cs instanceof PDFArray && cs.lookup(0) === PDFName.of("DeviceCMYK"));

function contentStreams(doc: PDFDocument): PDFStream[] {
  const out: PDFStream[] = [];
  for (const page of doc.getPages()) {
    const c = page.node.lookup(PDFName.of("Contents"));
    if (c instanceof PDFStream) out.push(c);
    else if (c instanceof PDFArray) for (let i = 0; i < c.size(); i++) {
      const s = c.lookup(i);
      if (s instanceof PDFStream) out.push(s);
    }
  }
  return out;
}

/* ---------- Scripts and annotations ---------- */

const RISKY_ACTIONS = new Set(["JavaScript", "Launch", "ImportData", "ResetForm", "SetOCGState", "Rendition", "Trans", "GoTo3DView", "Sound", "Movie", "Hide"]);

function riskyAction(a: unknown) {
  if (!(a instanceof PDFDict)) return false;
  const s = a.lookup(PDFName.of("S"));
  return s instanceof PDFName && RISKY_ACTIONS.has(s.decodeText());
}

function stripScripts(doc: PDFDocument): number {
  let n = 0;
  const cat = doc.catalog;
  if (cat.has(PDFName.of("AA"))) {
    cat.delete(PDFName.of("AA"));
    n++;
  }
  if (riskyAction(cat.lookup(PDFName.of("OpenAction")))) {
    cat.delete(PDFName.of("OpenAction"));
    n++;
  }
  const names = cat.lookup(PDFName.of("Names"));
  if (names instanceof PDFDict && names.has(PDFName.of("JavaScript"))) {
    names.delete(PDFName.of("JavaScript"));
    n++;
  }
  for (const page of doc.getPages()) {
    if (page.node.has(PDFName.of("AA"))) {
      page.node.delete(PDFName.of("AA"));
      n++;
    }
    const annots = page.node.lookup(PDFName.of("Annots"));
    if (!(annots instanceof PDFArray)) continue;
    for (let i = 0; i < annots.size(); i++) {
      const a = annots.lookup(i);
      if (!(a instanceof PDFDict)) continue;
      if (a.has(PDFName.of("AA"))) {
        a.delete(PDFName.of("AA"));
        n++;
      }
      if (riskyAction(a.lookup(PDFName.of("A")))) {
        a.delete(PDFName.of("A"));
        n++;
      }
    }
  }
  // Fields keep their scripts (formats, calculations) in AA as well, and on the field above the widget.
  const form = cat.lookup(PDFName.of("AcroForm"));
  if (form instanceof PDFDict) {
    const seen = new Set<PDFDict>();
    const walk = (f: unknown) => {
      if (!(f instanceof PDFDict) || seen.has(f)) return;
      seen.add(f);
      if (f.has(PDFName.of("AA"))) {
        f.delete(PDFName.of("AA"));
        n++;
      }
      const kids = f.lookup(PDFName.of("Kids"));
      if (kids instanceof PDFArray) for (let i = 0; i < kids.size(); i++) walk(kids.lookup(i));
    };
    const fields = form.lookup(PDFName.of("Fields"));
    if (fields instanceof PDFArray) for (let i = 0; i < fields.size(); i++) walk(fields.lookup(i));
    form.delete(PDFName.of("NeedAppearances"));
    // XFA forms are not allowed: the ordinary fields stay.
    form.delete(PDFName.of("XFA"));
  }
  return n;
}

const PRINT = 1 << 2;
const NOT_SHOWN = (1 << 0) | (1 << 1) | (1 << 5) | (1 << 8);

/** Every annotation is printed and has its appearance; those with none are taken out. Paper clips' files are gathered. */
function fixAnnotations(doc: PDFDocument, clips: PDFRef[]): number {
  let removed = 0;
  for (const page of doc.getPages()) {
    const annots = page.node.lookup(PDFName.of("Annots"));
    if (!(annots instanceof PDFArray)) continue;
    for (let i = annots.size() - 1; i >= 0; i--) {
      const a = annots.lookup(i);
      if (!(a instanceof PDFDict)) continue;
      const sub = a.lookup(PDFName.of("Subtype"));
      const kind = sub instanceof PDFName ? sub.decodeText() : "";
      if (["Sound", "Movie", "Screen", "3D", "RichMedia"].includes(kind)) {
        annots.remove(i);
        removed++;
        continue;
      }
      const f = a.lookup(PDFName.of("F"));
      let flags = f instanceof PDFNumber ? f.asNumber() : 0;
      if (kind === "Popup") {
        // Pop-ups need no appearance, but must not carry the hidden flags either.
        a.set(PDFName.of("F"), PDFNumber.of((flags | PRINT) & ~NOT_SHOWN));
        continue;
      }
      const rect = a.lookup(PDFName.of("Rect"));
      const zero = rect instanceof PDFArray && rect.size() >= 4 && [0, 1, 2, 3].every((j) => (rect.lookup(j) as PDFNumber | undefined)?.asNumber?.() === 0);
      // A field with no look of its own yet (an empty signature box) gets an empty one: it stays a field.
      if (kind === "Widget" && !(a.lookup(PDFName.of("AP")) instanceof PDFDict) && rect instanceof PDFArray && rect.size() >= 4) {
        const v = [0, 1, 2, 3].map((j) => (rect.lookup(j) as PDFNumber | undefined)?.asNumber?.() ?? 0);
        const w = Math.abs(v[2] - v[0]);
        const h = Math.abs(v[3] - v[1]);
        const blank = doc.context.register(doc.context.stream("", { Type: "XObject", Subtype: "Form", BBox: [0, 0, w, h], Resources: {} }));
        a.set(PDFName.of("AP"), doc.context.obj({ N: blank }));
      }
      if (kind !== "Link" && !zero && !(a.lookup(PDFName.of("AP")) instanceof PDFDict)) {
        annots.remove(i);
        removed++;
        continue;
      }
      // An appearance holds only its normal look (rollover and pressed looks are not allowed).
      const ap = a.lookup(PDFName.of("AP"));
      if (ap instanceof PDFDict) {
        ap.delete(PDFName.of("R"));
        ap.delete(PDFName.of("D"));
      }
      // A comment's status mark is hidden in other files; here it may not be, and it draws nothing anyway.
      if (flags & NOT_SHOWN && kind === "Text" && a.has(PDFName.of("IRT")) && a.has(PDFName.of("State"))) flags &= ~NOT_SHOWN;
      if (flags & NOT_SHOWN) {
        annots.remove(i);
        removed++;
        continue;
      }
      flags |= PRINT;
      a.set(PDFName.of("F"), PDFNumber.of(flags));
      if (kind === "FileAttachment") {
        const raw = a.get(PDFName.of("FS"));
        const fs = a.lookup(PDFName.of("FS"));
        if (fs instanceof PDFDict) {
          if (!fs.has(PDFName.of("AFRelationship"))) fs.set(PDFName.of("AFRelationship"), PDFName.of("Unspecified"));
          clips.push(raw instanceof PDFRef ? raw : doc.context.register(fs));
        }
      }
    }
    if (!annots.size()) page.node.delete(PDFName.of("Annots"));
  }
  return removed;
}

/* ---------- Metadata ---------- */

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const isoDate = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");

/** The file's metadata: PDF/A when part is given, PDF/UA when meta.ua. */
export function xmpPacket(meta: PdfaMeta, part: 2 | 3 | null): string {
  const alt = (v: string) => `<rdf:Alt><rdf:li xml:lang="x-default">${esc(v)}</rdf:li></rdf:Alt>`;
  const date = isoDate(meta.date);
  return `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
${
  part
    ? `<rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/">
<pdfaid:part>${part}</pdfaid:part>
<pdfaid:conformance>B</pdfaid:conformance>
</rdf:Description>`
    : ""
}
${
  meta.ua
    ? `<rdf:Description rdf:about="" xmlns:pdfuaid="http://www.aiim.org/pdfua/ns/id/">
<pdfuaid:part>1</pdfuaid:part>
</rdf:Description>`
    : ""
}
${
  // PDF/A accepts only the properties it knows, or those the file declares: PDF/UA's is declared.
  meta.ua && part
    ? `<rdf:Description rdf:about="" xmlns:pdfaExtension="http://www.aiim.org/pdfa/ns/extension/" xmlns:pdfaSchema="http://www.aiim.org/pdfa/ns/schema#" xmlns:pdfaProperty="http://www.aiim.org/pdfa/ns/property#">
<pdfaExtension:schemas><rdf:Bag><rdf:li rdf:parseType="Resource">
<pdfaSchema:schema>PDF/UA Universal Accessibility Schema</pdfaSchema:schema>
<pdfaSchema:namespaceURI>http://www.aiim.org/pdfua/ns/id/</pdfaSchema:namespaceURI>
<pdfaSchema:prefix>pdfuaid</pdfaSchema:prefix>
<pdfaSchema:property><rdf:Seq><rdf:li rdf:parseType="Resource">
<pdfaProperty:name>part</pdfaProperty:name>
<pdfaProperty:valueType>Integer</pdfaProperty:valueType>
<pdfaProperty:category>internal</pdfaProperty:category>
<pdfaProperty:description>Part of ISO 14289 the file follows</pdfaProperty:description>
</rdf:li></rdf:Seq></pdfaSchema:property>
</rdf:li></rdf:Bag></pdfaExtension:schemas>
</rdf:Description>`
    : ""
}
<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:format>application/pdf</dc:format>
${meta.title ? `<dc:title>${alt(meta.title)}</dc:title>` : ""}
${meta.author ? `<dc:creator><rdf:Seq><rdf:li>${esc(meta.author)}</rdf:li></rdf:Seq></dc:creator>` : ""}
${meta.subject ? `<dc:description>${alt(meta.subject)}</dc:description>` : ""}
</rdf:Description>
<rdf:Description rdf:about="" xmlns:xmp="http://ns.adobe.com/xap/1.0/">
<xmp:CreatorTool>Pliego</xmp:CreatorTool>
<xmp:CreateDate>${date}</xmp:CreateDate>
<xmp:ModifyDate>${date}</xmp:ModifyDate>
<xmp:MetadataDate>${date}</xmp:MetadataDate>
</rdf:Description>
<rdf:Description rdf:about="" xmlns:pdf="http://ns.adobe.com/pdf/1.3/">
<pdf:Producer>Pliego</pdf:Producer>
${meta.keywords.length ? `<pdf:Keywords>${esc(meta.keywords.join(", "))}</pdf:Keywords>` : ""}
</rdf:Description>
</rdf:RDF>
</x:xmpmeta>
${" ".repeat(64)}
<?xpacket end="w"?>`.replace(/\n\n+/g, "\n");
}

/* ---------- All of it ---------- */

/**
 * Makes a PDF, built and flushed, PDF/A. Call it last, before saving, on a file without a password.
 */
export async function makePdfA(doc: PDFDocument, meta: PdfaMeta, loadFont: FontLoader): Promise<PdfaReport> {
  // Fonts and pictures pdf-lib still holds back are written now, so they are seen and fixed too.
  await doc.flush();
  const ctx = doc.context;
  const problems: PdfaProblem[] = [];
  const fontsEmbedded: string[] = [];
  if (ctx.trailerInfo.Encrypt) problems.push({ kind: "encrypted" });

  // Fonts: the standard ones go inside, measured the same; any other missing one is a problem.
  const { embedded: done, missing } = await embedStandardFonts(doc, loadFont);
  fontsEmbedded.push(...done);
  for (const name of missing) problems.push({ kind: "font", name });


  // Colours for printing presses cannot be read without a profile of their own.
  let cmyk = false;
  for (const s of contentStreams(doc)) {
    const b = streamBytes(s);
    if (b && usesCmyk(b)) cmyk = true;
  }
  if (!cmyk) {
    for (const res of resourceDicts(doc)) {
      const xo = res.lookup(PDFName.of("XObject"));
      if (xo instanceof PDFDict) {
        for (const [, v] of xo.entries()) {
          const x = ctx.lookup(v);
          if (!(x instanceof PDFStream)) continue;
          if (x.dict.lookup(PDFName.of("Subtype")) === PDFName.of("Image") && isCmykSpace(x.dict.lookup(PDFName.of("ColorSpace")))) cmyk = true;
          if (x.dict.lookup(PDFName.of("Subtype")) === PDFName.of("Form")) {
            const b = streamBytes(x);
            if (b && usesCmyk(b)) cmyk = true;
          }
        }
      }
      const cs = res.lookup(PDFName.of("ColorSpace"));
      if (cs instanceof PDFDict) for (const [, v] of cs.entries()) if (isCmykSpace(ctx.lookup(v))) cmyk = true;
    }
  }
  if (cmyk) problems.push({ kind: "cmyk" });

  const scriptsRemoved = stripScripts(doc);
  const clips: PDFRef[] = [];
  const annotsRemoved = fixAnnotations(doc, clips);

  // Attached files: allowed in part 3, each saying how it relates to the document.
  const names = doc.catalog.lookup(PDFName.of("Names"));
  const tree = names instanceof PDFDict ? names.lookup(PDFName.of("EmbeddedFiles")) : undefined;
  const specs: PDFRef[] = [];
  const collect = (node: unknown, depth = 0) => {
    if (!(node instanceof PDFDict) || depth > 32) return;
    const list = node.lookup(PDFName.of("Names"));
    if (list instanceof PDFArray) {
      for (let i = 1; i < list.size(); i += 2) {
        const raw = list.get(i);
        const spec = list.lookup(i);
        if (!(spec instanceof PDFDict)) continue;
        if (!spec.has(PDFName.of("AFRelationship"))) spec.set(PDFName.of("AFRelationship"), PDFName.of("Unspecified"));
        if (!spec.has(PDFName.of("UF"))) {
          const f = spec.lookup(PDFName.of("F"));
          if (f instanceof PDFString || f instanceof PDFHexString) spec.set(PDFName.of("UF"), PDFHexString.fromText(f.decodeText()));
        }
        const ef = spec.lookup(PDFName.of("EF"));
        const file = ef instanceof PDFDict ? ef.lookup(PDFName.of("F")) : undefined;
        if (file instanceof PDFStream) {
          if (!file.dict.has(PDFName.of("Subtype"))) file.dict.set(PDFName.of("Subtype"), PDFName.of("application/octet-stream"));
          const params = file.dict.lookup(PDFName.of("Params"));
          if (!(params instanceof PDFDict)) file.dict.set(PDFName.of("Params"), ctx.obj({ ModDate: PDFString.fromDate(meta.date) }));
          else if (!params.has(PDFName.of("ModDate"))) params.set(PDFName.of("ModDate"), PDFString.fromDate(meta.date));
        }
        if (raw instanceof PDFRef) specs.push(raw);
        else specs.push(ctx.register(spec));
      }
    }
    const kids = node.lookup(PDFName.of("Kids"));
    if (kids instanceof PDFArray) for (let i = 0; i < kids.size(); i++) collect(kids.lookup(i), depth + 1);
  };
  collect(tree);
  specs.push(...clips);
  const part: 2 | 3 = specs.length ? 3 : 2;
  if (specs.length) doc.catalog.set(PDFName.of("AF"), ctx.obj(specs));

  // The colour profile that says what the file's RGB means.
  const icc = srgbProfile();
  const profile = ctx.register(ctx.flateStream(icc, { N: 3 }));
  doc.catalog.set(
    PDFName.of("OutputIntents"),
    ctx.obj([
      ctx.obj({
        Type: "OutputIntent",
        S: "GTS_PDFA1",
        OutputConditionIdentifier: PDFString.of("sRGB IEC61966-2.1"),
        Info: PDFString.of("sRGB IEC61966-2.1"),
        DestOutputProfile: profile,
      }),
    ]),
  );

  // The same facts in the file's properties and in its metadata, with the same dates.
  doc.setProducer("Pliego");
  doc.setCreator("Pliego");
  doc.setCreationDate(meta.date);
  doc.setModificationDate(meta.date);
  if (meta.title) doc.setTitle(meta.title, { showInWindowTitleBar: true });
  if (meta.author) doc.setAuthor(meta.author);
  if (meta.subject) doc.setSubject(meta.subject);
  if (meta.keywords.length) doc.setKeywords(meta.keywords);
  const conforms = !problems.length;
  if (conforms) {
    const xml = new TextEncoder().encode(xmpPacket(meta, part));
    doc.catalog.set(PDFName.of("Metadata"), ctx.register(ctx.stream(xml, { Type: "Metadata", Subtype: "XML", Length: xml.length })));
  }
  // A file's identity, written in its trailer.
  const id = PDFHexString.of([...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join(""));
  ctx.trailerInfo.ID = ctx.obj([id, id]);
  // Optional content must name its configuration.
  const oc = doc.catalog.lookup(PDFName.of("OCProperties"));
  const config = oc instanceof PDFDict ? oc.lookup(PDFName.of("D")) : undefined;
  if (config instanceof PDFDict && !config.has(PDFName.of("Name"))) config.set(PDFName.of("Name"), PDFString.of("Predeterminado"));

  return { part: conforms ? part : null, problems, fontsEmbedded, scriptsRemoved, annotsRemoved };
}

/** What kept a file from being PDF/A, in a sentence. */
export function pdfaProblems(problems: PdfaProblem[]): string {
  const fonts = problems.flatMap((p) => (p.kind === "font" ? [p.name] : []));
  const parts: string[] = [];
  if (problems.some((p) => p.kind === "encrypted")) parts.push("tiene contraseña, y PDF/A no la permite");
  if (fonts.length) {
    const list = fonts.slice(0, 3).map((f) => `«${f}»`).join(", ") + (fonts.length > 3 ? ` y ${fonts.length - 3} más` : "");
    parts.push(`${fonts.length === 1 ? "la fuente" : "las fuentes"} ${list} no ${fonts.length === 1 ? "está" : "están"} dentro del archivo, y Pliego no tiene una igual`);
  }
  if (problems.some((p) => p.kind === "cmyk")) parts.push("usa colores de imprenta (CMYK) sin un perfil que diga cómo verlos");
  return parts.join("; ");
}

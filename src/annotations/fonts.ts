import fontkit from "@pdf-lib/fontkit";
import { FONTS, type BuiltinFont, type FontFamily } from "./types";

/**
 * Two sources of fonts:
 * - the Liberation families bundled with Pliego (same widths as Arial, Times and Courier);
 * - fonts installed on this computer, through the Local Font Access API (Chrome and Edge),
 *   which the user grants once. Those files never leave the computer.
 */

type LocalFace = { data: FontDataLike; style: string };
type FontDataLike = { family: string; fullName: string; postscriptName: string; style: string; blob(): Promise<Blob> };
type LocalFamily = { family: string; faces: LocalFace[]; ascent: number; descent: number };

const local = new Map<string, LocalFamily>();
const LOCAL = "local:";

export const isLocal = (f: FontFamily) => f.startsWith(LOCAL);
export const localId = (family: string) => LOCAL + family;
export const canUseLocalFonts = () => typeof window !== "undefined" && "queryLocalFonts" in window;

export function fontLabel(f: FontFamily) {
  if (isLocal(f)) return f.slice(LOCAL.length);
  return FONTS[f as BuiltinFont]?.name ?? "Sans";
}

/** CSS family name and the vertical metrics shared by screen and PDF. */
export function fontMeta(f: FontFamily) {
  if (isLocal(f)) {
    const fam = local.get(f.slice(LOCAL.length));
    return { css: f.slice(LOCAL.length), ascent: fam?.ascent ?? 0.9, descent: fam?.descent ?? 0.22 };
  }
  const b = FONTS[(f as BuiltinFont) in FONTS ? (f as BuiltinFont) : "sans"];
  return { css: b.css, ascent: b.ascent, descent: b.descent };
}

export function builtinFile(font: BuiltinFont, bold: boolean, italic: boolean) {
  const style = bold && italic ? "BoldItalic" : bold ? "Bold" : italic ? "Italic" : "Regular";
  return `${FONTS[font].file}-${style}.ttf`;
}

export function fontUrl(file: string) {
  return `${import.meta.env.BASE_URL}fonts/${file}`;
}

let bundled: Promise<void> | null = null;

/** Registers the bundled families with the browser; resolves once they can be measured. */
export function loadBundledFonts() {
  if (bundled) return bundled;
  const faces: FontFace[] = [];
  for (const key of Object.keys(FONTS) as BuiltinFont[]) {
    for (const bold of [false, true])
      for (const italic of [false, true]) {
        const face = new FontFace(FONTS[key].css, `url(${fontUrl(builtinFile(key, bold, italic))})`, {
          weight: bold ? "700" : "400",
          style: italic ? "italic" : "normal",
        });
        faces.push(face);
        document.fonts.add(face);
      }
  }
  bundled = Promise.all(faces.map((f) => f.load().catch(() => null))).then(() => undefined);
  return bundled;
}

function faceKind(style: string) {
  const s = style.toLowerCase();
  const bold = /bold|black|heavy|semibold|demibold/.test(s);
  const italic = /italic|oblique/.test(s);
  return { bold, italic, plain: !bold && !italic && /^(regular|normal|book|roman|medium)?$/.test(s.trim()) };
}

/**
 * Asks for the fonts installed on this computer (the browser shows a permission prompt once)
 * and returns the family names, sorted.
 */
export async function requestLocalFonts(): Promise<string[]> {
  const q = (window as unknown as { queryLocalFonts?: () => Promise<FontDataLike[]> }).queryLocalFonts;
  if (!q) throw new Error("unsupported");
  const all = await q.call(window);
  local.clear();
  for (const data of all) {
    const fam = local.get(data.family) ?? { family: data.family, faces: [], ascent: 0.9, descent: 0.22 };
    fam.faces.push({ data, style: data.style });
    local.set(data.family, fam);
  }
  return [...local.keys()].sort((a, b) => a.localeCompare(b, "es"));
}

export const localFamilies = () => [...local.keys()].sort((a, b) => a.localeCompare(b, "es"));

function pickFace(fam: LocalFamily, bold: boolean, italic: boolean) {
  const scored = fam.faces.map((f) => {
    const k = faceKind(f.style);
    let score = 0;
    if (k.bold === bold) score += 2;
    if (k.italic === italic) score += 2;
    if (k.plain && !bold && !italic) score += 1;
    return { f, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.f;
}

/** Reads a local family's metrics, so lines sit at the same height on screen and in the PDF. */
export async function prepareLocalFont(f: FontFamily) {
  if (!isLocal(f)) return;
  const fam = local.get(f.slice(LOCAL.length));
  if (!fam) return;
  const face = pickFace(fam, false, false);
  if (!face) return;
  try {
    const bytes = new Uint8Array(await (await face.data.blob()).arrayBuffer());
    const font = openFont(bytes, face.data.postscriptName);
    const hhea = font as unknown as { ascent: number; descent: number; unitsPerEm: number };
    fam.ascent = hhea.ascent / hhea.unitsPerEm;
    fam.descent = Math.abs(hhea.descent) / hhea.unitsPerEm;
  } catch {
    /* keep the defaults */
  }
}

function openFont(bytes: Uint8Array, postscriptName?: string) {
  const f = (fontkit as unknown as { create: (b: Uint8Array, n?: string) => unknown }).create(bytes, postscriptName) as unknown as { fonts?: unknown[] };
  return (f.fonts ? (f.fonts[0] as object) : f) as object;
}

export type FontBytes = { bytes: Uint8Array; missing: boolean };

/** The font file for a face, for embedding into the PDF. */
export async function fontBytes(f: FontFamily, bold: boolean, italic: boolean): Promise<FontBytes> {
  if (isLocal(f)) {
    const fam = local.get(f.slice(LOCAL.length));
    const face = fam && pickFace(fam, bold, italic);
    if (face) {
      const bytes = new Uint8Array(await (await face.data.blob()).arrayBuffer());
      // Font collections (.ttc) are not embeddable as is; fall back to the bundled sans.
      const tag = String.fromCharCode(...bytes.slice(0, 4));
      if (tag !== "ttcf") return { bytes, missing: false };
    }
    const res = await fetch(fontUrl(builtinFile("sans", bold, italic)));
    return { bytes: new Uint8Array(await res.arrayBuffer()), missing: true };
  }
  const key = (f in FONTS ? f : "sans") as BuiltinFont;
  const res = await fetch(fontUrl(builtinFile(key, bold, italic)));
  return { bytes: new Uint8Array(await res.arrayBuffer()), missing: false };
}

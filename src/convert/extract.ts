import { OPS, Util, type PDFDocumentProxy, type PDFPageProxy } from "pdfjs-dist";
import type { Family, PageContent, Piece, Picture } from "./layout";

/** A picture as pdf.js hands it over: a bitmap (browser) or raw samples. */
export type ImageData8 = { width: number; height: number; bitmap?: ImageBitmap; data?: Uint8ClampedArray | Uint8Array; kind?: number };

/** Saves a picture as PNG or JPEG, at most `maxW` × `maxH` pixels (browser: canvas). */
export type Encode = (img: ImageData8, maxW: number, maxH: number) => Promise<{ bytes: Uint8Array; mime: Picture["mime"] } | null>;

type FontLike = { name?: string; bold?: boolean; italic?: boolean; black?: boolean; isSerifFont?: boolean; isMonospace?: boolean; loadedName?: string };
type Item = { str: string; transform: number[]; width: number; fontName: string; hasEOL?: boolean };

/** Pictures are kept at up to this resolution in the document they go into. */
const PICTURE_PPI = 200;

function fontOf(page: PDFPageProxy, id: string): FontLike {
  try {
    return page.commonObjs.has(id) ? (page.commonObjs.get(id) as FontLike) : {};
  } catch {
    return {};
  }
}

function familyOf(f: FontLike, css: string | undefined): Family {
  const name = f.name ?? "";
  if (f.isMonospace || /courier|mono|consol/i.test(name) || css === "monospace") return "mono";
  if (f.isSerifFont || /times|serif(?!.*sans)|georgia|garamond|cambria|book|roman/i.test(name.replace(/sans/i, "")) || css === "serif") return "serif";
  return "sans";
}

function objectOf(page: PDFPageProxy, id: string): Promise<ImageData8 | null> {
  const store = id.startsWith("g_") ? page.commonObjs : page.objs;
  return new Promise((resolve) => {
    try {
      store.get(id, (v: unknown) => resolve((v as ImageData8) ?? null));
    } catch {
      resolve(null);
    }
  });
}

/** What a page says and shows: its pieces of text with their type, and its pictures with their places. */
export async function pageContent(pdf: PDFDocumentProxy, n: number, encode?: Encode): Promise<PageContent> {
  const page = await pdf.getPage(n);
  const vp = page.getViewport({ scale: 1 });
  // The operator list loads the page's fonts (their names and styles) and pictures.
  const ops = await page.getOperatorList();
  const tc = await page.getTextContent();
  const styles = tc.styles as Record<string, { fontFamily?: string }>;
  // The colour each character is painted in, in the order the page paints them: the text content
  // lists the same characters in the same order, so each piece takes the colour of its first one.
  const painted: Array<{ ch: string; color: string }> = [];
  {
    const colors: string[] = [];
    let color = "#000000";
    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i];
      const args = ops.argsArray[i] as unknown[];
      if (fn === OPS.save) colors.push(color);
      else if (fn === OPS.restore) color = colors.pop() ?? color;
      else if (fn === OPS.setFillRGBColor && typeof args[0] === "string") color = args[0];
      else if (fn === OPS.showText && Array.isArray(args[0]))
        for (const g of args[0] as Array<{ unicode?: string } | number | null>)
          if (g && typeof g === "object" && g.unicode) for (const ch of g.unicode.replace(/\s/g, "")) painted.push({ ch, color });
    }
  }
  let at = 0;
  const colorOf = (str: string) => {
    const ch = str.replace(/\s/g, "")[0];
    if (!ch) return undefined;
    // The two lists can differ a little (ligatures, characters without a code): look a few ahead.
    for (let k = at; k < Math.min(painted.length, at + 12); k++)
      if (painted[k].ch === ch) {
        at = k + str.replace(/\s/g, "").length;
        return painted[k].color;
      }
    return undefined;
  };
  const pieces: Piece[] = [];
  for (const raw of tc.items) {
    if (!("str" in raw)) continue;
    const it = raw as Item;
    if (!it.str) continue;
    const t = Util.transform(vp.transform, it.transform);
    const size = Math.hypot(t[2], t[3]);
    // Text running up, down or slanted is left out of the flow of lines.
    if (size < 1 || Math.abs(t[1]) > size * 0.1 || Math.abs(t[2]) > size * 0.1) continue;
    const color = colorOf(it.str);
    const f = fontOf(page, it.fontName);
    const name = f.name ?? "";
    pieces.push({
      str: it.str,
      x: t[4],
      y: t[5],
      w: it.width,
      size,
      font: name || styles[it.fontName]?.fontFamily || "",
      family: familyOf(f, styles[it.fontName]?.fontFamily),
      bold: !!(f.bold || f.black) || /bold|black|heavy|semibold|demi/i.test(name),
      italic: !!f.italic || /italic|oblique/i.test(name),
      ...(color && color !== "#000000" ? { color } : {}),
    });
  }

  const pictures: Picture[] = [];
  if (encode) {
    const stack: number[][] = [];
    let ctm = vp.transform;
    const found: Array<{ img: Promise<ImageData8 | null>; x: number; y: number; w: number; h: number }> = [];
    const place = (img: Promise<ImageData8 | null>) => {
      const pts = [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ].map(([x, y]) => [ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]]);
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      const x = Math.min(...xs);
      const y = Math.min(...ys);
      const w = Math.max(...xs) - x;
      const h = Math.max(...ys) - y;
      if (w >= 8 && h >= 8) found.push({ img, x, y, w, h });
    };
    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i];
      const args = ops.argsArray[i] as unknown[];
      if (fn === OPS.save) stack.push(ctm);
      else if (fn === OPS.restore) ctm = stack.pop() ?? ctm;
      else if (fn === OPS.transform) ctm = Util.transform(ctm, args as number[]);
      else if (fn === OPS.paintFormXObjectBegin) {
        stack.push(ctm);
        const m = args[0] as number[] | null;
        if (m && m.length === 6) ctm = Util.transform(ctm, m);
      } else if (fn === OPS.paintFormXObjectEnd) ctm = stack.pop() ?? ctm;
      else if (fn === OPS.paintImageXObject) place(objectOf(page, args[0] as string));
      else if (fn === OPS.paintInlineImageXObject) place(Promise.resolve(args[0] as ImageData8));
    }
    const area = vp.width * vp.height;
    for (const f of found) {
      // A picture over the whole page with text on it is a scan (its words are the text) or a background.
      if (f.w * f.h > area * 0.8 && pieces.length) continue;
      const img = await f.img;
      if (!img?.width || !img.height) continue;
      const maxW = Math.min(img.width, Math.ceil((f.w / 72) * PICTURE_PPI));
      const maxH = Math.min(img.height, Math.ceil((f.h / 72) * PICTURE_PPI));
      const saved = await encode(img, maxW, maxH).catch(() => null);
      if (saved) pictures.push({ x: f.x, y: f.y, w: f.w, h: f.h, ...saved });
    }
  }
  page.cleanup();
  return { width: vp.width, height: vp.height, pieces, pictures };
}

/**
 * A summary of the comments as a PDF of its own: each page of the document with its comments numbered
 * on it and listed beside it, or only the list, page by page. What a reviewer prints or sends around.
 */
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, concatTransformationMatrix, popGraphicsState, pushGraphicsState, drawObject, PDFName, type PDFFont, type PDFPage } from "pdf-lib";
import type { Thread } from "../annotations/types";
import { fontBytes } from "../annotations/fonts";
import { invert, pageMatrix } from "../imageedit/content";
import { apply, type Matrix } from "../textedit/contentStream";
import { REVIEW_LABEL } from "./threads";

export type SummaryEntry = {
  /** What it is: "Nota", "Resaltado"… */
  kind: string;
  author: string;
  /** ISO 8601, or empty. */
  date: string;
  /** What it says. */
  text: string;
  /** The words it marks, for marked text. */
  quote?: string;
  thread: Thread;
  color: string;
  /** Where it is, in the page's space as Pliego keeps it (its own rotation, before cropping or turning it here). */
  at: { x: number; y: number };
};

export type SummaryPage = {
  /** Its number in the document, from 1. */
  number: number;
  entries: SummaryEntry[];
  /** The page of the file it comes from and that page's own rotation, to place the comments on the page as built. */
  source: { doc: PDFDocument; index: number; rotate: number };
};

export type SummaryMode = "pages" | "list";

const INK = rgb(0.11, 0.13, 0.2);
const GREY = rgb(0.38, 0.4, 0.45);
const RULE = rgb(0.82, 0.83, 0.86);
const when = new Intl.DateTimeFormat("es", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
const whenText = (iso: string) => (iso && !isNaN(new Date(iso).getTime()) ? when.format(new Date(iso)) : "");

const hex = (h: string) => {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
};
const mul = ([a, b, c, d, e, f]: Matrix, [A, B, C, D, E, F]: Matrix): Matrix => [a * A + b * C, a * B + b * D, c * A + d * C, c * B + d * D, e * A + f * C + E, e * B + f * D + F];

type Fonts = { regular: PDFFont; bold: PDFFont; italic: PDFFont };

/** Keeps only what the font can draw; the rest shows as "?" rather than breaking the file. */
function drawable(font: PDFFont, s: string) {
  const set = new Set(font.getCharacterSet());
  return [...s.replace(/\t/g, "  ")]
    .filter((c) => c === "\n" || (c >= " " && c !== "\u007f"))
    .map((c) => (c === "\n" || set.has(c.codePointAt(0)!) ? c : "?"))
    .join("");
}

/** Lines of at most `width` points, broken between words, or inside a word too long for a line. */
function wrap(font: PDFFont, size: number, text: string, width: number): string[] {
  const out: string[] = [];
  for (const para of drawable(font, text).split("\n")) {
    let line = "";
    for (const word of para.split(/(\s+)/)) {
      if (!word) continue;
      const next = line + word;
      if (font.widthOfTextAtSize(next, size) <= width) {
        line = next;
        continue;
      }
      if (line.trim()) out.push(line.trimEnd());
      line = /^\s+$/.test(word) ? "" : word;
      // A word wider than the line is cut where it must be.
      while (font.widthOfTextAtSize(line, size) > width) {
        let n = line.length - 1;
        while (n > 1 && font.widthOfTextAtSize(line.slice(0, n), size) > width) n--;
        out.push(line.slice(0, n));
        line = line.slice(n);
      }
    }
    out.push(line.trimEnd());
  }
  return out;
}

/** One block of the list, measured: drawn at a given top. */
type Block = { height: number; draw: (page: PDFPage, x: number, top: number) => void };

function entryBlock(n: number, e: SummaryEntry, fonts: Fonts, width: number): Block {
  const S = { kind: 9.5, meta: 8, text: 9, reply: 8.5 };
  const indent = 22;
  const w = width - indent;
  type Line = { text: string; font: PDFFont; size: number; color: ReturnType<typeof rgb>; gap?: number; dx?: number };
  const lines: Line[] = [];
  lines.push({ text: drawable(fonts.bold, e.kind), font: fonts.bold, size: S.kind, color: INK });
  const meta = [e.author || "Sin nombre", whenText(e.date)].filter(Boolean).join(", ");
  lines.push({ text: drawable(fonts.regular, meta), font: fonts.regular, size: S.meta, color: GREY });
  if (e.quote) for (const l of wrap(fonts.italic, S.text, `“${e.quote}”`, w)) lines.push({ text: l, font: fonts.italic, size: S.text, color: GREY, gap: 1 });
  if (e.text) for (const l of wrap(fonts.regular, S.text, e.text, w)) lines.push({ text: l, font: fonts.regular, size: S.text, color: INK, gap: 1 });
  const status = [e.thread.review && e.thread.review.state !== "none" ? `${REVIEW_LABEL[e.thread.review.state]}${e.thread.review.author ? ` por ${e.thread.review.author}` : ""}` : "", e.thread.checked ? "Marcado" : ""]
    .filter(Boolean)
    .join(". ");
  if (status) lines.push({ text: drawable(fonts.bold, status), font: fonts.bold, size: S.meta, color: GREY, gap: 2 });
  for (const r of e.thread.replies ?? []) {
    const head = `Respuesta de ${r.author || "Sin nombre"}${whenText(r.date) ? `, ${whenText(r.date)}` : ""}`;
    lines.push({ text: drawable(fonts.bold, head), font: fonts.bold, size: S.meta, color: GREY, gap: 4, dx: 10 });
    for (const l of wrap(fonts.regular, S.reply, r.text, w - 10)) lines.push({ text: l, font: fonts.regular, size: S.reply, color: INK, gap: 1, dx: 10 });
  }
  const lead = (l: Line) => l.size * 1.3 + (l.gap ?? 0);
  const height = lines.reduce((h, l) => h + lead(l), 0) + 2;
  return {
    height,
    draw(page, x, top) {
      marker(page, x + 8, top - 7, n, e.color, fonts.bold, 7.5);
      let y = top;
      for (const l of lines) {
        y -= lead(l);
        if (l.text) page.drawText(l.text, { x: x + indent + (l.dx ?? 0), y: y + l.size * 0.28, size: l.size, font: l.font, color: l.color });
        if (l.dx && l.font === fonts.bold) page.drawRectangle({ x: x + indent + 2, y: y + 0.5, width: 1.2, height: l.size * 1.05, color: RULE });
      }
    },
  };
}

/** The number of a comment in a circle of its colour, readable on it. */
function marker(page: PDFPage, cx: number, cy: number, n: number, color: string, font: PDFFont, size: number) {
  const [r, g, b] = hex(/^#[0-9a-f]{6}$/i.test(color) ? color : "#5b6170");
  const light = 0.299 * r + 0.587 * g + 0.114 * b > 0.6;
  const radius = size * 0.95 + (n > 9 ? 2 : 0) + (n > 99 ? 2 : 0);
  page.drawEllipse({ x: cx, y: cy, xScale: radius, yScale: radius, color: rgb(r, g, b), borderColor: rgb(1, 1, 1), borderWidth: 1.2 });
  const label = String(n);
  page.drawText(label, { x: cx - font.widthOfTextAtSize(label, size) / 2, y: cy - size * 0.36, size, font, color: light ? INK : rgb(1, 1, 1) });
}

export async function buildSummary(opts: {
  title: string;
  /** The document as it is downloaded, its comments made part of the pages, one page for each in `pages`. */
  built: Uint8Array;
  pages: SummaryPage[];
  mode: SummaryMode;
  /** Pages with no comment are left out. */
  onlyCommented: boolean;
}): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  out.registerFontkit(fontkit);
  const embed = async (bold: boolean, italic: boolean) => out.embedFont((await fontBytes("sans", bold, italic)).bytes, { subset: true });
  const fonts: Fonts = { regular: await embed(false, false), bold: await embed(true, false), italic: await embed(false, true) };
  const built = await PDFDocument.load(opts.built, { updateMetadata: false });
  const title = opts.title || "Documento";
  out.setTitle(`Comentarios de ${title}`, { showInWindowTitleBar: true });
  out.setLanguage("es");
  out.setCreator("Pliego");
  out.setProducer("Pliego");

  let n = 0;
  const numbered = opts.pages.map((p) => ({ ...p, numbers: p.entries.map(() => ++n) }));
  const shown = numbered.filter((p) => !opts.onlyCommented || p.entries.length);
  const sheets: PDFPage[] = [];
  const M = 36;
  const head = (page: PDFPage, right: string) => {
    const { width, height } = page.getSize();
    const t = drawable(fonts.bold, `Comentarios de ${title}`);
    const size = 10;
    let shownTitle = t;
    while (shownTitle.length > 4 && fonts.bold.widthOfTextAtSize(shownTitle, size) > width - 2 * M - 140) shownTitle = `${shownTitle.slice(0, -2)}…`;
    page.drawText(shownTitle, { x: M, y: height - M + 4, size, font: fonts.bold, color: INK });
    const r = drawable(fonts.regular, right);
    page.drawText(r, { x: width - M - fonts.regular.widthOfTextAtSize(r, 9), y: height - M + 4, size: 9, font: fonts.regular, color: GREY });
    page.drawLine({ start: { x: M, y: height - M - 4 }, end: { x: width - M, y: height - M - 4 }, thickness: 0.6, color: RULE });
  };

  if (!shown.length) {
    const page = out.addPage([595.28, 841.89]);
    sheets.push(page);
    head(page, "");
    page.drawText("Este documento no tiene comentarios.", { x: M, y: 841.89 - M - 40, size: 11, font: fonts.regular, color: INK });
  } else if (opts.mode === "list") {
    const W = 595.28;
    const H = 841.89;
    let page: PDFPage | null = null;
    let y = 0;
    const room = (h: number, label: string) => {
      if (page && y - h >= M + 20) return;
      page = out.addPage([W, H]);
      sheets.push(page);
      head(page, label);
      y = H - M - 22;
    };
    for (const p of shown) {
      const label = `Página ${p.number}`;
      const blocks = p.entries.map((e, i) => entryBlock(p.numbers[i], e, fonts, W - 2 * M));
      room(24 + (blocks[0]?.height ?? 14), label);
      page!.drawText(label, { x: M, y: y - 13, size: 12, font: fonts.bold, color: INK });
      y -= 24;
      if (!blocks.length) {
        page!.drawText("Sin comentarios.", { x: M, y: y - 10, size: 9, font: fonts.regular, color: GREY });
        y -= 22;
      }
      for (const b of blocks) {
        room(b.height + 8, `${label} (continuación)`);
        b.draw(page!, M, y);
        y -= b.height + 8;
      }
      y -= 10;
    }
  } else {
    // A wide sheet: the page on the left, its comments on the right, continued on more sheets when long.
    const W = 841.89;
    const H = 595.28;
    const colW = 280;
    const colX = W - M - colW;
    const area = { x: M, y: M, w: colX - 20 - M, h: H - 2 * M - 20 };
    // Each page as a picture in its own PDF space, cut to what shows of it.
    const bps = shown.map((p) => built.getPage(p.number - 1));
    const embedded = await out.embedPages(
      bps,
      bps.map((bp) => {
        const c = bp.getCropBox();
        return { left: c.x, bottom: c.y, right: c.x + c.width, top: c.y + c.height };
      }),
      bps.map(() => [1, 0, 0, 1, 0, 0] as [number, number, number, number, number, number]),
    );
    for (const [k, p] of shown.entries()) {
      const bp = built.getPage(p.number - 1);
      const rot = bp.getRotation().angle;
      const crop = bp.getCropBox();
      // Seen: the page as it shows, points from its top left. Source: where Pliego keeps the comments.
      const seen = pageMatrix(bp, rot);
      const toSeen = mul(invert(pageMatrix(p.source.doc.getPage(p.source.index), p.source.rotate)), seen);
      const turned = ((rot % 180) + 180) % 180 === 90;
      const sw = turned ? crop.height : crop.width;
      const sh = turned ? crop.width : crop.height;
      const k2 = Math.min(area.w / sw, area.h / sh);
      const ox = area.x + (area.w - sw * k2) / 2;
      const top = area.y + area.h;
      // Seen space to the sheet: scaled, y up.
      const toSheet: Matrix = [k2, 0, 0, -k2, ox, top];
      const blocks = p.entries.map((e, i) => entryBlock(p.numbers[i], e, fonts, colW));
      let at = 0;
      let part = 0;
      do {
        const page = out.addPage([W, H]);
        sheets.push(page);
        head(page, `Página ${p.number}${part ? " (continuación)" : ""}`);
        // The page itself, as built.
        const name = page.node.newXObject("Pg", embedded[k].ref);
        const place = mul(seen, toSheet);
        page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...place), drawObject(name), popGraphicsState());
        page.drawRectangle({ x: ox, y: top - sh * k2, width: sw * k2, height: sh * k2, borderColor: RULE, borderWidth: 0.6 });
        p.entries.forEach((e, i) => {
          const [sx, sy] = apply(toSeen, e.at.x, e.at.y);
          const [x, y] = apply(toSheet, sx, sy);
          marker(page, Math.min(Math.max(x, ox + 6), ox + sw * k2 - 6), Math.min(Math.max(y, top - sh * k2 + 6), top - 6), p.numbers[i], e.color, fonts.bold, 7);
        });
        let y = H - M - 22;
        if (!blocks.length) page.drawText("Sin comentarios en esta página.", { x: colX, y: y - 10, size: 9, font: fonts.regular, color: GREY });
        while (at < blocks.length && (y - blocks[at].height >= M || y === H - M - 22)) {
          blocks[at].draw(page, colX, y);
          y -= blocks[at].height + 8;
          at++;
        }
        part++;
      } while (at < blocks.length);
    }
  }
  sheets.forEach((s, i) => {
    const t = `Hoja ${i + 1} de ${sheets.length}`;
    s.drawText(t, { x: s.getWidth() - M - fonts.regular.widthOfTextAtSize(t, 8), y: M - 18, size: 8, font: fonts.regular, color: GREY });
  });
  // Opens showing whole sheets, one after another.
  out.catalog.set(PDFName.of("PageLayout"), PDFName.of("OneColumn"));
  return out.save();
}

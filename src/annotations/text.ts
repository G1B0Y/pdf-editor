import { LINE_HEIGHT, type CalloutAnn, type TextAnn } from "./types";
import { CALLOUT_PAD } from "./shapes";
import { fontMeta } from "./fonts";

export function cssFont(a: Pick<TextAnn, "font" | "size" | "bold" | "italic">) {
  return `${a.italic ? "italic " : ""}${a.bold ? 700 : 400} ${a.size}px "${fontMeta(a.font).css}", "Pliego Sans"`;
}

let ctx: CanvasRenderingContext2D | null = null;
export function screenMeasure(a: Pick<TextAnn, "font" | "size" | "bold" | "italic">) {
  ctx ??= document.createElement("canvas").getContext("2d");
  const c = ctx!;
  c.font = cssFont(a);
  return (s: string) => c.measureText(s).width;
}

/**
 * Breaks text into lines the same way for the screen and the PDF:
 * explicit line breaks first, then words that do not fit, then letters of words longer than a line.
 */
export function wrapText(text: string, maxWidth: number | null, measure: (s: string) => number) {
  const lines: string[] = [];
  for (const para of text.split("\n")) {
    if (maxWidth == null) {
      lines.push(para);
      continue;
    }
    let line = "";
    let wrapped = false;
    const push = () => {
      lines.push(line.trimEnd());
      line = "";
      wrapped = true;
    };
    for (const token of para.split(/(\s+)/)) {
      if (!token) continue;
      if (/^\s+$/.test(token)) {
        // Spaces where a line wrapped are dropped; an indent at the start of a paragraph stays.
        if (line || !wrapped) line += token;
        continue;
      }
      if (measure((line + token).trimEnd()) <= maxWidth) {
        line += token;
        continue;
      }
      if (line.trim()) push();
      else line = "";
      if (measure(token) <= maxWidth) {
        line = token;
        continue;
      }
      // A single word wider than the box: split it by letters.
      for (const ch of token) {
        if (line && measure(line + ch) > maxWidth) push();
        line += ch;
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

/** Where each line's baseline sits, measured from the top of the box. */
export function baselines(a: Pick<TextAnn, "font" | "size" | "leading">, count: number) {
  const f = fontMeta(a.font);
  const lh = a.size * (a.leading ?? LINE_HEIGHT);
  const first = (lh - (f.ascent + f.descent) * a.size) / 2 + f.ascent * a.size;
  return Array.from({ length: count }, (_, i) => first + i * lh);
}

export function layoutText(a: TextAnn, measure: (s: string) => number) {
  const lines = wrapText(a.text, a.w, measure);
  const width = a.w ?? Math.max(a.size * 0.5, ...lines.map(measure));
  return { lines, width, height: lines.length * a.size * (a.leading ?? LINE_HEIGHT), baselines: baselines(a, lines.length) };
}

/** A callout's words as a text box inside its frame, to lay out and draw them like any text. */
export function calloutText(a: CalloutAnn): TextAnn {
  return {
    id: a.id,
    pageId: a.pageId,
    kind: "text",
    x: a.x + CALLOUT_PAD,
    y: a.y + CALLOUT_PAD,
    w: Math.max(8, a.w - CALLOUT_PAD * 2),
    text: a.text || " ",
    font: "sans",
    size: a.size,
    bold: false,
    italic: false,
    color: CALLOUT_INK,
  };
}

/** A callout's text is dark whatever its colour, which goes to the frame and the line. */
export const CALLOUT_INK = "#1f1f1f";

/** How tall a callout's frame is for its text. */
export const calloutHeight = (a: CalloutAnn, measure: (s: string) => number) => layoutText(calloutText(a), measure).height + CALLOUT_PAD * 2;

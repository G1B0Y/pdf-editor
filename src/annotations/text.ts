import { LINE_HEIGHT, type TextAnn } from "./types";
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
    const words = para.split(/(\s+)/);
    let line = "";
    for (const token of words) {
      if (!token) continue;
      const attempt = line + token;
      if (measure(attempt.trimEnd()) <= maxWidth || !line.trim()) {
        if (measure(attempt.trimEnd()) > maxWidth && !/\s/.test(token)) {
          // A single word wider than the box: split it by letters.
          let chunk = line;
          for (const ch of token) {
            if (measure(chunk + ch) > maxWidth && chunk) {
              lines.push(chunk);
              chunk = ch;
            } else chunk += ch;
          }
          line = chunk;
        } else line = attempt;
      } else {
        lines.push(line.trimEnd());
        line = /\s/.test(token) ? "" : token;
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

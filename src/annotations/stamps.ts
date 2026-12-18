import { STAMPS, type StampAnn } from "./types";

/**
 * A stamp is a word in capitals inside a rounded frame, with the date under it if wanted.
 * Sizes are in points for a stamp of standard height; a resized stamp scales all of them.
 */
export const STAMP = {
  label: 18,
  date: 8,
  padX: 12,
  heightPlain: 34,
  heightDated: 46,
  border: 2.5,
  radius: 6,
};

/** Width of a text in points: the browser measures it on screen, pdf-lib in the PDF. */
export type MeasureText = (text: string, size: number) => number;

export function stampColor(label: string, fallback = "#c62828") {
  return STAMPS.find((s) => s.label.toLowerCase() === label.trim().toLowerCase())?.color ?? fallback;
}

export function stampDate(d = new Date()) {
  return new Intl.DateTimeFormat("es", { day: "numeric", month: "short", year: "numeric" }).format(d).replace(/\./g, "");
}

/** How much bigger than standard a stamp is drawn. */
export function stampScale(a: Pick<StampAnn, "h" | "date">) {
  return a.h / (a.date ? STAMP.heightDated : STAMP.heightPlain);
}

/** The box a stamp needs for its word and date, at a scale. */
export function stampSize(label: string, date: string | undefined, measure: MeasureText, k = 1) {
  const word = label.toUpperCase();
  const w = Math.max(measure(word, STAMP.label), date ? measure(date, STAMP.date) : 0) + STAMP.padX * 2;
  return { w: w * k, h: (date ? STAMP.heightDated : STAMP.heightPlain) * k };
}

/** Where the word and the date sit: font sizes and baselines from the top of the frame. */
export function stampLayout(a: Pick<StampAnn, "h" | "date">) {
  const k = stampScale(a);
  const label = STAMP.label * k;
  return {
    k,
    label,
    date: STAMP.date * k,
    // Capitals are about 0.72 em tall: centred in the frame, or in its upper part when the date goes below.
    labelBaseline: a.date ? a.h * 0.47 + label * 0.36 : a.h / 2 + label * 0.36,
    dateBaseline: a.h - 7 * k,
    border: STAMP.border * k,
    radius: STAMP.radius * k,
  };
}

/** The frame as an SVG path, its stroke inside the box. */
export function stampFrame(a: Pick<StampAnn, "x" | "y" | "w" | "h" | "date">) {
  const { border, radius } = stampLayout(a);
  const i = border / 2;
  const x0 = a.x + i;
  const y0 = a.y + i;
  const x1 = a.x + a.w - i;
  const y1 = a.y + a.h - i;
  const r = Math.min(radius, (x1 - x0) / 2, (y1 - y0) / 2);
  return [
    `M ${x0 + r} ${y0}`,
    `L ${x1 - r} ${y0}`,
    `Q ${x1} ${y0} ${x1} ${y0 + r}`,
    `L ${x1} ${y1 - r}`,
    `Q ${x1} ${y1} ${x1 - r} ${y1}`,
    `L ${x0 + r} ${y1}`,
    `Q ${x0} ${y1} ${x0} ${y1 - r}`,
    `L ${x0} ${y0 + r}`,
    `Q ${x0} ${y0} ${x0 + r} ${y0}`,
    "Z",
  ].join(" ");
}

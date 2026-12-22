/**
 * Shapes of many points (polygons, clouds, measurements) and callouts: their outlines, sizes and labels.
 * Everything is in page space (points, origin top-left); the same path strings are drawn on screen and in the PDF.
 */

export type Pt = number[];

const f = (n: number) => Math.round(n * 100) / 100;

/** Straight sides through the points, closed back to the first or not. */
export function polyPath(points: Pt[], closed: boolean) {
  if (!points.length) return "";
  const d = points.map(([x, y], i) => `${i ? "L" : "M"}${f(x)} ${f(y)}`).join("");
  return closed && points.length > 2 ? d + "Z" : d;
}

/** Twice the signed area: positive when the points go clockwise on a page whose y grows downwards. */
function signedArea2(points: Pt[]) {
  let s = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % points.length];
    s += x1 * y2 - x2 * y1;
  }
  return s;
}

/** The area inside the points, in square points (the sides may not cross). */
export const polygonArea = (points: Pt[]) => (points.length < 3 ? 0 : Math.abs(signedArea2(points)) / 2);

/** The length along the points, closed back to the first or not. */
export function pathLength(points: Pt[], closed: boolean) {
  let s = 0;
  for (let i = 1; i < points.length; i++) s += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
  if (closed && points.length > 2) s += Math.hypot(points[0][0] - points[points.length - 1][0], points[0][1] - points[points.length - 1][1]);
  return s;
}

/** The middle of the area inside the points (its centre of mass), or of the points when there is no area. */
export function centroid(points: Pt[]): Pt {
  const a2 = signedArea2(points);
  if (points.length < 3 || Math.abs(a2) < 1e-6) {
    const n = points.length || 1;
    return [points.reduce((s, p) => s + p[0], 0) / n, points.reduce((s, p) => s + p[1], 0) / n];
  }
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % points.length];
    const c = x1 * y2 - x2 * y1;
    cx += (x1 + x2) * c;
    cy += (y1 + y2) * c;
  }
  return [cx / (3 * a2), cy / (3 * a2)];
}

/**
 * A revision cloud: the outline made of round bumps bulging outwards, as used on plans to circle a change.
 * Each side gets bumps about `bump` points long, whole ones, so the corners meet cleanly.
 */
export function cloudPath(points: Pt[], bump: number) {
  if (points.length < 3) return polyPath(points, false);
  // Outward is to the left of the direction of travel when the points go clockwise (y down), to the right otherwise.
  const out = signedArea2(points) > 0 ? -1 : 1;
  let d = `M${f(points[0][0])} ${f(points[0][1])}`;
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % points.length];
    const len = Math.hypot(x2 - x1, y2 - y1);
    if (len < 0.01) continue;
    const n = Math.max(1, Math.round(len / bump));
    const ux = (x2 - x1) / len;
    const uy = (y2 - y1) / len;
    // The normal pointing out of the shape.
    const nx = -uy * out;
    const ny = ux * out;
    const step = len / n;
    // A half circle over each step, drawn as a cubic curve (0.55 of the radius gives a close round).
    const h = (step / 2) * 1.33;
    for (let k = 0; k < n; k++) {
      const ax = x1 + ux * step * k;
      const ay = y1 + uy * step * k;
      const bx = ax + ux * step;
      const by = ay + uy * step;
      d += `C${f(ax + nx * h)} ${f(ay + ny * h)} ${f(bx + nx * h)} ${f(by + ny * h)} ${f(bx)} ${f(by)}`;
    }
  }
  return d + "Z";
}

/** How long the bumps of a cloud are, for a line this wide. */
export const cloudBump = (width: number) => Math.max(9, width * 6);

/** How far a cloud's bumps reach out from its sides, to give its box. */
export const cloudReach = (width: number) => cloudBump(width) * 0.75 + width / 2;

/* ---------- Callouts ---------- */

/** Room between a callout's frame and its text. */
export const CALLOUT_PAD = 4;

/** Where a callout's line meets its box: the point of the box's edge closest to the tip, from the middle of a side. */
export function calloutKnee(box: { x: number; y: number; w: number; h: number }, tip: Pt): Pt {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const [tx, ty] = tip;
  if (tx >= box.x && tx <= box.x + box.w && ty >= box.y && ty <= box.y + box.h) return [cx, cy];
  // Leave from the side facing the tip: left or right when it is more beside the box than above or below it.
  const dx = tx < box.x ? box.x - tx : tx > box.x + box.w ? tx - box.x - box.w : 0;
  const dy = ty < box.y ? box.y - ty : ty > box.y + box.h ? ty - box.y - box.h : 0;
  if (dx >= dy) return [tx < cx ? box.x : box.x + box.w, cy];
  return [cx, ty < cy ? box.y : box.y + box.h];
}

/* ---------- Measuring ---------- */

export type PaperUnit = "mm" | "cm" | "in";
export type RealUnit = "mm" | "cm" | "m" | "km" | "in" | "ft" | "yd" | "mi";

/** What a length on the paper stands for: "1 cm = 2 m" is { paper: 1, paperUnit: "cm", real: 2, realUnit: "m" }. */
export type Scale = { paper: number; paperUnit: PaperUnit; real: number; realUnit: RealUnit };

/** Measured on the paper itself: one centimetre is one centimetre. */
export const PAPER_SCALE: Scale = { paper: 1, paperUnit: "cm", real: 1, realUnit: "cm" };

/** One point, in each unit of the paper. */
const PT_IN: Record<PaperUnit, number> = { mm: 25.4 / 72, cm: 2.54 / 72, in: 1 / 72 };

export const PAPER_UNITS: PaperUnit[] = ["mm", "cm", "in"];
export const REAL_UNITS: RealUnit[] = ["mm", "cm", "m", "km", "in", "ft", "yd", "mi"];
export const UNIT_NAMES: Record<RealUnit, string> = {
  mm: "mm",
  cm: "cm",
  m: "m",
  km: "km",
  in: "pulg",
  ft: "pies",
  yd: "yd",
  mi: "mi",
};

/** A length on the page (in points) as the real length it stands for, in the scale's unit. */
export const toReal = (pts: number, s: Scale) => (pts * PT_IN[s.paperUnit] * s.real) / s.paper;

/** The scale that makes a length on the page (in points) measure `real` units: one centimetre of paper stands for so much. */
export function calibrate(pts: number, real: number, unit: RealUnit): Scale {
  const paperCm = pts * PT_IN.cm;
  return { paper: 1, paperUnit: "cm", real: real / paperCm, realUnit: unit };
}

/** A number as people write it here: up to `digits` decimals, no trailing zeros, the local separators. */
export function formatNumber(n: number, digits = 2, locale = "es") {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: digits, minimumFractionDigits: 0 }).format(n);
}

/** "1 cm = 2,5 m", to show a scale. */
export const scaleLabel = (s: Scale, locale = "es") =>
  `${formatNumber(s.paper, 3, locale)} ${s.paperUnit === "in" ? "pulg" : s.paperUnit} = ${formatNumber(s.real, 3, locale)} ${UNIT_NAMES[s.realUnit]}`;

export type MeasureMode = "distance" | "perimeter" | "area";

/** What a measurement reads: its value with its unit, square for an area. */
export function measureLabel(mode: MeasureMode, points: Pt[], s: Scale, locale = "es") {
  const unit = UNIT_NAMES[s.realUnit];
  if (mode === "area") {
    const k = toReal(1, s);
    return `${formatNumber(polygonArea(points) * k * k, 2, locale)} ${unit}²`;
  }
  return `${formatNumber(toReal(pathLength(points, false), s), 2, locale)} ${unit}`;
}

/** Where a measurement's label goes: over the middle of a distance, inside an area, after the end of a path. */
export function labelAt(mode: MeasureMode, points: Pt[]): { x: number; y: number; angle: number } {
  if (mode === "area") {
    const [x, y] = centroid(points);
    return { x, y, angle: 0 };
  }
  // Over the middle of the line (or of the path's longest side), turned to run along it but never upside down.
  let i = 1;
  if (mode === "perimeter") {
    let best = -1;
    for (let k = 1; k < points.length; k++) {
      const l = Math.hypot(points[k][0] - points[k - 1][0], points[k][1] - points[k - 1][1]);
      if (l > best) [best, i] = [l, k];
    }
  }
  const [x1, y1] = points[i - 1] ?? [0, 0];
  const [x2, y2] = points[i] ?? points[i - 1] ?? [0, 0];
  let angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
  if (angle > 90) angle -= 180;
  if (angle < -90) angle += 180;
  return { x: (x1 + x2) / 2, y: (y1 + y2) / 2, angle };
}

/** The little bars across each end of a distance, as on a drawing's dimension line. */
export function endTicks(points: Pt[], size: number) {
  if (points.length < 2) return "";
  const [a, b] = [points[0], points[points.length - 1]];
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const nx = (-(b[1] - a[1]) / len) * size;
  const ny = ((b[0] - a[0]) / len) * size;
  return [a, b].map(([x, y]) => `M${f(x - nx)} ${f(y - ny)}L${f(x + nx)} ${f(y + ny)}`).join("");
}

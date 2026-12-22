import { NOTE_SIZE, type Ann, type Box, type MeasureAnn, type SourceLine } from "./types";
import { cloudReach, labelAt, measureLabel } from "./shapes";

/** The box around points, without any thickness. */
export function pointsBox(points: number[][]): Box {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const [x, y] of points) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  if (!points.length) return { x: 0, y: 0, w: 0, h: 0 };
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** The type size of a measurement's label. */
export const measureSize = (a: Pick<MeasureAnn, "width">) => 9 + a.width;

/** Where a measurement's label sits, and how big it is (roughly, without turning it). */
export function measureLabelBox(a: MeasureAnn): Box & { text: string; angle: number; size: number } {
  const text = measureLabel(a.mode, a.points, a.scale);
  const size = measureSize(a);
  const at = labelAt(a.mode, a.points);
  const w = text.length * size * 0.56 + 8;
  const h = size * 1.5;
  const turned = Math.abs(at.angle) > 45;
  // Over the line it measures (a distance or a path), in the middle of an area.
  const lift = a.mode === "area" ? 0 : h * 0.75;
  const rad = (at.angle * Math.PI) / 180;
  const cx = at.x + Math.sin(rad) * lift;
  const cy = at.y - Math.cos(rad) * lift;
  const [bw, bh] = turned ? [h, w] : [w, h];
  return { x: cx - bw / 2, y: cy - bh / 2, w: bw, h: bh, text, angle: at.angle, size };
}

/** The patch that hides one original line on screen (and in the PDF, where its text cannot be taken out). */
export function coverBox(l: SourceLine): Box {
  return { x: l.x0 - l.size * 0.08, y: l.y - l.size * 0.98, w: l.x1 - l.x0 + l.size * 0.16, h: l.size * 1.3 };
}

export function union(boxes: Box[]): Box {
  const x0 = Math.min(...boxes.map((b) => b.x));
  const y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.w));
  const y1 = Math.max(...boxes.map((b) => b.y + b.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function bbox(a: Ann, textSize?: { w: number; h: number }): Box {
  switch (a.kind) {
    case "text":
      return { x: a.x, y: a.y, w: textSize?.w ?? a.w ?? 0, h: textSize?.h ?? a.size * 1.2 };
    case "arrow":
    case "line": {
      const x = Math.min(a.x1, a.x2);
      const y = Math.min(a.y1, a.y2);
      return { x, y, w: Math.abs(a.x2 - a.x1), h: Math.abs(a.y2 - a.y1) };
    }
    case "ink": {
      let x0 = Infinity,
        y0 = Infinity,
        x1 = -Infinity,
        y1 = -Infinity;
      for (const p of a.paths)
        for (const [x, y] of p) {
          x0 = Math.min(x0, x);
          y0 = Math.min(y0, y);
          x1 = Math.max(x1, x);
          y1 = Math.max(y1, y);
        }
      const pad = a.width / 2;
      return { x: x0 - pad, y: y0 - pad, w: x1 - x0 + a.width, h: y1 - y0 + a.width };
    }
    case "note":
      return { x: a.x, y: a.y, w: NOTE_SIZE, h: NOTE_SIZE };
    case "polygon":
    case "polyline":
    case "cloud": {
      const b = pointsBox(a.points);
      const pad = a.kind === "cloud" ? cloudReach(a.width) : a.width / 2;
      return { x: b.x - pad, y: b.y - pad, w: b.w + pad * 2, h: b.h + pad * 2 };
    }
    case "measure":
      return union([pointsBox(a.points), measureLabelBox(a)]);
    case "callout":
      return union([{ x: a.x, y: a.y, w: a.w, h: a.h }, { x: a.tip[0], y: a.tip[1], w: 0, h: 0 }]);
    default:
      return { x: a.x, y: a.y, w: a.w, h: a.h };
  }
}

export function translate(a: Ann, dx: number, dy: number): Ann {
  switch (a.kind) {
    case "arrow":
    case "line":
      return { ...a, x1: a.x1 + dx, y1: a.y1 + dy, x2: a.x2 + dx, y2: a.y2 + dy };
    case "ink":
      return { ...a, paths: a.paths.map((p) => p.map(([x, y]) => [x + dx, y + dy])) };
    case "polygon":
    case "polyline":
    case "cloud":
    case "measure":
      return { ...a, points: a.points.map(([x, y]) => [x + dx, y + dy]) };
    case "callout":
      return { ...a, x: a.x + dx, y: a.y + dy, tip: [a.tip[0] + dx, a.tip[1] + dy] };
    case "highlight":
    case "underline":
    case "strike":
    case "redact":
      return { ...a, x: a.x + dx, y: a.y + dy, ...(a.rects && { rects: a.rects.map((r) => ({ ...r, x: r.x + dx, y: r.y + dy })) }) };
    default:
      return { ...a, x: a.x + dx, y: a.y + dy };
  }
}

/** Fits an annotation into a new box, scaling what it contains. */
export function fitTo(a: Ann, from: Box, to: Box): Ann {
  const sx = from.w ? to.w / from.w : 1;
  const sy = from.h ? to.h / from.h : 1;
  const mapX = (x: number) => to.x + (x - from.x) * sx;
  const mapY = (y: number) => to.y + (y - from.y) * sy;
  switch (a.kind) {
    case "text":
      return { ...a, x: to.x, y: to.y, w: Math.max(24, to.w) };
    case "ink":
      return { ...a, paths: a.paths.map((p) => p.map(([x, y]) => [mapX(x), mapY(y)])) };
    case "arrow":
    case "line":
      return { ...a, x1: mapX(a.x1), y1: mapY(a.y1), x2: mapX(a.x2), y2: mapY(a.y2) };
    case "note":
      // A note keeps its size: it only moves.
      return { ...a, x: to.x, y: to.y };
    case "polygon":
    case "polyline":
    case "cloud":
    case "measure":
      return { ...a, points: a.points.map(([x, y]) => [mapX(x), mapY(y)]) };
    case "callout": {
      // The text box takes the new width; its height follows its text, and the tip moves with the whole.
      return { ...a, x: mapX(a.x), y: mapY(a.y), w: Math.max(24, a.w * sx), tip: [mapX(a.tip[0]), mapY(a.tip[1])] };
    }
    case "highlight":
    case "underline":
    case "strike":
    case "redact":
      return {
        ...a,
        ...to,
        ...(a.rects && { rects: a.rects.map((r) => ({ x: mapX(r.x), y: mapY(r.y), w: r.w * sx, h: r.h * sy })) }),
      };
    default:
      return { ...a, ...to };
  }
}

export type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

export function resizeBox(b: Box, h: Handle, dx: number, dy: number, keepRatio: boolean): Box {
  let { x, y, w, h: hh } = b;
  if (h.includes("w")) {
    x += dx;
    w -= dx;
  }
  if (h.includes("e")) w += dx;
  if (h.includes("n")) {
    y += dy;
    hh -= dy;
  }
  if (h.includes("s")) hh += dy;
  if (keepRatio && b.w && b.h && h.length === 2) {
    const ratio = b.w / b.h;
    if (Math.abs(w / ratio) > Math.abs(hh)) {
      const nh = w / ratio;
      if (h.includes("n")) y += hh - nh;
      hh = nh;
    } else {
      const nw = hh * ratio;
      if (h.includes("w")) x += w - nw;
      w = nw;
    }
  }
  if (w < 0) {
    x += w;
    w = -w;
  }
  if (hh < 0) {
    y += hh;
    hh = -hh;
  }
  return { x, y, w: Math.max(w, 4), h: Math.max(hh, 4) };
}

/** A smooth SVG path through the points (midpoint quadratic curves). Same string on screen and in the PDF. */
export function smoothPath(points: number[][]) {
  if (points.length === 0) return "";
  const f = (n: number) => Math.round(n * 100) / 100;
  if (points.length < 3) {
    const [a, b = a] = points;
    return `M${f(a[0])} ${f(a[1])}L${f(b[0] + 0.01)} ${f(b[1])}`;
  }
  let d = `M${f(points[0][0])} ${f(points[0][1])}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i];
    const [nx, ny] = points[i + 1];
    d += `Q${f(x)} ${f(y)} ${f((x + nx) / 2)} ${f((y + ny) / 2)}`;
  }
  const last = points[points.length - 1];
  return d + `L${f(last[0])} ${f(last[1])}`;
}

/** Drops points closer than `min` to the previous one, so long strokes stay light. */
export function simplify(points: number[][], min = 0.8) {
  const out: number[][] = [];
  for (const p of points) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) >= min) out.push(p);
  }
  const last = points[points.length - 1];
  if (last && out[out.length - 1] !== last) out.push(last);
  return out;
}

export function arrowHead(x1: number, y1: number, x2: number, y2: number, width: number) {
  const len = Math.max(8, width * 4.5);
  const ang = Math.atan2(y2 - y1, x2 - x1);
  const a1 = ang + Math.PI * 0.82;
  const a2 = ang - Math.PI * 0.82;
  return `M${x2} ${y2}L${x2 + len * Math.cos(a1)} ${y2 + len * Math.sin(a1)}L${x2 + len * Math.cos(a2)} ${y2 + len * Math.sin(a2)}Z`;
}

/** Converts a pointer position on screen to page space, undoing the page's zoom and rotation. */
export function toPageSpace(
  clientX: number,
  clientY: number,
  rect: DOMRect,
  scale: number,
  rotation: number,
  W: number,
  H: number,
) {
  const sx = (clientX - (rect.left + rect.width / 2)) / scale;
  const sy = (clientY - (rect.top + rect.height / 2)) / scale;
  const [x, y] = unrotate(sx, sy, rotation);
  return { x: x + W / 2, y: y + H / 2 };
}

export function unrotate(dx: number, dy: number, rotation: number) {
  const r = (rotation * Math.PI) / 180;
  const c = Math.round(Math.cos(r));
  const s = Math.round(Math.sin(r));
  return [c * dx + s * dy, -s * dx + c * dy];
}

export function clampBox(b: Box, W: number, H: number): Box {
  return {
    ...b,
    x: Math.min(Math.max(b.x, -b.w + 8), W - 8),
    y: Math.min(Math.max(b.y, -b.h + 8), H - 8),
  };
}

/**
 * The line that underlines or strikes through one line of marked text: along the text's direction,
 * at a fraction of the way from the top of its letters to the bottom (0.84 underlines, 0.56 strikes).
 */
export function markLine(r: Box, dir: [number, number] | undefined, at: number) {
  const [ux, uy] = dir ?? [1, 0];
  const across = ux ? r.h : r.w;
  const thickness = Math.max(0.75, across * 0.065);
  // The top of the letters is on the side the text's "up" points to: (uy, -ux) on a page whose y goes down.
  if (ux > 0) return { x1: r.x, y1: r.y + r.h * at, x2: r.x + r.w, y2: r.y + r.h * at, thickness };
  if (ux < 0) return { x1: r.x + r.w, y1: r.y + r.h * (1 - at), x2: r.x, y2: r.y + r.h * (1 - at), thickness };
  if (uy > 0) return { x1: r.x + r.w * (1 - at), y1: r.y, x2: r.x + r.w * (1 - at), y2: r.y + r.h, thickness };
  return { x1: r.x + r.w * at, y1: r.y + r.h, x2: r.x + r.w * at, y2: r.y, thickness };
}

export const UNDERLINE_AT = 0.84;
export const STRIKE_AT = 0.56;

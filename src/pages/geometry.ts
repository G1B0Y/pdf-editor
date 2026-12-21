import type { Box } from "../annotations/types";
import { displaySize, type PageSize } from "../lib/pdf";

/** A box of a W × H page, as it lands once the page is turned clockwise by a multiple of 90°. */
export function turnBox(b: Box, W: number, H: number, rotation: number): Box {
  switch (((rotation % 360) + 360) % 360) {
    case 90:
      return { x: H - b.y - b.h, y: b.x, w: b.h, h: b.w };
    case 180:
      return { x: W - b.x - b.w, y: H - b.y - b.h, w: b.w, h: b.h };
    case 270:
      return { x: b.y, y: W - b.x - b.w, w: b.h, h: b.w };
    default:
      return b;
  }
}

/**
 * How a page shows: the whole page in page space (its own rotation applied), the part kept,
 * and both again once the user's rotation turns them. "seen" is the size of the page as it shows.
 */
export function pageView(size: PageSize, rotation: number, crop?: Box) {
  const base = displaySize(size, 0);
  const kept = crop ?? { x: 0, y: 0, w: base.width, h: base.height };
  const full = displaySize(size, rotation);
  const shown = turnBox(kept, base.width, base.height, rotation);
  return { base, kept, full, shown, seen: { width: shown.w, height: shown.h } };
}

/** Smallest crop kept, in points: about a centimetre. */
export const MIN_CROP = 28;

/** A crop inside the page and not smaller than the minimum; null when it keeps the whole page. */
export function cleanCrop(b: Box, W: number, H: number): Box | null {
  const x = Math.max(0, Math.min(b.x, W - MIN_CROP));
  const y = Math.max(0, Math.min(b.y, H - MIN_CROP));
  const w = Math.max(MIN_CROP, Math.min(b.w, W - x));
  const h = Math.max(MIN_CROP, Math.min(b.h, H - y));
  if (x < 0.5 && y < 0.5 && w > W - 0.5 && h > H - 0.5) return null;
  const r = (v: number) => Math.round(v * 100) / 100;
  return { x: r(x), y: r(y), w: r(w), h: r(h) };
}

/** Margins (top, right, bottom, left, in points) taken off a page, as the crop that remains. */
export function cropFromMargins(m: { top: number; right: number; bottom: number; left: number }, W: number, H: number) {
  return cleanCrop({ x: m.left, y: m.top, w: W - m.left - m.right, h: H - m.top - m.bottom }, W, H);
}

export const MM = 72 / 25.4;

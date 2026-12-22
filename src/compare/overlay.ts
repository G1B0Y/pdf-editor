/**
 * Comparing by sight, for plans, drawings and scans, where there is no text to compare: the two
 * pages laid one over the other. What both have is grey, what only the first has is red, what
 * only the second has is green.
 */

export const ONLY_A: [number, number, number] = [214, 40, 40];
export const ONLY_B: [number, number, number] = [22, 138, 60];

/** How much darker than the paper a pixel must be, and how much the two must differ, to count. */
const INK = 40;
const DIFF = 64;

const lum = (d: Uint8ClampedArray, i: number) => {
  // Transparent counts as paper.
  const a = d[i + 3] / 255;
  return 255 - a * (255 - (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]));
};

/**
 * Lays page b over page a, both drawn the same size. Returns the picture and how many pixels
 * differ, out of how many have ink in either.
 */
export function overlay(a: Uint8ClampedArray, b: Uint8ClampedArray, out: Uint8ClampedArray): { differ: number; inked: number } {
  let differ = 0;
  let inked = 0;
  for (let i = 0; i < out.length; i += 4) {
    const la = lum(a, i);
    const lb = lum(b, i);
    const ink = 255 - Math.min(la, lb);
    out[i + 3] = 255;
    if (ink < INK) {
      out[i] = out[i + 1] = out[i + 2] = 255;
      continue;
    }
    inked++;
    if (Math.abs(la - lb) < DIFF) {
      // Shared: a quiet grey, so the differences stand out.
      const g = 255 - (255 - (la + lb) / 2) * 0.45;
      out[i] = out[i + 1] = out[i + 2] = g;
      continue;
    }
    differ++;
    const [r, gr, bl] = la < lb ? ONLY_A : ONLY_B;
    const t = Math.min(1, Math.abs(la - lb) / 160);
    out[i] = 255 - (255 - r) * t;
    out[i + 1] = 255 - (255 - gr) * t;
    out[i + 2] = 255 - (255 - bl) * t;
  }
  return { differ, inked };
}

/** Whether two pages look different: more than a speck of their ink is not shared. */
export const looksDifferent = (r: { differ: number; inked: number }) => r.differ > Math.max(24, r.inked * 0.002);

/**
 * Makes a scanned or photographed page look like a clean copy: the paper cut out of the photo and
 * squared up, the lines of text made level, dark borders, dust and shadows taken away, and the
 * colours kept, turned grey, or turned black and white. Works on the pixels of a drawn page.
 */

/** Pixels as a canvas holds them: red, green, blue and alpha for each. */
export type Rgba = { width: number; height: number; data: Uint8ClampedArray };

/** The corners of the paper: top left, top right, bottom right, bottom left, as fractions of the picture. */
export type Quad = [[number, number], [number, number], [number, number], [number, number]];

export type ColorMode = "color" | "gray" | "bw";

export type EnhanceOptions = {
  /** The paper to cut out and square up: given, found ("auto"), or none (the whole picture). */
  quad: Quad | "auto" | null;
  straighten: boolean;
  borders: boolean;
  specks: boolean;
  shadows: boolean;
  mode: ColorMode;
  /** How many pixels per inch the picture has: sizes of dust and borders go by it. */
  dpi: number;
};

/** What comes out: three values a pixel (colour), one (grey), or one that is 0 or 255 (black and white). */
export type Enhanced = { width: number; height: number; mode: ColorMode; data: Uint8Array; angle: number; quad: Quad | null };

export const FULL: Quad = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];

/* ---------- Grey levels ---------- */

export function luminance(img: Rgba): Uint8Array {
  const n = img.width * img.height;
  const out = new Uint8Array(n);
  const d = img.data;
  for (let i = 0, j = 0; i < n; i++, j += 4) out[i] = (d[j] * 77 + d[j + 1] * 150 + d[j + 2] * 29) >> 8;
  return out;
}

/** The grey level that best parts dark from light (Otsu). */
export function otsu(gray: Uint8Array): number {
  const hist = new Float64Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  const total = gray.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let threshold = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) {
      best = between;
      threshold = t;
    }
  }
  return threshold;
}

/** Which pixels are ink: darker than the parting level, which is kept within sensible bounds (a blank page has no ink). */
export function inkMask(gray: Uint8Array): Uint8Array {
  const t = Math.min(200, Math.max(60, otsu(gray)));
  const mask = new Uint8Array(gray.length);
  for (let i = 0; i < gray.length; i++) mask[i] = gray[i] < t ? 1 : 0;
  return mask;
}

/* ---------- Level lines ---------- */

/**
 * How far the lines of text lean, in degrees (positive: they go down to the right). Each angle
 * is tried on the ink's places; the one that stacks the most ink on the fewest rows wins.
 */
export function estimateSkew(gray: Uint8Array, width: number, height: number, limit = 15): number {
  // Worked out on a smaller picture: lines of text are still lines there.
  const step = Math.max(1, Math.round(Math.max(width, height) / 1200));
  const xs: number[] = [];
  const ys: number[] = [];
  const small = new Uint8Array(Math.ceil(width / step) * Math.ceil(height / step));
  let k = 0;
  for (let y = 0; y < height; y += step) for (let x = 0; x < width; x += step) small[k++] = gray[y * width + x];
  const mask = inkMask(small.subarray(0, k));
  const sw = Math.ceil(width / step);
  for (let i = 0; i < k; i++) {
    if (!mask[i]) continue;
    xs.push(i % sw);
    ys.push(Math.floor(i / sw));
  }
  // Too little ink, or the whole page dark: nothing to tell lines by.
  if (xs.length < 50 || xs.length > k * 0.5) return 0;
  // Only so many points are needed.
  const every = Math.max(1, Math.floor(xs.length / 60000));
  const sh = Math.ceil(height / step);
  const span = sw + sh;
  const bins = new Float64Array(2 * span + 2);
  const score = (deg: number) => {
    const t = (deg * Math.PI) / 180;
    const c = Math.cos(t);
    const s = Math.sin(t);
    bins.fill(0);
    for (let i = 0; i < xs.length; i += every) bins[Math.round(ys[i] * c - xs[i] * s) + span]++;
    let sq = 0;
    for (let i = 0; i < bins.length; i++) sq += bins[i] * bins[i];
    return sq;
  };
  let best = 0;
  let top = score(0);
  const flat = top;
  for (let a = -limit; a <= limit + 1e-9; a += 0.5) {
    const v = score(a);
    if (v > top) [best, top] = [a, v];
  }
  const coarse = best;
  for (let a = coarse - 0.5; a <= coarse + 0.5 + 1e-9; a += 0.05) {
    const v = score(a);
    if (v > top) [best, top] = [a, v];
  }
  // Barely better than level: it is level (a page of pictures, or of scattered words).
  if (top < flat * 1.03) return 0;
  return Math.round(best * 100) / 100;
}

/** The picture turned by `-deg` about its centre, the same size, with white where nothing comes in. */
export function rotate(img: Rgba, deg: number): Rgba {
  const { width: w, height: h, data: src } = img;
  const out = new Uint8ClampedArray(w * h * 4).fill(255);
  const t = (deg * Math.PI) / 180;
  const c = Math.cos(t);
  const s = Math.sin(t);
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  for (let v = 0; v < h; v++) {
    const dv = v - cy;
    for (let u = 0; u < w; u++) {
      const du = u - cx;
      sample(src, w, h, cx + du * c - dv * s, cy + du * s + dv * c, out, (v * w + u) * 4);
    }
  }
  return { width: w, height: h, data: out };
}

/** Bilinear sample of `src` at (x, y), written to `out` at `o`; outside, white. */
function sample(src: Uint8ClampedArray, w: number, h: number, x: number, y: number, out: Uint8ClampedArray, o: number) {
  if (x < -0.5 || y < -0.5 || x > w - 0.5 || y > h - 0.5) return;
  const x0 = Math.max(0, Math.min(w - 1, Math.floor(x)));
  const y0 = Math.max(0, Math.min(h - 1, Math.floor(y)));
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const fx = Math.max(0, Math.min(1, x - x0));
  const fy = Math.max(0, Math.min(1, y - y0));
  const a = (y0 * w + x0) * 4;
  const b = (y0 * w + x1) * 4;
  const c = (y1 * w + x0) * 4;
  const d = (y1 * w + x1) * 4;
  for (let k = 0; k < 3; k++) {
    const top = src[a + k] + (src[b + k] - src[a + k]) * fx;
    const bottom = src[c + k] + (src[d + k] - src[c + k]) * fx;
    out[o + k] = top + (bottom - top) * fy;
  }
  out[o + 3] = 255;
}

/* ---------- The paper in a photo ---------- */

/**
 * The corners of a sheet of paper photographed on something darker, or null when the picture is
 * all paper (a scanner's) or no sheet stands out.
 */
export function detectQuad(img: Rgba): Quad | null {
  const step = Math.max(1, Math.round(Math.max(img.width, img.height) / 400));
  const w = Math.ceil(img.width / step);
  const h = Math.ceil(img.height / step);
  const full = luminance(img);
  const gray = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) gray[y * w + x] = full[Math.min(img.height - 1, y * step) * img.width + Math.min(img.width - 1, x * step)];
  const t = otsu(gray);
  const light = new Uint8Array(w * h);
  for (let i = 0; i < light.length; i++) light[i] = gray[i] > t ? 1 : 0;
  // The largest light area is the paper: text on it is filled in by taking the area's outline only.
  const seen = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let bestArea = 0;
  let bestPixels: Int32Array | null = null;
  for (let start = 0; start < light.length; start++) {
    if (!light[start] || seen[start]) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    seen[start] = 1;
    while (head < tail) {
      const p = queue[head++];
      const x = p % w;
      const y = (p - x) / w;
      const visit = (q: number) => {
        if (light[q] && !seen[q]) {
          seen[q] = 1;
          queue[tail++] = q;
        }
      };
      if (x > 0) visit(p - 1);
      if (x < w - 1) visit(p + 1);
      if (y > 0) visit(p - w);
      if (y < h - 1) visit(p + w);
    }
    if (tail > bestArea) {
      bestArea = tail;
      bestPixels = queue.slice(0, tail);
    }
  }
  if (!bestPixels || bestArea < w * h * 0.2) return null;
  // A sheet photographed on a desk has the desk around it: paper along most of the picture's edge
  // is a page with a dark band (a letterhead), not a sheet on something.
  const inSheet = new Uint8Array(w * h);
  for (const p of bestPixels) inSheet[p] = 1;
  let edge = 0;
  for (let x = 0; x < w; x++) edge += inSheet[x] + inSheet[(h - 1) * w + x];
  for (let y = 1; y < h - 1; y++) edge += inSheet[y * w] + inSheet[y * w + w - 1];
  if (edge > (2 * w + 2 * h - 4) * 0.5) return null;
  let tl = [Infinity, 0, 0];
  let br = [-Infinity, 0, 0];
  let tr = [-Infinity, 0, 0];
  let bl = [Infinity, 0, 0];
  for (const p of bestPixels) {
    const x = p % w;
    const y = (p - x) / w;
    if (x + y < tl[0]) tl = [x + y, x, y];
    if (x + y > br[0]) br = [x + y, x, y];
    if (x - y > tr[0]) tr = [x - y, x, y];
    if (x - y < bl[0]) bl = [x - y, x, y];
  }
  const q: Quad = [
    [tl[1] / (w - 1), tl[2] / (h - 1)],
    [tr[1] / (w - 1), tr[2] / (h - 1)],
    [br[1] / (w - 1), br[2] / (h - 1)],
    [bl[1] / (w - 1), bl[2] / (h - 1)],
  ];
  // Corners all at the picture's corners: the picture is the paper.
  if (q.every((c, i) => Math.hypot(c[0] - FULL[i][0], c[1] - FULL[i][1]) < 0.03)) return null;
  // A sheet seen at a slant is still a sheet: its area must make sense.
  if (quadArea(q) < 0.2) return null;
  return q;
}

export function quadArea(q: Quad) {
  let a = 0;
  for (let i = 0; i < 4; i++) {
    const [x0, y0] = q[i];
    const [x1, y1] = q[(i + 1) % 4];
    a += x0 * y1 - x1 * y0;
  }
  return Math.abs(a) / 2;
}

/** Whether a quad is a usable shape: its corners in order, turning one way, none crossing. */
export function isConvex(q: Quad) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = q[i];
    const [bx, by] = q[(i + 1) % 4];
    const [cx, cy] = q[(i + 2) % 4];
    const z = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
    if (Math.abs(z) < 1e-9) return false;
    if (sign && Math.sign(z) !== sign) return false;
    sign = Math.sign(z);
  }
  return true;
}

/** The projective map from the unit square's corners to a quad's (both in order). */
export function homography(q: Array<[number, number]>): number[] {
  const src = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ];
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i];
    const [u, v] = q[i];
    A.push([x, y, 1, 0, 0, 0, -x * u, -y * u]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -x * v, -y * v]);
    b.push(v);
  }
  // Gaussian elimination with partial pivoting.
  const n = 8;
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    [b[c], b[p]] = [b[p], b[c]];
    for (let r = c + 1; r < n; r++) {
      const f = A[r][c] / A[c][c];
      for (let k = c; k < n; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  const x: number[] = Array.from({ length: n }, () => 0);
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r];
    for (let k = r + 1; k < n; k++) s -= A[r][k] * x[k];
    x[r] = s / A[r][r];
  }
  return [...x, 1];
}

/** The part of the picture inside the quad, stretched square onto the whole picture. */
export function warp(img: Rgba, q: Quad): Rgba {
  const { width: w, height: h, data: src } = img;
  const H = homography(q.map(([x, y]) => [x * (w - 1), y * (h - 1)]) as Array<[number, number]>);
  const out = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let v = 0; v < h; v++) {
    const y = v / (h - 1);
    for (let u = 0; u < w; u++) {
      const x = u / (w - 1);
      const d = H[6] * x + H[7] * y + 1;
      sample(src, w, h, (H[0] * x + H[1] * y + H[2]) / d, (H[3] * x + H[4] * y + H[5]) / d, out, (v * w + u) * 4);
    }
  }
  return { width: w, height: h, data: out };
}

/* ---------- Paper white ---------- */

/**
 * How light the paper is under each pixel: the lightest values around it, smoothed. Shadows and
 * yellowed paper show in it; text does not, being thinner than the blocks it is taken over.
 */
export function background(gray: Uint8Array, w: number, h: number, dpi: number): Float32Array {
  const block = Math.max(6, Math.round((dpi / 200) * 24));
  const bw = Math.ceil(w / block);
  const bh = Math.ceil(h / block);
  const grid = new Float32Array(bw * bh);
  for (let by = 0; by < bh; by++)
    for (let bx = 0; bx < bw; bx++) {
      // A high value rather than the highest: one speck of glare does not decide.
      const vals: number[] = [];
      for (let y = by * block; y < Math.min(h, (by + 1) * block); y += 2) for (let x = bx * block; x < Math.min(w, (bx + 1) * block); x += 2) vals.push(gray[y * w + x]);
      vals.sort((a, b) => a - b);
      grid[by * bw + bx] = vals[Math.floor(vals.length * 0.9)] ?? 255;
    }
  // Blocks that are all ink (a heading in large type) take the paper around them: the lightest neighbour.
  const grown = new Float32Array(grid.length);
  for (let y = 0; y < bh; y++)
    for (let x = 0; x < bw; x++) {
      let m = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const yy = y + dy;
          const xx = x + dx;
          if (yy >= 0 && yy < bh && xx >= 0 && xx < bw) m = Math.max(m, grid[yy * bw + xx]);
        }
      grown[y * bw + x] = m;
    }
  // Smoothed, then spread over every pixel.
  const smooth = new Float32Array(grid.length);
  for (let y = 0; y < bh; y++)
    for (let x = 0; x < bw; x++) {
      let s = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const yy = y + dy;
          const xx = x + dx;
          if (yy >= 0 && yy < bh && xx >= 0 && xx < bw) {
            s += grown[yy * bw + xx];
            n++;
          }
        }
      smooth[y * bw + x] = s / n;
    }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const gy = Math.max(0, Math.min(bh - 1, (y + 0.5) / block - 0.5));
    const y0 = Math.floor(gy);
    const y1 = Math.min(bh - 1, y0 + 1);
    const fy = gy - y0;
    for (let x = 0; x < w; x++) {
      const gx = Math.max(0, Math.min(bw - 1, (x + 0.5) / block - 0.5));
      const x0 = Math.floor(gx);
      const x1 = Math.min(bw - 1, x0 + 1);
      const fx = gx - x0;
      const top = smooth[y0 * bw + x0] + (smooth[y0 * bw + x1] - smooth[y0 * bw + x0]) * fx;
      const bottom = smooth[y1 * bw + x0] + (smooth[y1 * bw + x1] - smooth[y1 * bw + x0]) * fx;
      out[y * w + x] = Math.max(32, top + (bottom - top) * fy);
    }
  }
  return out;
}

/* ---------- Dirt ---------- */

/** Ink joined to the picture's edge, within its outer band: the dark edges of a scan, not the page's own. */
export function edgeInk(mask: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  const bandX = Math.round(w * 0.12);
  const bandY = Math.round(h * 0.12);
  const inBand = (x: number, y: number) => x < bandX || x >= w - bandX || y < bandY || y >= h - bandY;
  const queue = new Int32Array(w * h);
  let tail = 0;
  const push = (p: number) => {
    if (mask[p] && !out[p]) {
      out[p] = 1;
      queue[tail++] = p;
    }
  };
  for (let x = 0; x < w; x++) {
    push(x);
    push((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    push(y * w);
    push(y * w + w - 1);
  }
  let head = 0;
  while (head < tail) {
    const p = queue[head++];
    const x = p % w;
    const y = (p - x) / w;
    if (x > 0 && inBand(x - 1, y)) push(p - 1);
    if (x < w - 1 && inBand(x + 1, y)) push(p + 1);
    if (y > 0 && inBand(x, y - 1)) push(p - w);
    if (y < h - 1 && inBand(x, y + 1)) push(p + w);
  }
  return out;
}

/**
 * Specks: small spots of ink with no other ink near them. Dots of i's and full stops sit right
 * by their letters, so they stay.
 */
export function specks(mask: Uint8Array, w: number, h: number, dpi: number): Uint8Array {
  const scale = dpi / 200;
  const maxArea = Math.max(4, Math.round(60 * scale * scale));
  const radius = Math.max(3, Math.round(15 * scale));
  // Running sums of ink, to count the ink in any box at once.
  const sum = new Int32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += mask[y * w + x];
      sum[(y + 1) * (w + 1) + x + 1] = sum[y * (w + 1) + x + 1] + row;
    }
  }
  const inkIn = (x0: number, y0: number, x1: number, y1: number) => {
    x0 = Math.max(0, x0);
    y0 = Math.max(0, y0);
    x1 = Math.min(w, x1);
    y1 = Math.min(h, y1);
    return sum[y1 * (w + 1) + x1] - sum[y0 * (w + 1) + x1] - sum[y1 * (w + 1) + x0] + sum[y0 * (w + 1) + x0];
  };
  const out = new Uint8Array(w * h);
  const seen = new Uint8Array(w * h);
  const queue = new Int32Array(maxArea + 1);
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    // Followed only as far as a speck can be: bigger spots are ink, and the rest of them is marked as seen as we go.
    let head = 0;
    let tail = 0;
    let big = false;
    const stack: number[] = [start];
    seen[start] = 1;
    let minX = w;
    let minY = h;
    let maxX = 0;
    let maxY = 0;
    while (stack.length) {
      const p = stack.pop()!;
      if (!big) {
        if (tail < maxArea) queue[tail++] = p;
        else big = true;
      }
      const x = p % w;
      const y = (p - x) / w;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const q = yy * w + xx;
          if (mask[q] && !seen[q]) {
            seen[q] = 1;
            stack.push(q);
          }
        }
    }
    if (big) continue;
    const near = inkIn(minX - radius, minY - radius, maxX + radius + 1, maxY + radius + 1);
    if (near === tail) for (head = 0; head < tail; head++) out[queue[head]] = 1;
  }
  return out;
}

/* ---------- All of it ---------- */

export function enhance(input: Rgba, o: EnhanceOptions): Enhanced {
  let img = input;
  let quad: Quad | null = null;
  if (o.quad === "auto") quad = detectQuad(img);
  else if (o.quad && isConvex(o.quad) && !o.quad.every((c, i) => Math.hypot(c[0] - FULL[i][0], c[1] - FULL[i][1]) < 1e-3)) quad = o.quad;
  if (quad) img = warp(img, quad);
  let angle = 0;
  if (o.straighten) {
    angle = estimateSkew(luminance(img), img.width, img.height);
    if (Math.abs(angle) >= 0.1) img = rotate(img, angle);
    else angle = 0;
  }
  const { width: w, height: h } = img;
  const n = w * h;
  const d = img.data;
  let gray = luminance(img);
  // Lighter paper: every value taken up by as much as the paper under it is darker than white.
  let gain: Float32Array | null = null;
  if (o.shadows) {
    const bg = background(gray, w, h, o.dpi);
    gain = new Float32Array(n);
    const g2 = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      gain[i] = 255 / bg[i];
      g2[i] = Math.min(255, gray[i] * gain[i]);
    }
    gray = g2;
  }
  const needMask = o.mode === "bw" || o.borders || o.specks;
  // Without the paper made white first, ink is told by what is around it, so a shadow is not ink.
  const mask = needMask ? (o.shadows ? inkMask(gray) : inkMask(flattened(gray, w, h, o.dpi))) : null;
  const white = new Uint8Array(n);
  if (mask && o.borders) {
    const e = edgeInk(mask, w, h);
    for (let i = 0; i < n; i++) if (e[i]) white[i] = 1;
    for (let i = 0; i < n; i++) if (e[i]) mask[i] = 0;
  }
  if (mask && o.specks) {
    const s = specks(mask, w, h, o.dpi);
    for (let i = 0; i < n; i++) if (s[i]) white[i] = 1;
    for (let i = 0; i < n; i++) if (s[i]) mask[i] = 0;
  }
  if (o.mode === "bw") {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = mask![i] ? 0 : 255;
    return { width: w, height: h, mode: "bw", data: out, angle, quad };
  }
  if (o.mode === "gray") {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = white[i] ? 255 : gray[i];
    return { width: w, height: h, mode: "gray", data: out, angle, quad };
  }
  const out = new Uint8Array(n * 3);
  for (let i = 0, j = 0, k = 0; i < n; i++, j += 4, k += 3) {
    if (white[i]) {
      out[k] = out[k + 1] = out[k + 2] = 255;
      continue;
    }
    const g = gain ? gain[i] : 1;
    out[k] = Math.min(255, d[j] * g);
    out[k + 1] = Math.min(255, d[j + 1] * g);
    out[k + 2] = Math.min(255, d[j + 2] * g);
  }
  return { width: w, height: h, mode: "color", data: out, angle, quad };
}

/** Grey levels with the paper made white, without keeping them: only to tell ink by. */
function flattened(gray: Uint8Array, w: number, h: number, dpi: number) {
  const bg = background(gray, w, h, dpi);
  const out = new Uint8Array(gray.length);
  for (let i = 0; i < gray.length; i++) out[i] = Math.min(255, (gray[i] * 255) / bg[i]);
  return out;
}

/** An enhanced page as canvas pixels, to show or to save as JPEG. */
export function toRgba(e: Enhanced): Rgba {
  const n = e.width * e.height;
  const data = new Uint8ClampedArray(n * 4);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    if (e.mode === "color") {
      data[j] = e.data[i * 3];
      data[j + 1] = e.data[i * 3 + 1];
      data[j + 2] = e.data[i * 3 + 2];
    } else data[j] = data[j + 1] = data[j + 2] = e.data[i];
    data[j + 3] = 255;
  }
  return { width: e.width, height: e.height, data };
}

import type { Box } from "../annotations/types";
import { IDENTITY, Lexer, apply, mul, type FontInfo, type Matrix, type Tok } from "../textedit/contentStream";

/**
 * Takes out of a page's content everything under the areas being redacted, for good:
 * the characters (one by one: the rest of a line stays where it was), and drawings that lie
 * wholly inside an area. Images and form objects under an area cannot be cut here: they are
 * reported, and the caller turns the page into a picture instead.
 */

/** What a named XObject is, as far as redaction needs to know. */
export type XObjectKind = { kind: "image" } | { kind: "form"; bbox: [number, number, number, number]; matrix: Matrix } | null;

export type RedactResult = {
  bytes: Uint8Array;
  /** Whether the stream was rewritten. */
  changed: boolean;
  /** Characters taken out. */
  glyphs: number;
  /** Drawings taken out. */
  paths: number;
  /** Why this page cannot be redacted precisely, if it cannot. */
  raster: "image" | "form" | "text" | null;
  /** Characters drawn invisible (render mode 3), all of them, whether taken out or not. */
  invisible: number;
};

export type RedactOptions = {
  /** Also take out every invisible character, wherever it is. */
  invisible?: boolean;
};

type Rect = { x0: number; y0: number; x1: number; y1: number };

/** Areas grown by a hair, so a box drawn exactly around something catches it. */
const SLACK = 0.5;

function boundsOf(pts: number[][]): Rect {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

const overlapLen = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

function encodeName(n: string) {
  return "/" + [...n].map((c) => (/[A-Za-z0-9_.\-+]/.test(c) ? c : `#${c.charCodeAt(0).toString(16).padStart(2, "0")}`)).join("");
}

const hexStr = (b: number[]) => `<${b.map((v) => v.toString(16).padStart(2, "0")).join("")}>`;
const fmt = (v: number) => (Math.abs(v) < 1e-6 ? "0" : String(Math.round(v * 1000) / 1000));

export function redactContent(
  bytes: Uint8Array,
  fonts: (res: string) => FontInfo | null,
  xobjects: (res: string) => XObjectKind,
  toPage: (x: number, y: number) => [number, number],
  areas: Box[],
  opts: RedactOptions = {},
): RedactResult {
  const zones: Rect[] = areas.map((a) => ({ x0: a.x - SLACK, y0: a.y - SLACK, x1: a.x + a.w + SLACK, y1: a.y + a.h + SLACK }));
  const inPage = (m: Matrix, pts: number[][]) => boundsOf(pts.map(([x, y]) => toPage(...(apply(m, x, y) as [number, number]))));
  const touches = (r: Rect) => zones.some((z) => overlapLen(r.x0, r.x1, z.x0, z.x1) > 0.1 && overlapLen(r.y0, r.y1, z.y0, z.y1) > 0.1);
  /** A character goes when most of it is inside an area, across and down. */
  const covers = (r: Rect) =>
    zones.some((z) => {
      const w = Math.max(0.01, r.x1 - r.x0);
      const h = Math.max(0.01, r.y1 - r.y0);
      return overlapLen(r.x0, r.x1, z.x0, z.x1) >= w * 0.4 && overlapLen(r.y0, r.y1, z.y0, z.y1) >= h * 0.3;
    });
  const within = (r: Rect) => zones.some((z) => r.x0 >= z.x0 && r.x1 <= z.x1 && r.y0 >= z.y0 && r.y1 <= z.y1);

  const lx = new Lexer(bytes);
  const edits: { s: number; e: number; rep: string }[] = [];
  const gstack: Array<{ ctm: Matrix; tr: number }> = [];
  let ctm: Matrix = IDENTITY;
  /** Text render mode: 3 draws nothing (the hidden text of scans read by OCR, or text hidden on purpose). */
  let tr = 0;
  let invisible = 0;
  const ts = { tc: 0, tw: 0, th: 1, tl: 0, tfs: 12, trise: 0 };
  let tm: Matrix = IDENTITY;
  let tlm: Matrix = IDENTITY;
  let font: FontInfo | null = null;
  let operands: Tok[] = [];
  let opStart = -1;
  let glyphCount = 0;
  let pathCount = 0;
  let raster: RedactResult["raster"] = null;
  // The path being built, in user space.
  let path: number[][] = [];
  let pathM: Matrix = IDENTITY;

  const nums = () => operands.filter((o) => o.t === "num").map((o) => (o as { v: number }).v);

  function show(parts: Tok[], s: number, e: number, extra: string) {
    const trm = mul(tm, ctm);
    const step = font?.bytes ?? 1;
    // Each element of the new TJ array: kept bytes, or a move in thousandths of the font size.
    const out: (number[] | number)[] = [];
    let cur: number[] = [];
    let adv = 0;
    let hit = false;
    const flush = () => {
      if (cur.length) out.push(cur);
      cur = [];
    };
    for (const part of parts) {
      if (part.t === "num") {
        adv -= (part.v / 1000) * ts.tfs * ts.th;
        flush();
        out.push(part.v);
        continue;
      }
      if (part.t !== "str") continue;
      const b = part.v;
      for (let k = 0; k + step - 1 < b.length; k += step) {
        const code = step === 2 ? (b[k] << 8) | b[k + 1] : b[k];
        const w = font?.width(code);
        const space = step === 1 && code === 32 ? ts.tw : 0;
        const gw = (((w ?? 500) / 1000) * ts.tfs + ts.tc + space) * ts.th;
        const ink = ((w ?? 500) / 1000) * ts.tfs * ts.th;
        const box = inPage(trm, [
          [adv, ts.trise - ts.tfs * 0.22],
          [adv + ink, ts.trise - ts.tfs * 0.22],
          [adv, ts.trise + ts.tfs * 0.9],
          [adv + ink, ts.trise + ts.tfs * 0.9],
        ]);
        const unseen = tr === 3;
        if (unseen) invisible++;
        // An invisible character whose width is unknown stays: taking it out would move what follows.
        if (covers(box) || (opts.invisible && unseen && w != null)) {
          // Without the glyph's width the rest of the line cannot be kept in place.
          if (w == null) raster = raster ?? "text";
          hit = true;
          glyphCount++;
          flush();
          // The same move the character made, so what follows stays put.
          out.push(ts.tfs ? -(gw / ts.th / ts.tfs) * 1000 : 0);
        } else {
          for (let j = 0; j < step; j++) cur.push(b[k + j]);
        }
        adv += gw;
      }
    }
    flush();
    if (hit) {
      const arr = out.map((x) => (typeof x === "number" ? fmt(x) : hexStr(x))).join(" ");
      edits.push({ s, e, rep: `${extra} [${arr}] TJ`.trim() });
    }
    tm = mul([1, 0, 0, 1, adv, 0], tm);
  }

  for (;;) {
    const tk = lx.next();
    if (!tk) break;
    if (tk.t !== "op") {
      if (opStart < 0) opStart = tk.s;
      operands.push(tk);
      continue;
    }
    const s = opStart < 0 ? tk.s : opStart;
    const e = tk.e;
    const n = nums();
    switch (tk.v) {
      case "q":
        gstack.push({ ctm, tr });
        break;
      case "Q": {
        const g = gstack.pop();
        if (g) ({ ctm, tr } = g);
        break;
      }
      case "Tr":
        tr = n[0] ?? 0;
        break;
      case "cm":
        if (n.length === 6) ctm = mul(n as Matrix, ctm);
        break;
      case "BT":
        tm = tlm = IDENTITY;
        break;
      case "Tf": {
        const name = operands.find((o) => o.t === "name") as { v: string } | undefined;
        if (name) font = fonts(name.v);
        if (n.length) ts.tfs = n[n.length - 1];
        break;
      }
      case "Tc":
        ts.tc = n[0] ?? 0;
        break;
      case "Tw":
        ts.tw = n[0] ?? 0;
        break;
      case "Tz":
        ts.th = (n[0] ?? 100) / 100;
        break;
      case "TL":
        ts.tl = n[0] ?? 0;
        break;
      case "Ts":
        ts.trise = n[0] ?? 0;
        break;
      case "Td":
        tlm = mul([1, 0, 0, 1, n[0] ?? 0, n[1] ?? 0], tlm);
        tm = tlm;
        break;
      case "TD":
        ts.tl = -(n[1] ?? 0);
        tlm = mul([1, 0, 0, 1, n[0] ?? 0, n[1] ?? 0], tlm);
        tm = tlm;
        break;
      case "Tm":
        if (n.length === 6) tm = tlm = n as Matrix;
        break;
      case "T*":
        tlm = mul([1, 0, 0, 1, 0, -ts.tl], tlm);
        tm = tlm;
        break;
      case "Tj":
        show(operands.filter((o) => o.t === "str"), s, e, "");
        break;
      case "TJ": {
        const arr = operands.find((o) => o.t === "arr") as { v: Tok[] } | undefined;
        show(arr?.v ?? [], s, e, "");
        break;
      }
      case "'":
        tlm = mul([1, 0, 0, 1, 0, -ts.tl], tlm);
        tm = tlm;
        show(operands.filter((o) => o.t === "str"), s, e, "T*");
        break;
      case '"':
        ts.tw = n[0] ?? ts.tw;
        ts.tc = n[1] ?? ts.tc;
        tlm = mul([1, 0, 0, 1, 0, -ts.tl], tlm);
        tm = tlm;
        show(operands.filter((o) => o.t === "str"), s, e, `${fmt(n[0] ?? 0)} Tw ${fmt(n[1] ?? 0)} Tc T*`);
        break;

      /* Drawings */
      case "m":
      case "l":
        if (!path.length) pathM = ctm;
        if (n.length >= 2) path.push([n[0], n[1]]);
        break;
      case "c":
        if (!path.length) pathM = ctm;
        for (let i = 0; i + 1 < n.length; i += 2) path.push([n[i], n[i + 1]]);
        break;
      case "v":
      case "y":
        if (!path.length) pathM = ctm;
        for (let i = 0; i + 1 < n.length; i += 2) path.push([n[i], n[i + 1]]);
        break;
      case "re":
        if (!path.length) pathM = ctm;
        if (n.length === 4) path.push([n[0], n[1]], [n[0] + n[2], n[1]], [n[0], n[1] + n[3]], [n[0] + n[2], n[1] + n[3]]);
        break;
      case "S":
      case "s":
      case "f":
      case "F":
      case "f*":
      case "B":
      case "B*":
      case "b":
      case "b*":
        // A drawing wholly under an area is taken out; one that only crosses it stays (the box covers that part).
        if (path.length && within(inPage(pathM, path))) {
          edits.push({ s: tk.s, e: tk.e, rep: "n" });
          pathCount++;
        }
        path = [];
        break;
      case "n":
        path = [];
        break;

      /* Pictures and form objects */
      case "Do": {
        const name = operands.find((o) => o.t === "name") as { v: string } | undefined;
        const x = name ? xobjects(name.v) : null;
        if (x?.kind === "image") {
          if (touches(inPage(ctm, [[0, 0], [1, 0], [0, 1], [1, 1]]))) raster = "image";
        } else if (x?.kind === "form") {
          const [a, b, c, d] = x.bbox;
          if (touches(inPage(mul(x.matrix, ctm), [[a, b], [c, b], [a, d], [c, d]]))) raster = raster === "image" ? raster : "form";
        }
        break;
      }
      case "ID":
        if (touches(inPage(ctm, [[0, 0], [1, 0], [0, 1], [1, 1]]))) raster = "image";
        lx.skipInlineImage();
        break;

      /* Marked content can carry the words it shows (ActualText, Alt): its properties go. */
      case "BDC": {
        const tag = operands.find((o) => o.t === "name") as { v: string } | undefined;
        // Layers (/OC) carry no words, and losing the link would show a hidden layer.
        if (zones.length && tag?.v !== "OC") edits.push({ s, e, rep: `${encodeName(tag?.v ?? "Span")} BMC` });
        break;
      }
    }
    operands = [];
    opStart = -1;
  }

  if (!edits.length) return { bytes, changed: false, glyphs: 0, paths: 0, raster, invisible };
  edits.sort((a, b) => a.s - b.s);
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  let at = 0;
  for (const ed of edits) {
    if (ed.s < at) continue;
    parts.push(bytes.subarray(at, ed.s), enc.encode(` ${ed.rep} `));
    at = ed.e;
  }
  parts.push(bytes.subarray(at));
  const out = new Uint8Array(parts.reduce((k, p) => k + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return { bytes: out, changed: true, glyphs: glyphCount, paths: pathCount, raster, invisible };
}

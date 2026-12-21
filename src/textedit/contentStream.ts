/**
 * A small reader for PDF page content streams: enough to know where every piece of text is
 * drawn (position, font, size, colour) and to rewrite the stream without some of it.
 *
 * Everything else in the stream is kept byte for byte: removed text is replaced by an
 * operator that moves the pen by the same distance, so nothing after it shifts.
 */

export type Matrix = [number, number, number, number, number, number];

export const mul = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[1] * n[2],
  m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2],
  m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4],
  m[4] * n[1] + m[5] * n[3] + n[5],
];
export const apply = (m: Matrix, x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/* ---------------- Tokenizer ---------------- */

export type Tok =
  | { t: "num"; v: number; s: number; e: number }
  | { t: "name"; v: string; s: number; e: number }
  | { t: "str"; v: Uint8Array; s: number; e: number }
  | { t: "arr"; v: Tok[]; s: number; e: number }
  | { t: "dict"; s: number; e: number }
  | { t: "op"; v: string; s: number; e: number };

const WS = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set([40, 41, 60, 62, 91, 93, 123, 125, 47, 37]);

export class Lexer {
  i = 0;
  constructor(public b: Uint8Array) {}

  skipWs() {
    const b = this.b;
    while (this.i < b.length) {
      const c = b[this.i];
      if (WS.has(c)) this.i++;
      else if (c === 37) {
        while (this.i < b.length && b[this.i] !== 10 && b[this.i] !== 13) this.i++;
      } else break;
    }
  }

  next(): Tok | null {
    this.skipWs();
    const b = this.b;
    if (this.i >= b.length) return null;
    const s = this.i;
    const c = b[s];
    if (c === 40) return { t: "str", v: this.literal(), s, e: this.i };
    if (c === 60 && b[s + 1] === 60) {
      this.skipDict();
      return { t: "dict", s, e: this.i };
    }
    if (c === 60) return { t: "str", v: this.hex(), s, e: this.i };
    if (c === 91) {
      this.i++;
      const items: Tok[] = [];
      for (;;) {
        this.skipWs();
        if (this.i >= b.length) break;
        if (b[this.i] === 93) {
          this.i++;
          break;
        }
        const tk = this.next();
        if (!tk) break;
        items.push(tk);
      }
      return { t: "arr", v: items, s, e: this.i };
    }
    if (c === 47) {
      this.i++;
      while (this.i < b.length && !WS.has(b[this.i]) && !DELIM.has(b[this.i])) this.i++;
      return { t: "name", v: decodeName(b.subarray(s + 1, this.i)), s, e: this.i };
    }
    if (c === 93 || c === 41 || c === 62 || c === 123 || c === 125) {
      this.i++;
      return this.next();
    }
    while (this.i < b.length && !WS.has(b[this.i]) && !DELIM.has(b[this.i])) this.i++;
    if (this.i === s) this.i++;
    const word = latin1(b.subarray(s, this.i));
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) return { t: "num", v: parseFloat(word), s, e: this.i };
    if (word === "true" || word === "false" || word === "null") return { t: "op", v: word, s, e: this.i };
    return { t: "op", v: word, s, e: this.i };
  }

  literal() {
    const b = this.b;
    const out: number[] = [];
    let depth = 0;
    this.i++;
    while (this.i < b.length) {
      const c = b[this.i++];
      if (c === 92) {
        const n = b[this.i++];
        if (n === 110) out.push(10);
        else if (n === 114) out.push(13);
        else if (n === 116) out.push(9);
        else if (n === 98) out.push(8);
        else if (n === 102) out.push(12);
        else if (n === 13) {
          if (b[this.i] === 10) this.i++;
        } else if (n === 10) {
          /* line continuation */
        } else if (n >= 48 && n <= 55) {
          let v = n - 48;
          for (let k = 0; k < 2 && b[this.i] >= 48 && b[this.i] <= 55; k++) v = v * 8 + (b[this.i++] - 48);
          out.push(v & 255);
        } else out.push(n);
      } else if (c === 40) {
        depth++;
        out.push(c);
      } else if (c === 41) {
        if (depth === 0) break;
        depth--;
        out.push(c);
      } else out.push(c);
    }
    return Uint8Array.from(out);
  }

  hex() {
    const b = this.b;
    this.i++;
    let digits = "";
    while (this.i < b.length && b[this.i] !== 62) {
      const ch = String.fromCharCode(b[this.i++]);
      if (/[0-9a-fA-F]/.test(ch)) digits += ch;
    }
    this.i++;
    if (digits.length % 2) digits += "0";
    const out = new Uint8Array(digits.length / 2);
    for (let k = 0; k < out.length; k++) out[k] = parseInt(digits.substr(k * 2, 2), 16);
    return out;
  }

  skipDict() {
    const b = this.b;
    let depth = 0;
    while (this.i < b.length) {
      if (b[this.i] === 60 && b[this.i + 1] === 60) {
        depth++;
        this.i += 2;
      } else if (b[this.i] === 62 && b[this.i + 1] === 62) {
        depth--;
        this.i += 2;
        if (depth === 0) return;
      } else if (b[this.i] === 40) this.literal();
      else this.i++;
    }
  }

  /** After the ID operator of an inline image: skip its binary data up to EI. */
  skipInlineImage() {
    const b = this.b;
    this.i++;
    while (this.i < b.length) {
      if (b[this.i] === 69 && b[this.i + 1] === 73 && WS.has(b[this.i - 1]) && (this.i + 2 >= b.length || WS.has(b[this.i + 2]))) {
        this.i += 2;
        return;
      }
      this.i++;
    }
  }
}

export function latin1(b: Uint8Array) {
  let s = "";
  for (const c of b) s += String.fromCharCode(c);
  return s;
}

function decodeName(b: Uint8Array) {
  return latin1(b).replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

/* ---------------- Fonts ---------------- */

export type FontInfo = {
  baseFont: string;
  /** 1 for simple fonts, 2 for Identity-encoded composite fonts. */
  bytes: 1 | 2;
  /** Glyph width in thousandths of an em, or null if it cannot be known. */
  width: (code: number) => number | null;
};

/* ---------------- Interpreter ---------------- */

export type ShowOp = {
  /** Byte range of the operator and its operands. */
  s: number;
  e: number;
  op: string;
  /** Baseline start and end in user space. */
  x0: number;
  x1: number;
  y: number;
  /** Baseline end y in user space (differs from y when the text is turned). */
  y1: number;
  /** Font size in user space units. */
  size: number;
  /** True when the text runs left to right, without rotation or skew. */
  upright: boolean;
  baseFont: string;
  fill: string;
  /** How far the operator moves the pen, as a TJ adjustment, or null if the widths are unknown. */
  tjAdvance: number | null;
  render: number;
  /** Operands that must survive for ' and ". */
  extra: string;
};

type GState = { ctm: Matrix; fill: string; fillSpace: string };
type TState = { tc: number; tw: number; th: number; tl: number; tfs: number; trise: number; tr: number; font: string };

function rgbHex(r: number, g: number, b: number) {
  const h = (v: number) =>
    Math.round(Math.max(0, Math.min(1, v)) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${h(r)}${h(g)}${h(b)}`;
}

function colorFrom(space: string, nums: number[]) {
  if (nums.length === 1 || space === "DeviceGray" || space === "CalGray") return rgbHex(nums[0], nums[0], nums[0]);
  if (nums.length === 4 || space === "DeviceCMYK") {
    const [c, m, y, k] = nums;
    return rgbHex((1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k));
  }
  if (nums.length >= 3) return rgbHex(nums[0], nums[1], nums[2]);
  return "#000000";
}

export function readContent(bytes: Uint8Array, fonts: (res: string) => FontInfo | null): ShowOp[] {
  const lx = new Lexer(bytes);
  const out: ShowOp[] = [];
  const gstack: GState[] = [];
  let gs: GState = { ctm: IDENTITY, fill: "#000000", fillSpace: "DeviceGray" };
  const ts: TState = { tc: 0, tw: 0, th: 1, tl: 0, tfs: 12, trise: 0, tr: 0, font: "" };
  let tm: Matrix = IDENTITY;
  let tlm: Matrix = IDENTITY;
  let font: FontInfo | null = null;
  let operands: Tok[] = [];
  let opStart = -1;

  const nums = () => operands.filter((o) => o.t === "num").map((o) => (o as { v: number }).v);

  function show(strings: Tok[], op: string, s: number, e: number, extra: string) {
    const trm = mul(tm, gs.ctm);
    const [x0, y] = apply(trm, 0, ts.trise);
    const sizeVec = Math.hypot(trm[2], trm[3]) * ts.tfs;
    let adv = 0;
    let known = !!font;
    for (const part of strings) {
      if (part.t === "num") {
        adv -= (part.v / 1000) * ts.tfs * ts.th;
        continue;
      }
      if (part.t !== "str") continue;
      const b = part.v;
      const step = font?.bytes ?? 1;
      for (let k = 0; k + step - 1 < b.length; k += step) {
        const code = step === 2 ? (b[k] << 8) | b[k + 1] : b[k];
        const w = font?.width(code);
        if (w == null) known = false;
        const space = step === 1 && code === 32 ? ts.tw : 0;
        adv += (((w ?? 500) / 1000) * ts.tfs + ts.tc + space) * ts.th;
      }
    }
    const [x1, y1] = apply(mul([1, 0, 0, 1, adv, 0], trm), 0, ts.trise);
    out.push({
      s,
      e,
      op,
      x0,
      x1,
      y,
      y1,
      size: sizeVec,
      upright: Math.abs(trm[1]) < 1e-3 && Math.abs(trm[2]) < 1e-3 && trm[0] > 0 && trm[3] > 0,
      baseFont: font?.baseFont ?? "",
      fill: gs.fill,
      tjAdvance: known && ts.tfs ? -(adv / ts.th / ts.tfs) * 1000 : null,
      render: ts.tr,
      extra,
    });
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
        gstack.push({ ...gs });
        break;
      case "Q":
        gs = gstack.pop() ?? gs;
        break;
      case "cm":
        if (n.length === 6) gs = { ...gs, ctm: mul(n as Matrix, gs.ctm) };
        break;
      case "BT":
        tm = tlm = IDENTITY;
        break;
      case "Tf": {
        const name = operands.find((o) => o.t === "name") as { v: string } | undefined;
        if (name) {
          ts.font = name.v;
          font = fonts(name.v);
        }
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
      case "Tr":
        ts.tr = n[0] ?? 0;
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
        show(operands.filter((o) => o.t === "str"), "Tj", s, e, "");
        break;
      case "TJ": {
        const arr = operands.find((o) => o.t === "arr") as { v: Tok[] } | undefined;
        show(arr?.v ?? [], "TJ", s, e, "");
        break;
      }
      case "'":
        tlm = mul([1, 0, 0, 1, 0, -ts.tl], tlm);
        tm = tlm;
        show(operands.filter((o) => o.t === "str"), "'", s, e, "T*");
        break;
      case '"':
        ts.tw = n[0] ?? ts.tw;
        ts.tc = n[1] ?? ts.tc;
        tlm = mul([1, 0, 0, 1, 0, -ts.tl], tlm);
        tm = tlm;
        show(operands.filter((o) => o.t === "str"), '"', s, e, `${n[0] ?? 0} Tw ${n[1] ?? 0} Tc T*`);
        break;
      case "g":
        gs = { ...gs, fillSpace: "DeviceGray", fill: colorFrom("DeviceGray", n) };
        break;
      case "rg":
        gs = { ...gs, fillSpace: "DeviceRGB", fill: colorFrom("DeviceRGB", n) };
        break;
      case "k":
        gs = { ...gs, fillSpace: "DeviceCMYK", fill: colorFrom("DeviceCMYK", n) };
        break;
      case "cs": {
        const name = operands.find((o) => o.t === "name") as { v: string } | undefined;
        gs = { ...gs, fillSpace: name?.v ?? "DeviceRGB", fill: "#000000" };
        break;
      }
      case "sc":
      case "scn":
        if (n.length) gs = { ...gs, fill: colorFrom(gs.fillSpace, n) };
        break;
      case "ID":
        lx.skipInlineImage();
        break;
    }
    operands = [];
    opStart = -1;
  }
  return out;
}

const fmt = (v: number) => (Math.abs(v) < 1e-6 ? "0" : String(Math.round(v * 1000) / 1000));

/**
 * Rewrites the stream without the given text operators. Each one becomes an empty move of the same
 * length, so text drawn after it in the same block stays where it was. When the glyph widths are
 * unknown, the text is kept but made invisible (render mode 3), the only safe choice left.
 */
export function removeShows(bytes: Uint8Array, ops: ShowOp[]) {
  const sorted = [...ops].sort((a, b) => a.s - b.s);
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  let at = 0;
  for (const op of sorted) {
    if (op.s < at) continue;
    parts.push(bytes.subarray(at, op.s));
    let rep: string;
    if (op.tjAdvance != null) rep = `${op.extra} [${fmt(op.tjAdvance)}] TJ`.trim();
    else rep = `3 Tr ${latin1(bytes.subarray(op.s, op.e))} ${op.render} Tr`;
    parts.push(enc.encode(` ${rep} `));
    at = op.e;
  }
  parts.push(bytes.subarray(at));
  const len = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

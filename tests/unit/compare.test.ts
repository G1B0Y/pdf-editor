import { describe, expect, it } from "vitest";
import { compareWords, diffKeys, sideText, type Word } from "../../src/compare/diff";
import { compareDocs, closeComparison, tally } from "../../src/compare/compare";
import { looksDifferent, overlay } from "../../src/compare/overlay";
import { fixture } from "./helpers";

/** Rebuilds both lists from the runs, and counts the edits. */
function check(a: string[], b: string[]) {
  const ops = diffKeys(a, b);
  expect(ops).not.toBeNull();
  const outA: string[] = [];
  const outB: string[] = [];
  let edits = 0;
  for (const o of ops!) {
    if (o.kind !== "same") edits += o.n;
    else expect(a.slice(o.a, o.a + o.n)).toEqual(b.slice(o.b, o.b + o.n));
    if (o.kind !== "ins") outA.push(...a.slice(o.a, o.a + o.n));
    if (o.kind !== "del") outB.push(...b.slice(o.b, o.b + o.n));
  }
  expect(outA).toEqual(a);
  expect(outB).toEqual(b);
  return edits;
}

function lcs(a: string[], b: string[]) {
  const dp = Array.from({ length: a.length + 1 }, () => Array.from({ length: b.length + 1 }, () => 0));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
  return dp[a.length][b.length];
}

const words = (text: string, page = 0): Word[] => text.split(" ").map((t, i) => ({ text: t, key: t, page, from: i * 10, to: i * 10 + t.length - 1 }));

describe("diff", () => {
  it("finds the fewest edits, whatever the lists", () => {
    let seed = 7;
    const r = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let t = 0; t < 2000; t++) {
      const a = Array.from({ length: Math.floor(r() * 14) }, () => "abcd"[Math.floor(r() * 4)]);
      const b = Array.from({ length: Math.floor(r() * 14) }, () => "abcd"[Math.floor(r() * 4)]);
      expect(check(a, b)).toBe(a.length + b.length - 2 * lcs(a, b));
    }
    expect(check([], [])).toBe(0);
    expect(check(["a"], [])).toBe(1);
  });

  it("gives up past its limit, and documents that differ that much are compared page by page", () => {
    const a = Array.from({ length: 600 }, (_, i) => `a${i}`);
    const b = Array.from({ length: 600 }, (_, i) => `b${i}`);
    expect(diffKeys(a, b, 100)).toBeNull();
    // Long and completely different: every word is a change, and nothing breaks.
    const long = (list: string[]) => [0, 1, 2, 3].flatMap((n) => list.map((t, i) => ({ text: t, key: `${t}.${n}`, page: n * 2 + Math.floor(i / 300), from: i, to: i })));
    const changes = compareWords(long(a), long(b));
    expect(changes.reduce((n, c) => n + c.a.words.length, 0)).toBe(2400);
    expect(changes.reduce((n, c) => n + c.b.words.length, 0)).toBe(2400);
  });

  it("tells added, removed and changed words apart", () => {
    const changes = compareWords(words("el plazo es de doce meses y la renta"), words("el plazo es de seis meses y la renta mensual"));
    expect(changes.map((c) => [c.kind, sideText(c.a), sideText(c.b)])).toEqual([
      ["changed", "doce", "seis"],
      ["added", "", "mensual"],
    ]);
    // A change with no words on one side sits where the words around it are.
    expect(changes[1].a.page).toBe(0);
    expect(tally(changes)).toEqual({ added: 1, removed: 0, changed: 1 });
  });

  it("sees a paragraph that moved to the next page as the same text", () => {
    const a = [...words("uno dos tres", 0), ...words("cuatro cinco", 1)];
    const b = [...words("uno dos", 0), ...words("tres cuatro cinco", 1)];
    expect(compareWords(a, b)).toEqual([]);
  });
});

describe("compareDocs", () => {
  it("finds what changed between two versions of a contract, with where it is on each page", async () => {
    const c = await compareDocs({ bytes: fixture("contrato-v1.pdf"), name: "v1" }, { bytes: fixture("contrato-v2.pdf"), name: "v2" });
    expect(c.changes.map((x) => [x.kind, sideText(x.a), sideText(x.b)])).toEqual([
      ["changed", "doce", "seis"],
      ["removed", "Cuarta. Se entrega una garantia de dos meses de renta.", ""],
      ["added", "", "Sexta. Se permiten mascotas pequenas con aviso previo."],
    ]);
    // "doce" is marked on the first page of v1, "seis" on that of v2, where the words are.
    const [doce] = c.marksA[0].filter((m) => m.change === 0);
    const [seis] = c.marksB[0].filter((m) => m.change === 0);
    expect(doce.rects).toHaveLength(1);
    expect(doce.rects[0].x).toBeGreaterThan(150);
    expect(doce.rects[0].x).toBeLessThan(300);
    expect(doce.rects[0].y).toBeGreaterThan(842 - 760);
    expect(Math.abs(seis.rects[0].x - doce.rects[0].x)).toBeLessThan(5);
    // The removed clause is a line on v1 only; the added one, a line on v2 only.
    expect(c.marksA[0].some((m) => m.change === 1)).toBe(true);
    expect(c.marksB[0].some((m) => m.change === 1)).toBe(false);
    expect(c.marksB[0].some((m) => m.change === 2)).toBe(true);
    // The plan's page has the same text in both.
    expect(c.marksA[1]).toEqual([]);
    expect(c.marksB[1]).toEqual([]);
    closeComparison(c);
  });

  it("finds nothing between a document and itself", async () => {
    const c = await compareDocs({ bytes: fixture("contrato-alquiler.pdf"), name: "a" }, { bytes: fixture("contrato-alquiler.pdf"), name: "b" });
    expect(c.changes).toEqual([]);
    expect(c.a.words).toBeGreaterThan(20);
    closeComparison(c);
  });
});

describe("overlay", () => {
  const px = (...v: number[][]) => new Uint8ClampedArray(v.flatMap((c) => [...c, 255]));
  const white = [255, 255, 255];
  const black = [0, 0, 0];

  it("shows shared ink in grey, what only the first has in red, what only the second has in green", () => {
    const a = px(white, black, black, white);
    const b = px(white, black, white, black);
    const out = new Uint8ClampedArray(16);
    const r = overlay(a, b, out);
    expect(r).toEqual({ differ: 2, inked: 3 });
    expect(Array.from(out.slice(0, 3))).toEqual([255, 255, 255]);
    const grey = Array.from(out.slice(4, 7));
    expect(grey[0]).toBe(grey[1]);
    expect(grey[0]).toBeLessThan(200);
    const [r1, g1] = out.slice(8, 11);
    expect(r1).toBeGreaterThan(g1);
    const [r2, g2] = out.slice(12, 15);
    expect(g2).toBeGreaterThan(r2);
  });

  it("counts transparent as paper, and a speck as no difference", () => {
    const a = new Uint8ClampedArray([0, 0, 0, 0]);
    const b = px(white);
    expect(overlay(a, b, new Uint8ClampedArray(4))).toEqual({ differ: 0, inked: 0 });
    expect(looksDifferent({ differ: 10, inked: 50_000 })).toBe(false);
    expect(looksDifferent({ differ: 900, inked: 50_000 })).toBe(true);
  });
});

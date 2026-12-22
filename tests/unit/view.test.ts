import { describe, expect, it } from "vitest";
import { glyphsFromLines, rangeText, type Measure } from "../../src/annotations/highlightText";
import { phrases, sortVoices } from "../../src/view/readAloud";
import { keyStep, stepFor } from "../../src/view/Presentation";
import { spreadSide } from "../../src/components/Desk";
import { fixture, loadDoc } from "./helpers";
import { pageGlyphs } from "../../src/annotations/highlightText";

const even: Measure = (text) => [...text].map(() => 1);
/** Lines of text, one under another, 12 points apart. */
const lines = (...texts: string[]) =>
  glyphsFromLines(
    texts.map((text, i) => ({ id: `l${i}`, text, x0: 50, x1: 50 + text.length * 6, y: 100 + i * 14, size: 10 })),
    even,
  );

describe("leer en voz alta", () => {
  it("una frase por oración, y cada una marca sus propias letras", () => {
    const g = lines("El contrato dura un año. ¿Se puede", "renovar? Sí, por escrito.");
    const p = phrases(g);
    expect(p.map((x) => x.text)).toEqual(["El contrato dura un año.", "¿Se puede renovar?", "Sí, por escrito."]);
    for (const x of p) expect(rangeText(g, x.from, x.to).replace(/\s+/g, " ")).toBe(x.text);
  });

  it("une la palabra partida con guion al final de la línea", () => {
    const p = phrases(lines("Las partes firman el contra-", "to hoy."));
    expect(p.map((x) => x.text)).toEqual(["Las partes firman el contrato hoy."]);
  });

  it("no corta en abreviaturas ni iniciales", () => {
    const p = phrases(lines("Firma el Sr. Pérez y J. Soto. Listo."));
    expect(p.map((x) => x.text)).toEqual(["Firma el Sr. Pérez y J. Soto.", "Listo."]);
  });

  it("parte lo que es demasiado largo en una pausa", () => {
    const words = Array.from({ length: 60 }, (_, i) => `palabra${i}${i === 20 ? "," : ""}`);
    const p = phrases(lines(words.join(" ")));
    expect(p.length).toBeGreaterThan(1);
    expect(p[0].text.endsWith("palabra20,")).toBe(true);
    for (const x of p) expect(x.text.length).toBeLessThanOrEqual(240);
    expect(p.map((x) => x.text).join(" ")).toBe(words.join(" "));
  });

  it("un título va solo aunque no termine en punto", () => {
    const g = [
      ...glyphsFromLines([{ id: "t", text: "Contrato", x0: 50, x1: 150, y: 60, size: 20 }], even),
      ...lines("Primera. Todo bien."),
    ];
    expect(phrases(g).map((x) => x.text)).toEqual(["Contrato", "Primera.", "Todo bien."]);
  });

  it("sin letras no hay nada que leer", () => {
    expect(phrases(lines("—  ·  —"))).toEqual([]);
    expect(phrases([])).toEqual([]);
  });

  it("lee las páginas reales en orden", async () => {
    const doc = await loadDoc(fixture("contrato-v1.pdf"), "contrato-v1.pdf");
    const p = phrases(await pageGlyphs(doc.id, doc.proxy, 0));
    expect(p.length).toBeGreaterThan(3);
    expect(p.some((x) => x.text.includes("doce"))).toBe(true);
  });

  it("las voces del idioma del lector van primero", () => {
    const v = sortVoices(
      [
        { name: "Zira", lang: "en-US" },
        { name: "Paulina", lang: "es-MX" },
        { name: "Jorge", lang: "es-ES" },
        { name: "Amélie", lang: "fr-CA" },
      ],
      "es-MX",
    );
    expect(v.map((x) => x.name)).toEqual(["Paulina", "Jorge", "Amélie", "Zira"]);
  });
});

describe("presentación y vistas", () => {
  it("las teclas pasan de página sin salirse", () => {
    expect(keyStep("ArrowRight", false, 0, 3)).toBe(1);
    expect(keyStep(" ", false, 2, 3)).toBe(2);
    expect(keyStep(" ", true, 2, 3)).toBe(1);
    expect(keyStep("PageUp", false, 0, 3)).toBe(0);
    expect(keyStep("End", false, 0, 3)).toBe(2);
    expect(keyStep("Home", false, 2, 3)).toBe(0);
    expect(keyStep("a", false, 1, 3)).toBeNull();
  });

  it("tocar el tercio izquierdo vuelve, el resto avanza", () => {
    expect(stepFor(100, 900)).toBe(-1);
    expect(stepFor(500, 900)).toBe(1);
  });

  it("a dos páginas, la portada va sola a la derecha", () => {
    expect([0, 1, 2, 3].map((i) => spreadSide("spread", i))).toEqual(["left", "right", "left", "right"]);
    expect([0, 1, 2, 3].map((i) => spreadSide("cover", i))).toEqual(["right", "left", "right", "left"]);
    expect(spreadSide("single", 0)).toBeNull();
  });
});

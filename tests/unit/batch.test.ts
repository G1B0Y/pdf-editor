import { describe, expect, it } from "vitest";
import { unzipSync } from "fflate";
import { PDFDocument } from "pdf-lib";
import { batchNames, batchZip, hasSteps, NO_STEPS, runBatch, type BatchFile } from "../../src/batch/batch";
import { DEFAULT_BATES, DEFAULT_WATERMARK } from "../../src/pages/types";
import { openPdf } from "../../src/lib/pdf";
import { fixture, pageTexts } from "./helpers";

const file = (name: string): BatchFile => ({ name, bytes: fixture(name) });

describe("varios PDF a la vez", () => {
  it("cada archivo recibe los pasos; los números Bates siguen de uno al siguiente", async () => {
    const seen: number[] = [];
    const out = await runBatch([file("anexo.pdf"), file("carta.pdf"), file("rotado.pdf")], { ...NO_STEPS, watermark: { ...DEFAULT_WATERMARK, text: "COPIA" }, numbers: true, bates: { ...DEFAULT_BATES, prefix: "EXP-", start: 7, digits: 4 } }, { onFile: (i) => seen.push(i) });
    expect(seen).toEqual([0, 1, 2]);
    expect(out.map((r) => r.ok)).toEqual([true, true, true]);
    const [a, b, c] = out as Extract<(typeof out)[number], { ok: true }>[];
    expect([a.pages, b.pages, c.pages]).toEqual([3, 1, 2]);
    expect([a.range, b.range, c.range]).toEqual([
      [7, 9],
      [10, 10],
      [11, 12],
    ]);
    const ta = await pageTexts(a.bytes);
    expect(ta[0]).toContain("EXP-0007");
    expect(ta[2]).toContain("EXP-0009");
    expect(ta[0]).toContain("COPIA");
    expect(ta[1]).toContain("2 de 3");
    expect((await pageTexts(b.bytes))[0]).toContain("EXP-0010");
    expect((await pageTexts(c.bytes))[1]).toContain("EXP-0012");
    // The rotated page keeps its rotation.
    expect((await PDFDocument.load(c.bytes)).getPage(0).getRotation().angle).toBe(90);
  });

  it("un archivo que no se puede leer se dice y los demás siguen", async () => {
    const out = await runBatch([file("falso.pdf"), file("con-clave.pdf"), file("carta.pdf")], { ...NO_STEPS, numbers: true });
    expect(out.map((r) => r.ok)).toEqual([false, false, true]);
    expect(out[0]).toMatchObject({ error: "No se pudo leer: no es un PDF o está dañado." });
    expect(out[1]).toMatchObject({ error: expect.stringContaining("Pide contraseña") });
  });

  it("con contraseña, cada uno la pide al abrirlo; sin datos ocultos, tampoco sus propiedades", async () => {
    const out = await runBatch([file("carta.pdf")], { ...NO_STEPS, password: "lote-2026", cleanup: true, pdfa: true });
    const r = out[0];
    if (!r.ok) throw new Error(r.error);
    await expect(openPdf(r.bytes)).rejects.toMatchObject({ kind: "password" });
    const { proxy } = await openPdf(r.bytes, "lote-2026");
    expect(proxy.numPages).toBe(1);
    await proxy.loadingTask.destroy();
  });

  it("aplanar hace parte de la página las anotaciones del archivo", async () => {
    const out = await runBatch([file("comentado.pdf")], { ...NO_STEPS, flatten: true });
    const r = out[0];
    if (!r.ok) throw new Error(r.error);
    const doc = await PDFDocument.load(r.bytes);
    expect(doc.getPage(0).node.Annots()?.size() ?? 0).toBe(0);
    expect((await pageTexts(r.bytes))[0]).toContain("OK del abogado");
  });

  it("los nombres no se repiten, y el ZIP lleva solo lo que salió bien", async () => {
    const ok = (name: string) => ({ name, ok: true as const, bytes: new Uint8Array([37, 80, 68, 70]), pages: 1, before: 1, after: 4 });
    const list = [ok("Informe.pdf"), ok("informe.PDF"), { name: "x.pdf", ok: false as const, error: "no" }, ok("a/b:c.pdf")];
    expect(batchNames(list)).toEqual(["Informe.pdf", "informe (2).pdf", "x.pdf", "a_b_c.pdf"]);
    expect(Object.keys(unzipSync(batchZip(list)))).toEqual(["Informe.pdf", "informe (2).pdf", "a_b_c.pdf"]);
    expect(hasSteps(NO_STEPS)).toBe(false);
    expect(hasSteps({ ...NO_STEPS, watermark: { ...DEFAULT_WATERMARK, text: "  " } })).toBe(false);
    expect(hasSteps({ ...NO_STEPS, optimize: "light" })).toBe(true);
  });
});

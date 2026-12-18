import { describe, expect, it } from "vitest";
import { PDFCheckBox, PDFDocument, PDFDropdown, PDFOptionList, PDFRadioGroup, PDFTextField } from "pdf-lib";
import * as pdfjs from "pdfjs-dist";
import { buildPdf } from "../../src/lib/export";
import { fieldKey } from "../../src/forms/fields";
import { getTextLines } from "../../src/textedit/lines";
import type { PageRef, SourceDoc } from "../../src/store";
import type { Ann, TextAnn } from "../../src/annotations/types";
import { fixture, loadDoc, pageTexts } from "./helpers";

const refs = (doc: SourceDoc, rotation = 0): PageRef[] => doc.sizes.map((_, index) => ({ id: `${doc.id}-p${index}`, docId: doc.id, index, rotation }));

const writable = (name: string, password?: string) => loadDoc(fixture(name), name, password);

/** Renders every page's operators: pdf.js throws on content it cannot draw. */
async function drawsCleanly(bytes: Uint8Array) {
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  for (let i = 1; i <= doc.numPages; i++) {
    const ops = await (await doc.getPage(i)).getOperatorList();
    expect(ops.fnArray.length).toBeGreaterThan(0);
  }
  const n = doc.numPages;
  await doc.loadingTask.destroy();
  return n;
}

const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==";

function allKinds(pageId: string): Ann[] {
  const base = { pageId, color: "#c62828" };
  return [
    { ...base, id: `${pageId}-t`, kind: "text", x: 40, y: 40, w: 200, text: "Nota añadida: ñandú, «comillas», € y 😀 y 中文", font: "sans", size: 12, bold: true, italic: false },
    { ...base, id: `${pageId}-ts`, kind: "text", x: 40, y: 90, w: null, text: "Serif\ncursiva", font: "serif", size: 14, bold: false, italic: true },
    { ...base, id: `${pageId}-tm`, kind: "text", x: 40, y: 140, w: 120, text: "Mono con un texto largo que se parte", font: "mono", size: 10, bold: true, italic: true },
    { ...base, id: `${pageId}-tl`, kind: "text", x: 40, y: 200, w: null, text: "Local que falta", font: "local:Fuente Inexistente", size: 10, bold: false, italic: false },
    { ...base, id: `${pageId}-h`, kind: "highlight", x: 30, y: 30, w: 200, h: 20, color: "#ffe14d" },
    {
      ...base,
      id: `${pageId}-hl`,
      kind: "highlight",
      x: 30,
      y: 240,
      w: 200,
      h: 38,
      color: "#a6ef8f",
      rects: [
        { x: 30, y: 240, w: 200, h: 18 },
        { x: 30, y: 260, w: 90, h: 18 },
      ],
      text: "dos líneas de texto",
    },
    { ...base, id: `${pageId}-r`, kind: "rect", x: 300, y: 40, w: 100, h: 60, width: 2, fill: false },
    { ...base, id: `${pageId}-rf`, kind: "rect", x: 300, y: 120, w: 100, h: 60, width: 2, fill: true },
    { ...base, id: `${pageId}-e`, kind: "ellipse", x: 300, y: 200, w: 100, h: 60, width: 4, fill: false },
    { ...base, id: `${pageId}-a`, kind: "arrow", x1: 300, y1: 300, x2: 400, y2: 350, width: 2 },
    { ...base, id: `${pageId}-i`, kind: "ink", width: 2, paths: [[[50, 300], [60, 310], [80, 305], [90, 330]], [[100, 300]]] },
    { ...base, id: `${pageId}-img`, kind: "image", x: 50, y: 400, w: 40, h: 40, src: PNG, mime: "image/png" },
    { ...base, id: `${pageId}-u`, kind: "underline", x: 30, y: 460, w: 100, h: 18, rects: [{ x: 30, y: 460, w: 100, h: 18 }], text: "subrayado" },
    { ...base, id: `${pageId}-s`, kind: "strike", x: 30, y: 480, w: 18, h: 100, rects: [{ x: 30, y: 480, w: 18, h: 100 }], text: "tachado", dir: [0, 1] },
    { ...base, id: `${pageId}-st`, kind: "stamp", x: 200, y: 460, w: 140, h: 46, label: "Revisión ñ €", date: "18 dic 2026", color: "#1d4ed8" },
    { ...base, id: `${pageId}-n`, kind: "note", x: 400, y: 460, text: "Comentario: ñandú «sí» 😀", author: "Ana Pérez", date: "2026-12-18T15:04:05Z", color: "#f5c400", quote: "texto" },
  ] as Ann[];
}

describe("buildPdf", () => {
  it("merges files in the chosen order with the chosen rotations", async () => {
    const carta = await loadDoc(fixture("carta.pdf"), "carta.pdf");
    const rotado = await loadDoc(fixture("rotado.pdf"), "rotado.pdf");
    const apaisado = await loadDoc(fixture("apaisado.pdf"), "apaisado.pdf");
    const pages = [...refs(rotado), ...refs(carta, 90), ...refs(apaisado, 270)];
    pages.reverse();
    const { bytes } = await buildPdf(pages, { [carta.id]: carta, [rotado.id]: rotado, [apaisado.id]: apaisado });
    const out = await PDFDocument.load(bytes);
    expect(out.getPageCount()).toBe(4);
    // apaisado has its own 90°, plus 270 → 0; carta 0 + 90; rotado keeps 0 and 90.
    expect(out.getPages().map((p) => p.getRotation().angle)).toEqual([0, 90, 0, 90]);
    expect(out.getTitle()).toBe("apaisado");
    expect((await pageTexts(bytes))[1]).toContain("Estudio Contable Andino");
  });

  it("extracts a selection, the same page twice and pages out of order", async () => {
    const anexo = await loadDoc(fixture("anexo.pdf"));
    const [a, b, c] = refs(anexo);
    const { bytes } = await buildPdf([c, a, { ...a, id: "copy" }], { [anexo.id]: anexo });
    const texts = await pageTexts(bytes);
    const orig = await pageTexts(anexo.bytes);
    expect(texts).toEqual([orig[2], orig[0], orig[0]]);
    void b;
  });

  for (const [file, idx] of [["carta.pdf", 0], ["rotado.pdf", 0], ["rotado.pdf", 1], ["apaisado.pdf", 0]] as const) {
    it(`draws every kind of annotation on ${file} page ${idx + 1}`, async () => {
      const doc = await loadDoc(fixture(file), file);
      const page = refs(doc)[idx];
      const anns = allKinds(page.id);
      const res = await buildPdf([page], { [doc.id]: doc }, anns);
      expect(res.fontFallback).toBe(true); // the missing local font falls back to Sans
      expect(await drawsCleanly(res.bytes)).toBe(1);
      const [text] = await pageTexts(res.bytes);
      expect(text).toContain("Nota añadida: ñandú, «comillas», €");
      expect(text).toContain("Serif");
      expect(text).toContain("Local que falta");
      // Characters the font lacks become "?" instead of breaking the file.
      expect(text).toMatch(/\? y \?\?/);
    });
  }

  it("draws highlighted text as one multiplied box per line, not one box around them all", async () => {
    const doc = await loadDoc(fixture("carta.pdf"));
    const page = refs(doc)[0];
    const H = doc.sizes[0].height;
    const ann: Ann = {
      id: "hl", pageId: page.id, kind: "highlight", color: "#ffe14d", x: 60, y: 100, w: 300, h: 40,
      rects: [{ x: 60, y: 100, w: 300, h: 18 }, { x: 60, y: 122, w: 80, h: 18 }],
    };
    const { bytes } = await buildPdf([page], { [doc.id]: doc }, [ann]);
    const out = await PDFDocument.load(bytes);
    const { decodePDFRawStream, PDFRawStream, PDFArray } = await import("pdf-lib");
    const contents = out.getPage(0).node.Contents()!;
    const streams = contents instanceof PDFArray ? contents.asArray().map((r) => out.context.lookup(r)) : [contents];
    const ops = streams.map((x) => (x instanceof PDFRawStream ? new TextDecoder("latin1").decode(decodePDFRawStream(x).decode()) : "")).join("\n");
    expect(ops.match(/\/GS-\S+ gs\b/g)).toHaveLength(2); // pdf-lib names the blend states it adds GS-…
    // Each line's box where it is on screen, PDF origin at the bottom: 300 wide, then 80.
    // pdf-lib moves to each box's corner, then draws it from there.
    expect(ops).toContain(`1 0 0 1 60 ${H - 118} cm`);
    expect(ops).toContain(`1 0 0 1 60 ${H - 140} cm`);
    expect(ops).toMatch(/\b300 18 l\b[^]*\b80 18 l\b/);
    expect(await pageTexts(bytes)).toEqual(await pageTexts(doc.bytes)); // the text itself is untouched
  });

  it("writes notes as real PDF comments, with their text, author, date and icon", async () => {
    const doc = await loadDoc(fixture("carta.pdf"));
    const page = refs(doc)[0];
    const H = doc.sizes[0].height;
    const note: Ann = { id: "n", pageId: page.id, kind: "note", x: 100, y: 50, text: "Revisar «esto», ñandú", author: "Ana Pérez", date: "2026-12-18T15:04:05Z", color: "#2f80ed", quote: "una frase" };
    const { bytes } = await buildPdf([page], { [doc.id]: doc }, [note]);
    const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    const annots = await (await pdf.getPage(1)).getAnnotations();
    const a = annots.find((x) => x.subtype === "Text")!;
    expect(a.contentsObj.str).toBe("Revisar «esto», ñandú");
    expect(a.titleObj.str).toBe("Ana Pérez");
    expect(a.modificationDate).toBe("D:20261218150405Z");
    expect(a.hasAppearance).toBe(true);
    expect(a.rect.map((v: number) => Math.round(v))).toEqual([100, Math.round(H - 50 - 20), 120, Math.round(H - 50)]);
    await pdf.loadingTask.destroy();
  });

  it("keeps a note where it is on a turned page, with its icon upright as seen", async () => {
    const doc = await loadDoc(fixture("rotado.pdf"));
    const page = refs(doc)[0]; // /Rotate 90: seen as landscape
    const note: Ann = { id: "n", pageId: page.id, kind: "note", x: 30, y: 40, text: "esquina", author: "", date: "x", color: "#f5c400" };
    const { bytes } = await buildPdf([page], { [doc.id]: doc }, [note]);
    const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    const p = await pdf.getPage(1);
    const vp = p.getViewport({ scale: 1 });
    const [a] = (await p.getAnnotations()).filter((x) => x.subtype === "Text");
    expect(a.titleObj.str).toBe(""); // no author, no invented date
    expect(a.modificationDate).toBeNull();
    const [x0, y0] = vp.convertToViewportPoint(a.rect[0], a.rect[1]);
    const [x1, y1] = vp.convertToViewportPoint(a.rect[2], a.rect[3]);
    expect(Math.min(x0, x1)).toBeCloseTo(30, 0);
    expect(Math.min(y0, y1)).toBeCloseTo(40, 0);
    expect(Math.abs(x1 - x0)).toBeCloseTo(20, 0);
    const out = await PDFDocument.load(bytes);
    const { PDFDict, PDFName, PDFArray } = await import("pdf-lib");
    const dict = out.context.lookup(out.getPage(0).node.Annots()!.get(0)) as InstanceType<typeof PDFDict>;
    const ap = out.context.lookup((dict.get(PDFName.of("AP")) as InstanceType<typeof PDFDict>).get(PDFName.of("N")));
    const m = ((ap as unknown as { dict: InstanceType<typeof PDFDict> }).dict.get(PDFName.of("Matrix")) as InstanceType<typeof PDFArray>).asArray().map(String);
    expect(m).toEqual(["0", "1", "-1", "0", "0", "0"]); // turned with the page, so it reads upright
    await pdf.loadingTask.destroy();
  });

  it("draws underlines, strike-throughs and stamps as lines and text on the page", async () => {
    const doc = await loadDoc(fixture("carta.pdf"));
    const page = refs(doc)[0];
    const anns: Ann[] = [
      { id: "u", pageId: page.id, kind: "underline", color: "#000000", x: 60, y: 100, w: 300, h: 20, rects: [{ x: 60, y: 100, w: 300, h: 20 }], text: "x" },
      { id: "s", pageId: page.id, kind: "stamp", label: "Pagado", date: "18 dic 2026", color: "#2e7d32", x: 300, y: 400, w: 150, h: 46 },
    ];
    const { bytes } = await buildPdf([page], { [doc.id]: doc }, anns);
    const texts = (await pageTexts(bytes))[0];
    expect(texts).toContain("PAGADO");
    expect(texts).toContain("18 dic 2026");
    expect(texts).toContain("Por medio de la presente");
    const out = await PDFDocument.load(bytes);
    const { decodePDFRawStream, PDFRawStream, PDFArray } = await import("pdf-lib");
    const contents = out.getPage(0).node.Contents()!;
    const streams = contents instanceof PDFArray ? contents.asArray().map((r) => out.context.lookup(r)) : [contents];
    const ops = streams.map((x) => (x instanceof PDFRawStream ? new TextDecoder("latin1").decode(decodePDFRawStream(x).decode()) : "")).join("\n");
    const H = doc.sizes[0].height;
    const y = H - (100 + 20 * 0.84);
    // The underline: a line from the start of the text to its end, 0.84 of the way down the letters.
    const line = ops.match(/\b60 ([\d.]+) m\s+360 ([\d.]+) l/);
    expect(line).not.toBeNull();
    expect(Number(line![1])).toBeCloseTo(y, 2);
    expect(Number(line![2])).toBeCloseTo(y, 2);
  });

  it("puts annotations where they are on screen, whatever the page's own rotation", async () => {
    const doc = await loadDoc(fixture("rotado.pdf"));
    const page = refs(doc)[0]; // /Rotate 90: seen as landscape
    const W = doc.sizes[0].height;
    const anns: Ann[] = [{ id: "t", pageId: page.id, kind: "text", x: W - 200, y: 30, w: null, text: "ARRIBA DERECHA", font: "sans", size: 12, bold: false, italic: false, color: "#000000" }];
    const { bytes } = await buildPdf([page], { [doc.id]: doc }, anns);
    const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    const p = await pdf.getPage(1);
    const vp = p.getViewport({ scale: 1 });
    const item = (await p.getTextContent()).items.find((i) => "str" in i && i.str.includes("ARRIBA")) as { transform: number[] };
    const [x, y] = vp.convertToViewportPoint(item.transform[4], item.transform[5]);
    expect(x).toBeCloseTo(W - 200, 0);
    expect(y).toBeGreaterThan(30);
    expect(y).toBeLessThan(50);
    await pdf.loadingTask.destroy();
  });

  it("replaces original text: the old words are gone, the new ones are there", async () => {
    const doc = await loadDoc(fixture("carta.pdf"));
    const page = refs(doc)[0];
    const { lines } = await getTextLines(doc.id, doc.proxy, 0);
    const line = lines.find((l) => l.text.startsWith("Segundo párrafo"))!;
    expect(line).toBeTruthy();
    const ann: TextAnn = {
      id: "rep", pageId: page.id, kind: "text", x: line.x0, y: line.y - line.size, w: null, text: "Texto cambiado por Pliego",
      font: "sans", size: line.size, bold: false, italic: false, color: "#000000",
      replace: { lines: [{ id: line.id, x0: line.x0, x1: line.x1, y: line.y, size: line.size }], bg: "#ffffff", original: line.text },
    };
    const { bytes } = await buildPdf([page], { [doc.id]: doc }, [ann]);
    const [text] = await pageTexts(bytes);
    expect(text).toContain("Texto cambiado por Pliego");
    expect(text).not.toContain("Segundo párrafo");
    // The rest of the letter is untouched.
    expect(text).toContain("Estudio Contable Andino");
    expect(text).toContain("Saldo a favor");
  });

  it("writes OCR text invisibly so the page can be searched", async () => {
    const doc = await loadDoc(fixture("escaneado.pdf"));
    const page = refs(doc)[0];
    const ocr = { [`${doc.id}:0`]: [{ id: "o0-0", text: "Factura número 42 — señor Núñez", x0: 50, x1: 300, y: 100, size: 12 }] };
    const { bytes } = await buildPdf([page], { [doc.id]: doc }, [], { fields: {}, flatten: false, ocr });
    expect((await pageTexts(bytes))[0]).toContain("Factura número 42");
    // Text drawn after it is not invisible: render mode is restored.
    const ann: Ann = { id: "t", pageId: page.id, kind: "text", x: 40, y: 200, w: null, text: "Visible", font: "sans", size: 12, bold: false, italic: false, color: "#000000" };
    const res = await buildPdf([page], { [doc.id]: doc }, [ann], { fields: {}, flatten: false, ocr });
    const raw = new TextDecoder("latin1").decode(res.bytes);
    expect(raw).not.toMatch(/3 Tr(?![\s\S]*Q)/);
    expect(await drawsCleanly(res.bytes)).toBe(1);
  });

  describe("forms", () => {
    const values = (id: string) => ({
      [fieldKey(id, "nombre")]: "María Núñez Tapia",
      [fieldKey(id, "correo")]: "maria@correo.pe",
      [fieldKey(id, "comentarios")]: "Línea uno\nLínea dos",
      [fieldKey(id, "acepto")]: true,
      [fieldKey(id, "turno")]: "tarde",
      [fieldKey(id, "pais")]: "Chile",
      [fieldKey(id, "intereses")]: ["Diseño", "Música"],
      [fieldKey(id, "ciudad")]: "Tacna",
    });

    it("keeps the form editable with the values typed", async () => {
      const doc = await writable("formulario.pdf");
      const { bytes, flattenFailed } = await buildPdf(refs(doc), { [doc.id]: doc }, [], { fields: values(doc.id), flatten: false });
      expect(flattenFailed).toBe(false);
      const form = (await PDFDocument.load(bytes)).getForm();
      expect(form.getTextField("nombre").getText()).toBe("María Núñez Tapia");
      expect(form.getTextField("comentarios").getText()).toBe("Línea uno\nLínea dos");
      expect(form.getCheckBox("acepto").isChecked()).toBe(true);
      expect(form.getRadioGroup("turno").getSelected()).toBe("tarde");
      expect(form.getDropdown("pais").getSelected()).toEqual(["Chile"]);
      expect(form.getOptionList("intereses").getSelected().sort()).toEqual(["Diseño", "Música"]);
      expect(form.getTextField("ciudad").getText()).toBe("Tacna");
      expect(await drawsCleanly(bytes)).toBe(2);
    });

    it("fixes the values into the page when asked", async () => {
      const doc = await writable("formulario.pdf");
      const { bytes, flattenFailed } = await buildPdf(refs(doc), { [doc.id]: doc }, [], { fields: values(doc.id), flatten: true });
      expect(flattenFailed).toBe(false);
      const out = await PDFDocument.load(bytes);
      const left = out.getForm().getFields();
      expect(left.every((f) => !(f instanceof PDFTextField || f instanceof PDFCheckBox || f instanceof PDFRadioGroup || f instanceof PDFDropdown || f instanceof PDFOptionList))).toBe(true);
      const text = (await pageTexts(bytes)).join(" ");
      expect(text).toContain("María Núñez Tapia");
      expect(text).toContain("Tacna");
      expect(await drawsCleanly(bytes)).toBe(2);
    });

    it("keeps a form untouched when nothing was typed", async () => {
      const doc = await writable("formulario.pdf");
      const { bytes } = await buildPdf(refs(doc), { [doc.id]: doc }, [], { fields: {}, flatten: false });
      expect((await PDFDocument.load(bytes)).getForm().getFields().length).toBe(9);
    });

    it("merges the same form twice and keeps each copy's values apart", async () => {
      const a = await writable("formulario.pdf");
      const b = await writable("formulario.pdf");
      const fields = { [fieldKey(a.id, "nombre")]: "Ana", [fieldKey(b.id, "nombre")]: "Beto" };
      const { bytes } = await buildPdf([...refs(a), ...refs(b)], { [a.id]: a, [b.id]: b }, [], { fields, flatten: false });
      const form = (await PDFDocument.load(bytes)).getForm();
      const names = form.getFields().map((f) => f.getName());
      // No two fields may share a name, or typing in one would change the other.
      expect(new Set(names).size).toBe(names.length);
      const texts = form.getFields().filter((f): f is PDFTextField => f instanceof PDFTextField).map((f) => f.getText());
      expect(texts).toContain("Ana");
      expect(texts).toContain("Beto");
    });

    it("fills a form from an encrypted file", async () => {
      const doc = await writable("enc-aes128.pdf");
      const { bytes } = await buildPdf(refs(doc), { [doc.id]: doc }, [], { fields: values(doc.id), flatten: false });
      const out = await PDFDocument.load(bytes);
      expect(out.isEncrypted).toBe(false);
      expect(out.getForm().getTextField("nombre").getText()).toBe("María Núñez Tapia");
    });
  });

  it("writes encrypted and password files without their encryption", async () => {
    for (const [name, pw] of [["restringido.pdf", undefined], ["con-clave.pdf", "abc"], ["enc-aes256.pdf", undefined], ["enc-rc4-40.pdf", undefined]] as const) {
      const full = await writable(name, pw);
      const page = refs(full)[0];
      const { bytes } = await buildPdf([page], { [full.id]: full }, allKinds(page.id).slice(0, 2));
      const out = await PDFDocument.load(bytes);
      expect(out.isEncrypted).toBe(false);
      expect((await pageTexts(bytes))[0]).toContain("Nota añadida");
    }
  });
});

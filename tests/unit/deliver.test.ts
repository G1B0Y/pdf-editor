import { describe, expect, it } from "vitest";
import { PDFArray, PDFDict, PDFDocument, PDFName } from "pdf-lib";
import * as pdfjs from "pdfjs-dist";
import { fixture, loadDoc, pageTexts } from "./helpers";
import { buildPdf } from "../../src/lib/export";
import { batesCode, batesLine } from "../../src/pages/decor";
import { DEFAULT_BATES, EMPTY_SETTINGS, type DocSettings } from "../../src/pages/types";
import { countFlattenable } from "../../src/lib/flatten";
import { freeName, mergeAttachments, readAttachments, type Attachment } from "../../src/deliver/attachments";
import type { PageRef, SourceDoc } from "../../src/store";
import { makePdfA, pdfaProblems, srgbProfile, xmpPacket } from "../../src/deliver/pdfa";
import { likelyPaper, printScale, stripMarkup } from "../../src/deliver/print";
import { PDFRawStream, StandardFonts, decodePDFRawStream } from "pdf-lib";

const refs = (doc: SourceDoc): PageRef[] => doc.sizes.map((_, index) => ({ id: `${doc.id}-${index}`, docId: doc.id, index, rotation: 0 }));
const settings = (patch: Partial<DocSettings>): DocSettings => ({ ...EMPTY_SETTINGS, ...patch });
const even = (t: string, s: number) => t.length * s * 0.5;

/** The kinds of annotation each page of a PDF has. */
async function annotKinds(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes);
  return doc.getPages().map((p) => {
    const a = p.node.lookup(PDFName.of("Annots"));
    if (!(a instanceof PDFArray)) return [];
    return Array.from({ length: a.size() }, (_, i) => (a.lookup(i) as PDFDict).lookup(PDFName.of("Subtype"))?.toString().slice(1));
  });
}

describe("Bates numbering", () => {
  it("writes the prefix, the number with its zeros and the suffix", () => {
    const b = { ...DEFAULT_BATES, prefix: "EXP-", suffix: "-A", start: 98, digits: 4 };
    expect(batesCode(b, 0)).toBe("EXP-0098-A");
    expect(batesCode(b, 3)).toBe("EXP-0101-A");
    // More pages than digits: the number grows, it is never cut.
    expect(batesCode({ ...b, digits: 2, start: 99 }, 1)).toBe("EXP-100-A");
  });

  it("places the code in the corner asked for", () => {
    const b = { ...DEFAULT_BATES, prefix: "X", slot: "br" as const, margin: 20, size: 10 };
    const l = batesLine(b, 0, 600, 800, even)!;
    expect(l.x + l.width).toBeCloseTo(580, 5);
    expect(l.y).toBeGreaterThan(760);
    const t = batesLine({ ...b, slot: "tl" }, 0, 600, 800, even)!;
    expect(t.x).toBe(20);
    expect(t.y).toBeLessThan(40);
  });

  it("numbers every page of the downloaded file, one after the other", async () => {
    const doc = await loadDoc(fixture("anexo.pdf"), "anexo.pdf");
    const bates = { ...DEFAULT_BATES, prefix: "CASO-", start: 41, digits: 5 };
    const { bytes } = await buildPdf(refs(doc), { [doc.id]: doc }, [], undefined, { settings: settings({ bates }) });
    const texts = await pageTexts(bytes);
    expect(texts.map((t) => t.match(/CASO-\d+/)?.[0])).toEqual(["CASO-00041", "CASO-00042", "CASO-00043"]);
  });
});

describe("flattening", () => {
  it("draws the file's annotations into the page and takes them out; links stay", async () => {
    const doc = await loadDoc(fixture("comentado.pdf"), "comentado.pdf");
    expect(countFlattenable(await doc.lib, [0])).toBe(4);
    const plain = await buildPdf(refs(doc), { [doc.id]: doc });
    expect((await annotKinds(plain.bytes))[0].sort()).toEqual(["FreeText", "Popup", "Square", "Square", "Text"]);

    const flat = await buildPdf(refs(doc), { [doc.id]: doc }, [], undefined, { settings: settings({ flattenAnnots: true }) });
    expect(flat.flattened).toBe(3);
    expect((await annotKinds(flat.bytes))[0]).toEqual([]);
    // What the free text said is now text of the page.
    expect((await pageTexts(flat.bytes))[0]).toContain("OK del abogado");
    // Three appearances drawn, on top of the page; the hidden one is not.
    const pdf = await pdfjs.getDocument({ data: flat.bytes.slice(), verbosity: 0 }).promise;
    const ops = await (await pdf.getPage(1)).getOperatorList();
    expect(ops.fnArray.filter((f) => f === pdfjs.OPS.paintFormXObjectBegin).length).toBe(3);
    await pdf.loadingTask.destroy();
  });

  it("fixes Pliego's notes too, and keeps links", async () => {
    const doc = await loadDoc(fixture("enlaces.pdf"), "enlaces.pdf");
    const pages = refs(doc);
    const note = { id: "n", pageId: pages[0].id, kind: "note" as const, x: 400, y: 100, text: "Revisar", color: "#f5c518", author: "", date: new Date().toISOString() };
    const flat = await buildPdf(pages, { [doc.id]: doc }, [note], undefined, { settings: settings({ flattenAnnots: true }) });
    const kinds = await annotKinds(flat.bytes);
    expect(kinds[0]).toEqual(["Link", "Link", "Link"]);
    expect(flat.flattened).toBe(1);
  });
});

describe("attachments", () => {
  const csv = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

  it("reads the files a PDF carries, with their name, kind and description", async () => {
    const list = readAttachments(await PDFDocument.load(fixture("adjuntos.pdf")));
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: "gastos-marzo.csv", mime: "text/csv", description: "Detalle de gastos" });
    expect(csv(list[0].bytes)).toContain("Taxi,25.50");
  });

  it("keeps them on download, even after merging and changing the pages", async () => {
    const a = await loadDoc(fixture("adjuntos.pdf"), "adjuntos.pdf");
    const b = await loadDoc(fixture("anexo.pdf"), "anexo.pdf");
    const { bytes } = await buildPdf([...refs(b), ...refs(a)], { [a.id]: a, [b.id]: b });
    const list = readAttachments(await PDFDocument.load(bytes));
    expect(list.map((x) => x.name)).toEqual(["gastos-marzo.csv"]);
    expect(csv(list[0].bytes)).toContain("Almuerzo,48.00");
  });

  it("writes the list as changed in Pliego, and none when hidden data is taken out", async () => {
    const a = await loadDoc(fixture("adjuntos.pdf"), "adjuntos.pdf");
    const added: Attachment = { id: "n", name: "foto.png", description: "Recibo", mime: "image/png", bytes: new Uint8Array([137, 80, 78, 71, 1, 2, 3]) };
    const { bytes } = await buildPdf(refs(a), { [a.id]: a }, [], undefined, { settings: settings({ attachments: [added] }) });
    const list = readAttachments(await PDFDocument.load(bytes));
    expect(list.map((x) => [x.name, x.description, x.mime])).toEqual([["foto.png", "Recibo", "image/png"]]);
    expect([...list[0].bytes]).toEqual([...added.bytes]);

    const clean = await buildPdf(refs(a), { [a.id]: a }, [], undefined, {
      settings: settings({ cleanup: { meta: false, comments: false, attachments: true, scripts: false, hiddenText: false, private: false } as DocSettings["cleanup"] }),
    });
    expect(readAttachments(await PDFDocument.load(clean.bytes))).toEqual([]);
  });

  it("keeps one of the same file twice, and gives clashing names a number", () => {
    const f = (name: string, b: number[]): Attachment => ({ id: name + b.join(), name, description: "", mime: "text/plain", bytes: new Uint8Array(b) });
    const merged = mergeAttachments([[f("a.txt", [1])], [f("a.txt", [1]), f("a.txt", [2])]]);
    expect(merged.map((m) => m.name)).toEqual(["a.txt", "a (2).txt"]);
    expect(freeName("informe", ["informe", "informe (2)"])).toBe("informe (3)");
  });
});

describe("PDF/A", () => {
  const meta = { title: "Contrato ñ & <socios>", author: "Ana", subject: "", keywords: ["alquiler"], date: new Date("2026-12-20T10:00:00Z") };
  const font = async () => fixture("../../public/fonts/LiberationSans-Regular.ttf");

  it("writes a valid sRGB profile: its size, signature and tags", () => {
    const icc = srgbProfile();
    const view = new DataView(icc.buffer);
    expect(view.getUint32(0)).toBe(icc.length);
    expect(new TextDecoder().decode(icc.slice(36, 40))).toBe("acsp");
    expect(new TextDecoder().decode(icc.slice(12, 24))).toBe("mntrRGB XYZ ");
    const tags = view.getUint32(128);
    const names = Array.from({ length: tags }, (_, i) => new TextDecoder().decode(icc.slice(132 + i * 12, 136 + i * 12)));
    expect(names).toEqual(["desc", "cprt", "wtpt", "rXYZ", "gXYZ", "bXYZ", "rTRC", "gTRC", "bTRC"]);
    // Every tag lies inside the profile, on a 4-byte boundary.
    for (let i = 0; i < tags; i++) {
      const at = view.getUint32(136 + i * 12);
      expect(at % 4).toBe(0);
      expect(at + view.getUint32(140 + i * 12)).toBeLessThanOrEqual(icc.length);
    }
  });

  it("declares itself in metadata whose text is escaped", () => {
    const xml = xmpPacket(meta, 3);
    expect(xml).toContain("<pdfaid:part>3</pdfaid:part>");
    expect(xml).toContain("Contrato ñ &amp; &lt;socios&gt;");
    expect(xml).toContain("<xmp:CreateDate>2026-12-20T10:00:00Z</xmp:CreateDate>");
    expect(xml).not.toContain("dc:description");
  });

  it("puts the standard fonts inside, measured the same, with the profile and the metadata", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([400, 200]);
    page.drawText("Señor – «año»", { x: 20, y: 100, size: 14, font: await doc.embedFont(StandardFonts.Helvetica) });
    const report = await makePdfA(doc, meta, font);
    expect(report).toMatchObject({ part: 2, problems: [], fontsEmbedded: ["Helvetica"] });
    const out = await PDFDocument.load(await doc.save());
    const f = out.getPage(0).node.Resources()!.lookup(PDFName.of("Font"), PDFDict);
    const [, ref] = f.entries()[0];
    const dict = out.context.lookup(ref) as PDFDict;
    expect(String(dict.lookup(PDFName.of("Subtype")))).toBe("/TrueType");
    expect(dict.lookup(PDFName.of("FontDescriptor"), PDFDict).has(PDFName.of("FontFile2"))).toBe(true);
    // The widths are Helvetica's: "a" is 556 thousandths of the size in both.
    const widths = dict.lookup(PDFName.of("Widths"), PDFArray);
    expect(String(widths.lookup("a".charCodeAt(0) - 32))).toBe("556");
    const intent = out.catalog.lookup(PDFName.of("OutputIntents"), PDFArray).lookup(0, PDFDict);
    expect(String(intent.lookup(PDFName.of("S")))).toBe("/GTS_PDFA1");
    const md = out.catalog.lookup(PDFName.of("Metadata"));
    expect(md).toBeInstanceOf(PDFRawStream);
    expect(new TextDecoder().decode(decodePDFRawStream(md as PDFRawStream).decode())).toContain("<pdfaid:part>2</pdfaid:part>");
    expect(out.context.trailerInfo.ID).toBeTruthy();
    expect((await pageTexts(await doc.save()))[0]).toBe("Señor – «año»");
  });

  it("is not declared when a font is missing and has no stand-in, and says why", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([400, 200]);
    const res = doc.context.obj({ Font: { F9: doc.context.obj({ Type: "Font", Subtype: "Type1", BaseFont: "Garamond-Bold" }) } });
    page.node.set(PDFName.of("Resources"), res);
    const report = await makePdfA(doc, meta, font);
    expect(report.part).toBeNull();
    expect(report.problems).toEqual([{ kind: "font", name: "Garamond-Bold" }]);
    expect(doc.catalog.has(PDFName.of("Metadata"))).toBe(false);
    expect(pdfaProblems(report.problems)).toBe("la fuente «Garamond-Bold» no está dentro del archivo, y Pliego no tiene una igual");
    expect(pdfaProblems([{ kind: "encrypted" }, { kind: "cmyk" }])).toContain("tiene contraseña");
  });

  it("finds colours for printing presses, and takes out scripts", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([200, 200]);
    page.pushOperators();
    page.node.set(PDFName.of("Contents"), doc.context.register(doc.context.flateStream("0 0 0 1 k 10 10 50 50 re f")));
    doc.catalog.set(PDFName.of("OpenAction"), doc.context.obj({ S: "JavaScript", JS: "app.alert(1)" }));
    const report = await makePdfA(doc, meta, font);
    expect(report.problems).toEqual([{ kind: "cmyk" }]);
    expect(report.scriptsRemoved).toBe(1);
    expect(doc.catalog.has(PDFName.of("OpenAction"))).toBe(false);
  });

  it("makes downloads with attachments PDF/A-3, each file saying how it relates to the document", async () => {
    const d = await loadDoc(fixture("adjuntos.pdf"));
    const res = await buildPdf(refs(d), { [d.id]: d }, [], undefined, { settings: settings({ pdfa: true }) });
    expect(res.pdfa?.part).toBe(3);
    const out = await PDFDocument.load(res.bytes);
    const af = out.catalog.lookup(PDFName.of("AF"), PDFArray);
    expect(af.size()).toBe(1);
    expect(String(af.lookup(0, PDFDict).lookup(PDFName.of("AFRelationship")))).toBe("/Unspecified");
  });

  it("is not made over a password: the setting is left out", async () => {
    const d = await loadDoc(fixture("carta.pdf"));
    const security = { userPassword: "x", ownerPassword: "", permissions: null };
    const res = await buildPdf(refs(d), { [d.id]: d }, [], undefined, { settings: settings({ pdfa: true, security } as Partial<DocSettings>) });
    expect(res.pdfa).toBeUndefined();
  });
});

describe("printing", () => {
  it("keeps pictures of large pages within what browsers can draw", () => {
    expect(printScale(595, 842, 200)).toBeCloseTo(200 / 72);
    const big = printScale(2384, 3370, 200);
    expect(2384 * 3370 * big * big).toBeLessThanOrEqual(12_000_001);
  });

  it("guesses the paper from where the reader is", () => {
    expect(likelyPaper("es-PE")).toBe("letter");
    expect(likelyPaper("en-US")).toBe("letter");
    expect(likelyPaper("es-ES")).toBe("a4");
    expect(likelyPaper("es")).toBe("a4");
  });

  it("can leave out the file's annotations, keeping its form fields", async () => {
    const plain = await stripMarkup(fixture("comentado.pdf"));
    expect((await annotKinds(plain))[0]).toEqual([]);
    const form = await stripMarkup(fixture("formulario.pdf"));
    expect((await annotKinds(form))[0].every((k) => k === "Widget")).toBe(true);
    expect((await annotKinds(form))[0].length).toBeGreaterThan(5);
  });
});

import { describe, expect, it } from "vitest";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRef, PDFString, PDFHexString } from "pdf-lib";
import { buildPdf } from "../../src/lib/export";
import { EMPTY_SETTINGS, DEFAULT_HEADER, type DocSettings } from "../../src/pages/types";
import { accessChecks, allDone, inspectAccess, type AccessFacts } from "../../src/access/check";
import { fieldLabel, markedTags } from "../../src/access/tag";
import { pageContentBytes } from "../../src/textedit/pdfPage";
import { fixture, loadDoc, pageTexts } from "./helpers";

const pagesOf = (d: { id: string; sizes: unknown[] }) => d.sizes.map((_, index) => ({ id: `p${index}`, docId: d.id, index, rotation: 0 }));

async function build(name: string, settings: Partial<DocSettings> = {}) {
  const d = await loadDoc(fixture(name), name);
  return buildPdf(pagesOf(d), { [d.id]: d }, [], { fields: {}, flatten: false }, { settings: { ...EMPTY_SETTINGS, ...settings }, now: new Date("2026-03-01T10:00:00Z") });
}

/** The structure as a list of tags, in reading order, with the alternate text of figures. */
function structure(doc: PDFDocument) {
  const root = doc.catalog.lookup(PDFName.of("StructTreeRoot"), PDFDict);
  const top = root.lookup(PDFName.of("K"), PDFDict);
  const kids = top.lookup(PDFName.of("K"), PDFArray);
  return kids.asArray().map((r) => {
    const e = doc.context.lookup(r as PDFRef) as PDFDict;
    const alt = e.lookup(PDFName.of("Alt"));
    const tag = (e.lookup(PDFName.of("S")) as PDFName).decodeText();
    return alt instanceof PDFHexString || alt instanceof PDFString ? `${tag}:${alt.decodeText()}` : tag;
  });
}

const text = (o: unknown) => (o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : "");

describe("accesibilidad", () => {
  it("lo que un lector necesita se lee del documento tal como se descarga", async () => {
    const plain = await build("fotos.pdf");
    const f = inspectAccess(await PDFDocument.load(plain.bytes));
    expect(f).toMatchObject({ pages: 2, lang: "", tagged: false, textless: [] });
    expect(f.figures).toHaveLength(1);
    expect(f.figures[0].count).toBe(2);
    const scan = inspectAccess(await PDFDocument.load((await build("escaneado.pdf")).bytes));
    expect(scan.textless).toEqual([0]);
    const form = inspectAccess(await PDFDocument.load((await build("formulario.pdf")).bytes));
    expect([form.fields, form.fieldsUnnamed]).toEqual([11, 11]);
    const links = inspectAccess(await PDFDocument.load((await build("enlaces.pdf")).bytes));
    expect([links.links, links.linksUnnamed]).toEqual([4, 4]);
  });

  it("los puntos de la revisión dicen qué falta y qué arregla Pliego", () => {
    const facts: AccessFacts = { pages: 12, title: "x", lang: "", tagged: false, figures: [{ key: "a", page: 0, bbox: [0, 0, 1, 1], count: 1 }], textless: [2, 3], fields: 2, fieldsUnnamed: 2, links: 1, linksUnnamed: 0, annots: 0, bookmarks: 0 };
    const checks = accessChecks(facts, { tag: true, title: "", lang: "es", alts: {} });
    const by = Object.fromEntries(checks.map((c) => [c.id, c]));
    expect(by.title.state).toBe("todo");
    expect(by.tags.state).toBe("auto");
    expect(by.alt.detail).toContain("1 imagen sin describir");
    expect(by.text.detail).toBe("Las páginas 3, 4 son imágenes de texto: reconoce el texto para que se pueda leer.");
    expect(by.fields.state).toBe("auto");
    expect(by.links.state).toBe("ok");
    expect(by.bookmarks.state).toBe("tip");
    expect(allDone(checks)).toBe(false);
    const fixed = accessChecks({ ...facts, textless: [] }, { tag: true, title: "Informe", lang: "es", alts: { a: null } });
    expect(allDone(fixed)).toBe(true);
    // A description of only spaces is no description.
    expect(accessChecks(facts, { tag: true, title: "T", lang: "es", alts: { a: "  " } }).find((c) => c.id === "alt")!.state).toBe("todo");
  });

  it("etiquetado: títulos, párrafos e imágenes en orden, lo decorativo aparte; lo que se ve no cambia", async () => {
    const plain = await build("fotos.pdf");
    const key = inspectAccess(await PDFDocument.load(plain.bytes)).figures[0].key;
    const res = await build("fotos.pdf", { header: { ...DEFAULT_HEADER, bc: "{n} de {total}" }, meta: { ...EMPTY_SETTINGS.meta, title: "Informe con fotos" }, access: { lang: "es-PE", alts: { [key]: "Círculos de colores" } } });
    expect(res.tagged).toMatchObject({ figures: 2, figuresWithoutAlt: 0, conforms: true });
    const doc = await PDFDocument.load(res.bytes);
    expect(structure(doc)).toEqual(["H1", "P", "Figure:Círculos de colores", "H1", "P", "Figure:Círculos de colores"]);
    expect(text(doc.catalog.lookup(PDFName.of("Lang")))).toBe("es-PE");
    expect(doc.catalog.lookup(PDFName.of("MarkInfo"), PDFDict).get(PDFName.of("Marked"))?.toString()).toBe("true");
    const prefs = doc.catalog.lookup(PDFName.of("ViewerPreferences"), PDFDict);
    expect(prefs.get(PDFName.of("DisplayDocTitle"))?.toString()).toBe("true");
    // The page numbers are decoration; the rest is in the structure.
    const tags = markedTags(pageContentBytes(doc.getPage(0)));
    expect(tags).toContain("Artifact");
    expect(tags.filter((t) => t !== "Artifact")).toEqual(["H1", "P", "Figure"]);
    // The metadata says the file is PDF/UA.
    const xmp = new TextDecoder().decode((doc.catalog.lookup(PDFName.of("Metadata")) as unknown as { contents: Uint8Array }).contents);
    expect(xmp).toContain("<pdfuaid:part>1</pdfuaid:part>");
    expect(await pageTexts(res.bytes)).toEqual(await pageTexts((await build("fotos.pdf", { header: { ...DEFAULT_HEADER, bc: "{n} de {total}" } })).bytes));
    // Each page's marked pieces lead back to their element.
    const parent = doc.catalog.lookup(PDFName.of("StructTreeRoot"), PDFDict).lookup(PDFName.of("ParentTree"), PDFDict).lookup(PDFName.of("Nums"), PDFArray);
    expect(parent.lookup(1, PDFArray).size()).toBe(3);
  });

  it("una imagen sin descripción queda sin ella y el archivo no dice ser PDF/UA; una decorativa se salta", async () => {
    const plain = await build("fotos.pdf");
    const key = inspectAccess(await PDFDocument.load(plain.bytes)).figures[0].key;
    const none = await build("fotos.pdf", { meta: { ...EMPTY_SETTINGS.meta, title: "T" }, access: { lang: "es", alts: {} } });
    expect(none.tagged).toMatchObject({ figuresWithoutAlt: 2, conforms: false });
    expect((await PDFDocument.load(none.bytes)).catalog.has(PDFName.of("Metadata"))).toBe(false);
    const deco = await build("fotos.pdf", { meta: { ...EMPTY_SETTINGS.meta, title: "T" }, access: { lang: "es", alts: { [key]: null } } });
    expect(deco.tagged).toMatchObject({ figures: 0, conforms: true });
    expect(structure(await PDFDocument.load(deco.bytes))).toEqual(["H1", "P", "H1", "P"]);
  });

  it("enlaces, campos y comentarios: con descripción, en la estructura y en orden de tabulación", async () => {
    const links = await PDFDocument.load((await build("enlaces.pdf", { meta: { ...EMPTY_SETTINGS.meta, title: "Guía" }, access: { lang: "es", alts: {} } })).bytes);
    expect(structure(links)).toContain("Link");
    const page = links.getPage(0);
    expect(page.node.lookup(PDFName.of("Tabs"))).toBe(PDFName.of("S"));
    const annots = page.node.lookup(PDFName.of("Annots"), PDFArray).asArray().map((r) => links.context.lookup(r) as PDFDict);
    for (const a of annots) {
      expect(text(a.lookup(PDFName.of("Contents")))).not.toBe("");
      expect(a.lookup(PDFName.of("StructParent"))).toBeInstanceOf(PDFNumber);
    }
    const form = await PDFDocument.load((await build("formulario.pdf", { meta: { ...EMPTY_SETTINGS.meta, title: "Solicitud" }, access: { lang: "es", alts: {} } })).bytes);
    expect(structure(form).filter((t) => t === "Form")).toHaveLength(11);
    const names = form.getForm().getFields().map((f) => text(f.acroField.dict.lookup(PDFName.of("TU"))));
    expect(names.every(Boolean)).toBe(true);
    const notes = await PDFDocument.load((await build("comentado.pdf", { meta: { ...EMPTY_SETTINGS.meta, title: "Notas" }, access: { lang: "es", alts: {} } })).bytes);
    expect(structure(notes).filter((t) => t === "Annot").length).toBeGreaterThanOrEqual(3);
  });

  it("los nombres de campo se dicen como palabras", () => {
    expect(fieldLabel("nombre_completo")).toBe("Nombre completo");
    expect(fieldLabel("datos.fechaNacimiento")).toBe("Fecha nacimiento");
    expect(fieldLabel("___")).toBe("Campo");
  });

  it("con PDF/A también: dice cumplir las dos normas", async () => {
    const res = await build("carta.pdf", { meta: { ...EMPTY_SETTINGS.meta, title: "Carta" }, pdfa: true, access: { lang: "es", alts: {} } });
    expect(res.pdfa?.part).toBe(2);
    const doc = await PDFDocument.load(res.bytes);
    const xmp = new TextDecoder().decode((doc.catalog.lookup(PDFName.of("Metadata")) as unknown as { contents: Uint8Array }).contents);
    expect(xmp).toContain("<pdfaid:part>2</pdfaid:part>");
    expect(xmp).toContain("<pdfuaid:part>1</pdfuaid:part>");
    expect(xmp).toContain("pdfaExtension:schemas");
  });
});

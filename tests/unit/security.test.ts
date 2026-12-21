import { describe, expect, it } from "vitest";
import { decodePDFRawStream, PDFDocument, PDFName, PDFRawStream, PDFStream } from "pdf-lib";
import * as pdfjs from "pdfjs-dist";
import { buildPdf, RedactionError } from "../../src/lib/export";
import { EMPTY_SETTINGS, type Permissions, type Security } from "../../src/pages/types";
import { loadDecrypted } from "../../src/lib/decrypt";
import { getTextLines } from "../../src/textedit/lines";
import { permissionFlags, readPermissions } from "../../src/security/encrypt";
import { cutLines } from "../../src/security/redact";
import { redactContent } from "../../src/security/redactContent";
import { keptLines } from "../../src/security/raster";
import { hasSignatures, inspectPage, NO_FINDINGS, type Cleanup } from "../../src/security/sanitize";
import { CertificateError, checkSignatures, makeSigner, openP12, signerToP12 } from "../../src/security/signature";
import { findPersonal, luhn, rucValid, type PersonalKind } from "../../src/search/personal";
import { indexPage, rangeHits } from "../../src/search/search";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import fontkit from "@pdf-lib/fontkit";
import { glyphsFromItems, glyphsFromLines, type Measure } from "../../src/annotations/highlightText";
import type { SourceDoc } from "../../src/store";
import type { Ann, Box } from "../../src/annotations/types";
import type { TextLine } from "../../src/textedit/lines";
import { fixture, loadDoc, pageTexts } from "./helpers";

/** Widths of letters as the Liberation fonts draw them (what the fixtures use): in Node there is no canvas to measure. */
const faces = Object.fromEntries(
  (["Sans", "Serif"] as const).map((f) => [
    f,
    fontkit.create(readFileSync(fileURLToPath(new URL(`../../public/fonts/Liberation${f}-Regular.ttf`, import.meta.url)))),
  ]),
);
const measure: Measure = (text, family) => {
  const face = /serif/i.test(family) && !/sans/i.test(family) ? faces.Serif : faces.Sans;
  return [...text].map((ch) => face.layout(ch).advanceWidth || face.unitsPerEm / 2);
};
async function glyphsOf(d: SourceDoc, index = 0) {
  const page = await d.proxy.getPage(index + 1);
  const tc = await page.getTextContent();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return glyphsFromItems(tc.items as any, tc.styles as any, page.getViewport({ scale: 1 }).transform, measure);
}

const pagesOf = (d: { id: string; sizes: unknown[] }) => d.sizes.map((_, index) => ({ id: `p${index}`, docId: d.id, index, rotation: 0 }));

/** Everything the file holds, streams decoded: what someone digging through it would find. */
async function everything(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes);
  let s = "";
  for (const [, o] of doc.context.enumerateIndirectObjects()) {
    if (o instanceof PDFRawStream) {
      try {
        s += new TextDecoder("latin1").decode(decodePDFRawStream(o).decode());
      } catch {
        s += new TextDecoder("latin1").decode(o.getContents());
      }
    } else s += o.toString();
  }
  return s;
}

const redact = (pageId: string, box: Box): Ann => ({ id: `r${Math.random()}`, pageId, kind: "redact", ...box, color: "#000000" }) as Ann;

describe("personal data", () => {
  const page = (text: string) => {
    const lines: TextLine[] = [{ id: "l", text, x0: 0, x1: text.length * 6, y: 20, size: 10 }];
    const glyphs = glyphsFromLines(lines, measure);
    return { glyphs, text: indexPage(glyphs) };
  };
  const found = (text: string, kinds: PersonalKind[]) => {
    const p = page(text);
    return rangeHits("p", p.glyphs, findPersonal(p.text, kinds)).map((h) => h.text);
  };
  const all: PersonalKind[] = ["email", "phone", "dni", "ruc", "card"];

  it("checks card numbers and RUC check digits", () => {
    expect(luhn("4111111111111111")).toBe(true);
    expect(luhn("4111111111111112")).toBe(false);
    expect(rucValid("20100070970")).toBe(true);
    expect(rucValid("20100070971")).toBe(false);
    expect(rucValid("30100070970")).toBe(false);
  });

  it("finds each kind", () => {
    expect(found("Escriba a Ana.Perez@estudio.com.pe hoy.", ["email"])).toEqual(["Ana.Perez@estudio.com.pe"]);
    expect(found("DNI 45678912, emitido", ["dni"])).toEqual(["45678912"]);
    expect(found("RUC 20100070970 de la empresa", ["ruc"])).toEqual(["20100070970"]);
    expect(found("Tarjeta 4111 1111 1111 1111 vence", ["card"])).toEqual(["4111 1111 1111 1111"]);
    expect(found("Llame al 987 654 321 o al (01) 234-5678 o +51 987654321.", ["phone"])).toEqual([
      "987 654 321",
      "(01) 234-5678",
      "+51 987654321",
    ]);
  });

  it("leaves amounts, dates and wrong numbers alone", () => {
    const text = "Saldo S/ 2 340,00 del 31/03/2026; año 2026; RUC 20100070971; tarjeta 4111 1111 1111 1112; n.º 12345.";
    expect(found(text, all)).toEqual([]);
  });

  it("never reads a card or a RUC as a phone or a DNI", () => {
    expect(found("4111111111111111 y 20100070970", ["phone", "dni"])).toEqual([]);
    expect(found("4111111111111111 y 20100070970", all)).toEqual(["4111111111111111", "20100070970"]);
  });
});

describe("redaction", () => {
  it("takes the text under the area out of the file, and keeps the rest in place", async () => {
    const d = await loadDoc(fixture("carta.pdf"));
    const { lines } = await getTextLines(d.id, d.proxy, 0);
    const l = lines.find((x) => x.text.includes("Saldo a favor"))!;
    // The amount, at the end of the line.
    const glyphs = await glyphsOf(d);
    const start = glyphs.findIndex((g, i) => g.ch === "2" && glyphs[i + 1]?.ch === " " && glyphs[i + 2]?.ch === "3");
    const box = { x: glyphs[start].x0 - 1, y: l.y - l.size, w: l.x1 - glyphs[start].x0 + 2, h: l.size * 1.3 };
    const res = await buildPdf(pagesOf(d), { [d.id]: d }, [redact("p0", box)]);
    expect(res.redacted).toMatchObject({ pages: 1, pictures: 0 });
    expect(res.redacted!.glyphs).toBeGreaterThanOrEqual(8);
    const [text] = await pageTexts(res.bytes);
    expect(text).toContain("Saldo a favor: S/");
    expect(text).not.toContain("340");
    // The page's old content is not left anywhere in the file.
    const old = await PDFDocument.load(d.bytes);
    const oldContent = new TextDecoder("latin1").decode(
      decodePDFRawStream(old.getPage(0).node.Contents() as unknown as PDFRawStream).decode(),
    );
    expect(oldContent).toMatch(/Tj|TJ/);
    expect(await everything(res.bytes)).not.toContain(oldContent);
    // The words left keep their place: the line still starts where it did.
    const after = await loadDoc(res.bytes);
    const kept = (await getTextLines(after.id, after.proxy, 0)).lines.find((x) => x.text.includes("Saldo a favor"))!;
    expect(kept.x0).toBeCloseTo(l.x0, 0);
    expect(kept.y).toBeCloseTo(l.y, 0);
  });

  it("works on the glyph ids of fonts embedded by a browser", async () => {
    const d = await loadDoc(fixture("factura-chrome.pdf"));
    const glyphs = await glyphsOf(d);
    const text = glyphs.map((g) => g.ch).join("");
    const at = text.indexOf("Núñez");
    const first = glyphs[at];
    const last = glyphs[at + 4];
    const box = { x: first.x0 + 0.5, y: first.top, w: last.x1 - first.x0 + 2, h: first.bottom - first.top };
    const res = await buildPdf(pagesOf(d), { [d.id]: d }, [redact("p0", box)]);
    expect(res.redacted).toMatchObject({ pages: 1, glyphs: 5, pictures: 0 });
    const [out] = await pageTexts(res.bytes);
    expect(out).toContain("Cliente: María José");
    expect(out).not.toContain("Núñez");
  });

  it("removes the comments and fields under the area, not the others", async () => {
    const d = await loadDoc(fixture("carta.pdf"));
    const { lines } = await getTextLines(d.id, d.proxy, 0);
    const l = lines[0];
    const area = { x: l.x0 - 2, y: l.y - l.size, w: l.x1 - l.x0 + 4, h: l.size * 1.4 };
    const under = { id: "n1", pageId: "p0", kind: "note", x: l.x0 + 4, y: l.y - 8, w: 20, h: 20, text: "secreto", color: "#f5c518" } as Ann;
    const away = { id: "n2", pageId: "p0", kind: "note", x: 400, y: 700, w: 20, h: 20, text: "visible", color: "#f5c518" } as Ann;
    const res = await buildPdf(pagesOf(d), { [d.id]: d }, [redact("p0", area), under, away]);
    expect(res.redacted!.dropped).toBe(1);
    const doc = await pdfjs.getDocument({ data: res.bytes.slice() }).promise;
    const left = (await (await doc.getPage(1)).getAnnotations()).map((a) => a.contentsObj?.str);
    expect(left).toContain("visible");
    expect(left).not.toContain("secreto");
    await doc.loadingTask.destroy();
  });

  it("redraws a scanned page as a picture, without the words under the area", async () => {
    const d = await loadDoc(fixture("escaneado.pdf"));
    const area = { x: 60, y: 60, w: 200, h: 30 };
    const ocr = {
      [`${d.id}:0`]: [
        { id: "o1", text: "Datos privados", x0: 70, x1: 200, y: 80, size: 12 },
        { id: "o2", text: "Texto que queda", x0: 70, x1: 220, y: 300, size: 12 },
      ],
    };
    // Without a way to draw the page, nothing is written: the old picture must not slip out.
    await expect(buildPdf(pagesOf(d), { [d.id]: d }, [redact("p0", area)], { fields: {}, flatten: false, ocr })).rejects.toBeInstanceOf(
      RedactionError,
    );
    const picture = fixture("logo.png");
    const asked: Box[][] = [];
    const res = await buildPdf(
      pagesOf(d),
      { [d.id]: d },
      [redact("p0", area)],
      { fields: {}, flatten: false, ocr },
      {
        rasterize: async (_doc, _i, areas) => {
          asked.push(areas);
          return { bytes: picture, mime: "image/png", lines: [] };
        },
      },
    );
    expect(asked).toEqual([[area]]);
    expect(res.redacted).toMatchObject({ pages: 1, pictures: 1 });
    // One picture is left on the page: the new one, the size of the logo.
    const out = await PDFDocument.load(res.bytes);
    const images = [...out.context.enumerateIndirectObjects()].filter(
      ([, o]) => o instanceof PDFStream && o.dict.get(PDFName.of("Subtype")) === PDFName.of("Image"),
    );
    expect(images).toHaveLength(1);
    const [, img] = images[0] as [unknown, PDFStream];
    expect(img.dict.get(PDFName.of("Width"))?.toString()).not.toBe("1656");
    const [text] = await pageTexts(res.bytes);
    expect(text).toContain("Texto que queda");
    expect(text).not.toContain("privados");
  });

  it("cuts hidden lines around the areas", () => {
    const line: TextLine = { id: "a", text: "abcdefghij", x0: 0, x1: 100, y: 50, size: 10 };
    const out = cutLines([line], [{ x: 30, y: 40, w: 40, h: 12 }]);
    expect(out.map((l) => l.text)).toEqual(["abc", "hij"]);
    expect(out[1].x0).toBeCloseTo(70);
    expect(cutLines([line], [{ x: 0, y: 200, w: 100, h: 10 }])).toMatchObject([{ text: line.text, x0: 0, x1: 100 }]);
  });

  it("keeps the readable text of a page drawn as a picture, line by line", async () => {
    const d = await loadDoc(fixture("carta.pdf"));
    const glyphs = await glyphsOf(d);
    const { lines } = await getTextLines(d.id, d.proxy, 0);
    const l = lines[0];
    const kept = keptLines(glyphs, [{ x: l.x0 - 2, y: l.y - l.size, w: l.x1 - l.x0 + 4, h: l.size * 1.4 }], "k");
    expect(kept.some((k) => k.text.includes("Estudio"))).toBe(false);
    expect(kept.some((k) => k.text.startsWith("Por medio de la presente"))).toBe(true);
  });

  it("leaves content streams with nothing under the areas as they are", () => {
    const content = new TextEncoder().encode("BT /F1 12 Tf 1 0 0 1 50 700 Tm (Hola) Tj ET");
    const r = redactContent(content, () => null, () => "image", (x, y) => [x, 792 - y], [{ x: 300, y: 300, w: 10, h: 10 }]);
    expect(r.changed).toBe(false);
  });
});

describe("password and permissions", () => {
  const perms: Permissions = { print: "low", copy: false, edit: false, annotate: true, fillForms: true, assemble: false };

  it("writes the permission bits and reads them back", () => {
    expect(permissionFlags(null)).toBe(-4);
    const p = permissionFlags(perms);
    expect(readPermissions(p)).toEqual(perms);
    expect(readPermissions(permissionFlags({ ...perms, print: "high", copy: true }))).toMatchObject({ print: "high", copy: true });
  });

  async function build(security: Security) {
    const d = await loadDoc(fixture("formulario.pdf"));
    const settings = { ...EMPTY_SETTINGS, meta: { ...EMPTY_SETTINGS.meta, title: "Secreto ñ" }, security };
    return (await buildPdf(pagesOf(d), { [d.id]: d }, [], { fields: {}, flatten: false }, { settings })).bytes;
  }

  it("asks for the password, opens with either one, and keeps the limits", async () => {
    const bytes = await build({ userPassword: "abrir ñ", ownerPassword: "dueño", permissions: perms });
    const head = new TextDecoder("latin1").decode(bytes);
    expect(head).toMatch(/\/V 5/);
    expect(head).toMatch(/\/R 6/);
    expect(head).not.toContain("Secreto");
    await expect(pdfjs.getDocument({ data: bytes.slice() }).promise).rejects.toThrow(/password/i);
    await expect(pdfjs.getDocument({ data: bytes.slice(), password: "otra" }).promise).rejects.toThrow(/password/i);
    const doc = await pdfjs.getDocument({ data: bytes.slice(), password: "abrir ñ" }).promise;
    expect(doc.numPages).toBe(2);
    expect((await doc.getMetadata()).info).toMatchObject({ Title: "Secreto ñ" });
    const granted = await doc.getPermissions();
    expect(granted).toContain(pdfjs.PermissionFlag.FILL_INTERACTIVE_FORMS);
    expect(granted).not.toContain(pdfjs.PermissionFlag.COPY);
    await doc.loadingTask.destroy();
    const owner = await pdfjs.getDocument({ data: bytes.slice(), password: "dueño" }).promise;
    expect(owner.numPages).toBe(2);
    await owner.loadingTask.destroy();
    // Pliego opens it again to keep editing.
    expect((await loadDecrypted(bytes, "abrir ñ")).getTitle()).toBe("Secreto ñ");
  });

  it("can limit what is done without asking for a password to open", async () => {
    const bytes = await build({ userPassword: "", ownerPassword: "dueño", permissions: perms });
    const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    expect(doc.numPages).toBe(2);
    expect(await doc.getPermissions()).not.toContain(pdfjs.PermissionFlag.COPY);
    await doc.loadingTask.destroy();
  });
});

describe("hidden data", () => {
  const ALL: Cleanup = { meta: true, comments: true, attachments: true, scripts: true, hiddenText: true, private: true };

  async function annotsOf(bytes: Uint8Array) {
    const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    const list = await (await doc.getPage(1)).getAnnotations();
    await doc.loadingTask.destroy();
    return list.map((a) => a.subtype as string);
  }

  it("finds what the file hides", async () => {
    const d = await loadDoc(fixture("oculto.pdf"));
    const f = inspectPage((await d.lib).getPage(0), 0);
    expect(f).toEqual({ comments: 1, attachments: 1, scripts: 2, hiddenText: 20, private: 2 });
    // A clean file hides nothing.
    const c = await loadDoc(fixture("carta.pdf"));
    expect(inspectPage((await c.lib).getPage(0), 0)).toEqual(NO_FINDINGS);
  });

  it("takes out what was chosen, and keeps the visible text and the web link", async () => {
    const d = await loadDoc(fixture("oculto.pdf"));
    const meta = { title: "", author: "", subject: "", keywords: "" };
    const mine = { id: "n", pageId: "p0", kind: "note", x: 400, y: 400, w: 20, h: 20, text: "mía", color: "#f5c518" } as Ann;
    const { bytes } = await buildPdf(pagesOf(d), { [d.id]: d }, [mine], undefined, { settings: { ...EMPTY_SETTINGS, meta, cleanup: ALL } });
    const [text] = await pageTexts(bytes);
    expect(text).toContain("Las ventas crecieron");
    expect(text).not.toContain("secreta");
    // The note made in Pliego stays; the link to the web stays.
    expect((await annotsOf(bytes)).sort()).toEqual(["Link", "Text"]);
    const raw = await everything(bytes);
    for (const gone of ["revisar con legal", "proveedor", "JavaScript", "historial", "PieceInfo", "LastModified", "Carlos", "/AA"]) {
      expect(raw, gone).not.toContain(gone);
    }
    expect(raw).toContain("example.com");
    const out = await PDFDocument.load(bytes, { updateMetadata: false });
    expect(out.getTitle()).toBeUndefined();
    expect(out.getAuthor()).toBeUndefined();
    expect(out.getCreationDate()).toBeUndefined();
  });

  it("only touches what was chosen", async () => {
    const d = await loadDoc(fixture("oculto.pdf"));
    const none: Cleanup = { ...ALL, meta: false, comments: false, attachments: false, hiddenText: false, private: false };
    const { bytes } = await buildPdf(pagesOf(d), { [d.id]: d }, [], undefined, { settings: { ...EMPTY_SETTINGS, cleanup: none } });
    expect((await pageTexts(bytes))[0]).toContain("secreta");
    expect((await annotsOf(bytes)).sort()).toEqual(["FileAttachment", "Link", "Popup", "Text"]);
    expect(await everything(bytes)).not.toContain("JavaScript");
  });
});

describe("digital signatures", () => {
  it("checks signatures made by another program, RSA and ECDSA", async () => {
    for (const [file, name] of [
      ["firmado-rsa.pdf", "Firmante RSA"],
      ["firmado-ec.pdf", "Firmante EC"],
    ]) {
      const bytes = fixture(file);
      expect(hasSignatures(bytes)).toBe(true);
      const [c, ...more] = await checkSignatures(bytes);
      expect(more).toHaveLength(0);
      expect(c).toMatchObject({ name, status: "valid", reason: "Prueba", selfSigned: true, expired: false });
      expect(c.date).toBeInstanceOf(Date);
    }
    expect(hasSignatures(fixture("carta.pdf"))).toBe(false);
    expect(await checkSignatures(fixture("carta.pdf"))).toEqual([]);
  });

  it("tells a file changed after signing from one added to after signing", async () => {
    const bytes = fixture("firmado-rsa.pdf");
    // A byte of the signed part changed.
    const broken = bytes.slice();
    broken[300] ^= 1;
    expect((await checkSignatures(broken))[0].status).toBe("broken");
    // Something written after the signature, as an incremental update does.
    const later = new Uint8Array([...bytes, ...new TextEncoder().encode("\n1 0 obj\n<< /Cambio true >>\nendobj\n%%EOF\n")]);
    expect((await checkSignatures(later))[0].status).toBe("later");
  });

  it("signs on download: visible, with the reason, and valid", async () => {
    const d = await loadDoc(fixture("formulario.pdf"));
    const signer = await makeSigner({ name: "Ana Díaz Ñuñez", email: "ana@example.com", org: "Estudio" });
    const res = await buildPdf(pagesOf(d), { [d.id]: d }, [], { fields: {}, flatten: false }, {
      sign: { signer, reason: "Apruebo", location: "Lima", pageId: "p0" },
    });
    const [c] = await checkSignatures(res.bytes);
    expect(c).toMatchObject({ name: "Ana Díaz Ñuñez", org: "Estudio", email: "ana@example.com", status: "valid", reason: "Apruebo", location: "Lima" });
    const [text] = await pageTexts(res.bytes);
    expect(text).toContain("Firmado digitalmente por Ana Díaz Ñuñez");
    expect(text).toContain("Motivo: Apruebo");
    // The form is still there, with the signature as one more field.
    const doc = await pdfjs.getDocument({ data: res.bytes.slice() }).promise;
    const kinds = (await (await doc.getPage(1)).getAnnotations()).map((a) => a.fieldType).filter(Boolean);
    expect(kinds).toContain("Sig");
    expect(kinds).toContain("Tx");
    await doc.loadingTask.destroy();
  });

  it("signs a file with a password: the signature stays readable and valid", async () => {
    const d = await loadDoc(fixture("carta.pdf"));
    const signer = await makeSigner({ name: "Ana" });
    const settings = { ...EMPTY_SETTINGS, security: { userPassword: "abc", ownerPassword: "dueño", permissions: null } };
    const res = await buildPdf(pagesOf(d), { [d.id]: d }, [], undefined, { settings, sign: { signer } });
    const [c] = await checkSignatures(res.bytes);
    expect(c.status).toBe("valid");
    await expect(pageTexts(res.bytes)).rejects.toThrow(/password/i);
  });

  it("leaves out the signatures a file had: they no longer stand for it", async () => {
    const d = await loadDoc(fixture("firmado-rsa.pdf"));
    const res = await buildPdf(pagesOf(d), { [d.id]: d }, []);
    expect(res.signaturesDropped).toBe(1);
    expect(await checkSignatures(res.bytes)).toEqual([]);
  });

  it("opens .p12 files, and saves its own certificates as .p12", async () => {
    expect(openP12(fixture("certificado.p12"), "clave").name).toBe("Firmante RSA");
    expect(() => openP12(fixture("certificado.p12"), "mala")).toThrow(CertificateError);
    expect(() => openP12(fixture("carta.pdf"), "clave")).toThrow(CertificateError);
    const mine = await makeSigner({ name: "José Peña" });
    const again = openP12(signerToP12(mine, "secreta"), "secreta");
    expect(again.name).toBe("José Peña");
    expect(again.chain[0].serialNumber).toBe(mine.chain[0].serialNumber);
  });
});

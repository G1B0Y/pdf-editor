import { describe, expect, it } from "vitest";
import * as pdfjs from "pdfjs-dist";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { strFromU8, unzipSync } from "fflate";
import { fixture } from "./helpers";
import { pageContent, type Encode } from "../../src/convert/extract";
import { layoutPages, paragraphText, plainText, type PageContent, type Paragraph, type Piece } from "../../src/convert/layout";
import { buildDocx, documentXml, wordFont } from "../../src/convert/docx";

async function contents(bytes: Uint8Array, encode?: Encode) {
  const pdf = await pdfjs.getDocument({ data: bytes.slice(), fontExtraProperties: true, verbosity: 0 }).promise;
  const pages: PageContent[] = [];
  for (let i = 1; i <= pdf.numPages; i++) pages.push(await pageContent(pdf, i, encode));
  await pdf.loadingTask.destroy();
  return pages;
}

/** Whether a piece of XML is well formed: every tag closed in order, attributes quoted, text escaped. */
function wellFormed(xml: string) {
  const body = xml.replace(/^<\?xml[^?]*\?>/, "");
  const stack: string[] = [];
  const tag = /<(\/?)([\w:.-]+)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>/y;
  let i = 0;
  while (i < body.length) {
    const lt = body.indexOf("<", i);
    const text = body.slice(i, lt < 0 ? body.length : lt);
    if (/&(?!(amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);)/i.test(text)) return false;
    if (lt < 0) break;
    tag.lastIndex = lt;
    const m = tag.exec(body);
    if (!m) return false;
    if (m[1]) {
      if (stack.pop() !== m[2]) return false;
    } else if (!m[4]) stack.push(m[2]);
    i = tag.lastIndex;
  }
  return stack.length === 0 && body.trim().startsWith("<");
}

const texts = (p: Paragraph) => paragraphText(p).map((r) => r.text).join("");
const paragraphs = (pages: PageContent[]) =>
  layoutPages(pages).flatMap((p) => p.blocks.filter((b): b is Paragraph => b.kind === "text"));

/** A letter: centred title, a justified paragraph with a hyphenated word, a list, two columns, red text. */
async function letter() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const sans = await doc.embedFont(StandardFonts.HelveticaBold);
  const serif = await doc.embedFont(StandardFonts.TimesRoman);
  const italic = await doc.embedFont(StandardFonts.TimesRomanItalic);
  const title = "Acta de entrega";
  page.drawText(title, { x: (595 - sans.widthOfTextAtSize(title, 18)) / 2, y: 780, size: 18, font: sans });
  const body = [
    "Se deja constancia de que el equipo fue entregado en buen estado y con todos sus acce-",
    "sorios, segun lo acordado entre las partes en la reunion del lunes pasado por la tarde.",
    "La garantia cubre doce meses.",
  ];
  // Justified: every full line stretched to the same width with word spacing.
  const width = 480;
  body.forEach((line, i) => {
    const words = line.split(" ");
    const natural = serif.widthOfTextAtSize(line.replace(/ /g, ""), 11);
    const last = i === body.length - 1;
    const gap = last ? serif.widthOfTextAtSize(" ", 11) : (width - natural) / (words.length - 1);
    let x = 57;
    for (const w of words) {
      page.drawText(w, { x, y: 730 - i * 14, size: 11, font: serif });
      x += serif.widthOfTextAtSize(w, 11) + gap;
    }
  });
  page.drawText("1. Primer punto", { x: 57, y: 670, size: 11, font: serif });
  page.drawText("2. Segundo punto", { x: 57, y: 656, size: 11, font: serif });
  page.drawText("Producto", { x: 57, y: 620, size: 11, font: serif });
  page.drawText("Precio", { x: 400, y: 620, size: 11, font: serif });
  page.drawText("Nota importante", { x: 57, y: 590, size: 11, font: italic, color: rgb(0.8, 0, 0) });
  return doc.save();
}

describe("text layout", () => {
  it("rebuilds lines, paragraphs, alignment, lists and columns from a page", async () => {
    const pages = await contents(await letter());
    const ps = paragraphs(pages);
    expect(ps.map(texts)).toEqual([
      "Acta de entrega",
      "Se deja constancia de que el equipo fue entregado en buen estado y con todos sus accesorios, segun lo acordado entre las partes en la reunion del lunes pasado por la tarde. La garantia cubre doce meses.",
      "1. Primer punto",
      "2. Segundo punto",
      "Producto\tPrecio",
      "Nota importante",
    ]);
    expect(ps[0].align).toBe("center");
    expect(ps[1].align).toBe("both");
    expect(ps[1].lines).toHaveLength(3);
    expect(ps[4].lines[0].tabs[0]).toBeCloseTo(400, 0);
    const note = paragraphText(ps[5])[0];
    expect(note).toMatchObject({ italic: true, family: "serif", color: "#cc0000" });
    expect(paragraphText(ps[0])[0]).toMatchObject({ bold: true, family: "sans" });
  });

  it("writes plain text line by line, with blank lines between paragraphs and pages", async () => {
    const pages = await contents(await letter());
    const txt = plainText(layoutPages([...pages, ...pages]));
    expect(txt).toContain("Acta de entrega\n\nSe deja constancia");
    expect(txt).toContain("con todos sus acce-\nsorios");
    expect(txt).toContain("Producto    Precio");
    expect(txt.split("Acta de entrega")).toHaveLength(3);
    expect(txt).toMatch(/Nota importante\n\n\nActa de entrega/);
  });

  it("keeps paragraphs apart when the spacing or the left edge changes", () => {
    const piece = (str: string, x: number, y: number): Piece => ({ str, x, y, w: str.length * 5, size: 10, font: "Arial", family: "sans", bold: false, italic: false });
    const page: PageContent = {
      width: 400,
      height: 400,
      pictures: [],
      pieces: [
        piece("Una linea larga que llena el ancho de la caja de texto", 40, 50),
        piece("y sigue aqui.", 40, 62),
        piece("Otro parrafo despues de un espacio grande.", 40, 100),
        piece("Una cita con sangria.", 80, 112),
      ],
    };
    const ps = paragraphs([page]);
    expect(ps.map(texts)).toEqual(["Una linea larga que llena el ancho de la caja de texto y sigue aqui.", "Otro parrafo despues de un espacio grande.", "Una cita con sangria."]);
    expect(ps[1].before).toBeGreaterThan(ps[2].before);
  });

  it("finds nothing on a page without text", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([300, 300]);
    const pages = await contents(await doc.save());
    expect(pages[0].pieces).toEqual([]);
    expect(plainText(layoutPages(pages))).toBe("");
  });
});

describe("pictures", () => {
  it("passes each drawn picture to the encoder at no more than 200 ppi of its size", async () => {
    const calls: Array<[number, number, number, number]> = [];
    const encode: Encode = async (img, w, h) => {
      calls.push([img.width, img.height, Math.round(w), Math.round(h)]);
      return { bytes: new Uint8Array([1, 2, 3]), mime: "image/jpeg" };
    };
    const pages = await contents(fixture("fotos.pdf"), encode);
    expect(calls).toHaveLength(2);
    expect(calls[0].slice(0, 2)).toEqual([2000, 1400]);
    // Drawn 475×332 pt: 200 ppi of that is about 1319×922 pixels.
    expect(calls[0][2]).toBeGreaterThan(1300);
    expect(calls[0][2]).toBeLessThan(1340);
    const pic = pages[0].pictures[0];
    expect(pic.w).toBeCloseTo(475, 0);
    expect(pic.h).toBeCloseTo(332, 0);
    const layout = layoutPages(pages)[0];
    // Word's margins leave room for the picture, which is wider than the text.
    expect(layout.right).toBeCloseTo(pic.x + pic.w, 0);
    const xml = documentXml([layout], []);
    const emu = Number(xml.match(/<wp:extent cx="(\d+)"/)![1]);
    expect(emu / 12700).toBeCloseTo(475, 0);
    const blocks = layout.blocks;
    expect(blocks.map((b) => b.kind)).toEqual(["text", "text", "picture"]);
  });

  it("leaves pictures out when there is no encoder or it fails", async () => {
    expect((await contents(fixture("fotos.pdf")))[0].pictures).toEqual([]);
    expect((await contents(fixture("fotos.pdf"), async () => null))[0].pictures).toEqual([]);
  });
});

describe("Word document", () => {
  it("names fonts the way Word knows them", () => {
    expect(wordFont("ABCDEF+Helvetica-Bold", "sans")).toBe("Arial");
    expect(wordFont("Times-Roman", "serif")).toBe("Times New Roman");
    expect(wordFont("Courier", "mono")).toBe("Courier New");
    expect(wordFont("BAAAAA+LiberationSerif", "serif")).toBe("Liberation Serif");
    expect(wordFont("Calibri,Bold", "sans")).toBe("Calibri");
    expect(wordFont("g_d0_f1", "serif")).toBe("Times New Roman");
    expect(wordFont("", "sans")).toBe("Arial");
  });

  it("writes a package Word opens: parts, styles, one section per page, pictures", async () => {
    const encode: Encode = async () => ({ bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), mime: "image/jpeg" });
    const pages = [...(await contents(await letter())), ...(await contents(fixture("fotos.pdf"), encode))];
    const zip = unzipSync(buildDocx(layoutPages(pages), "Acta <1> & más"));
    expect(Object.keys(zip).sort()).toEqual(
      [
        "[Content_Types].xml",
        "_rels/.rels",
        "docProps/app.xml",
        "docProps/core.xml",
        "word/_rels/document.xml.rels",
        "word/document.xml",
        "word/media/image1.jpeg",
        "word/media/image2.jpeg",
        "word/styles.xml",
      ].sort(),
    );
    const xml = strFromU8(zip["word/document.xml"]);
    for (const [name, part] of Object.entries(zip)) if (/\.(xml|rels)$/.test(name)) expect(wellFormed(strFromU8(part)), name).toBe(true);
    expect(strFromU8(zip["docProps/core.xml"])).toContain("Acta &lt;1&gt; &amp; más");
    expect(xml.match(/<w:sectPr>/g)).toHaveLength(3);
    expect(xml.match(/<w:type w:val="nextPage"\/>/g)).toHaveLength(2);
    expect(xml).toContain('<w:jc w:val="center"/>');
    expect(xml).toContain('<w:jc w:val="both"/>');
    expect(xml).toContain('<w:color w:val="CC0000"/>');
    expect(xml).toContain('<w:rFonts w:ascii="Arial"');
    expect(xml).toContain("accesorios");
    expect(xml).toContain('<w:tab w:val="left"');
    expect(xml.match(/<pic:pic>/g)).toHaveLength(2);
    expect(strFromU8(zip["word/_rels/document.xml.rels"])).toContain('Target="media/image1.jpeg"');
    expect(strFromU8(zip["[Content_Types].xml"])).toContain('Extension="jpeg"');
  });

  it("drops characters XML does not allow", () => {
    const page: PageContent = {
      width: 300,
      height: 300,
      pictures: [],
      pieces: [{ str: "a\u0001b\u0000c\uFFFE", x: 30, y: 40, w: 20, size: 10, font: "Arial", family: "sans", bold: false, italic: false }],
    };
    const xml = documentXml(layoutPages([page]));
    expect(xml).toContain("<w:t xml:space=\"preserve\">abc</w:t>");
  });
});

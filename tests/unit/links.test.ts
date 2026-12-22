import { describe, expect, it } from "vitest";
import * as pdfjs from "pdfjs-dist";
import { PDFDocument } from "pdf-lib";
import { fixture, loadDoc } from "./helpers";
import { buildPdf } from "../../src/lib/export";
import { normalizeUrl, readLinks, safeUrl } from "../../src/links/links";
import { findLinks } from "../../src/links/detect";
import { glyphsFromItems, type Measure } from "../../src/annotations/highlightText";
import { indexPage } from "../../src/search/search";
import type { LinkAnn } from "../../src/annotations/types";
import type { PageRef, SourceDoc } from "../../src/store";

// enlaces.pdf: page 1 links to a web page, to page 3 (explicit destination) and to page 2 (a named one);
// page 3 links back to page 1. Page 1 also has an e-mail and a "www." address written without links.

const refs = (doc: SourceDoc, order = doc.sizes.map((_, i) => i)): PageRef[] =>
  order.map((index, k) => ({ id: `${doc.id}-${k}`, docId: doc.id, index, rotation: 0 }));

/** Each page's links as a reader sees them: the web address, or the number (from 1) of the page they lead to. */
async function linksOf(bytes: Uint8Array) {
  const pdf = await pdfjs.getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
  const out: Array<Array<{ url?: string; page?: number; rect: number[] }>> = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const anns = (await (await pdf.getPage(i)).getAnnotations()) as Array<{ subtype: string; url?: string; dest?: unknown; rect: number[] }>;
    const list = [];
    for (const a of anns.filter((x) => x.subtype === "Link")) {
      let page: number | undefined;
      if (a.dest) {
        const dest = typeof a.dest === "string" ? await pdf.getDestination(a.dest) : (a.dest as unknown[]);
        page = dest ? (await pdf.getPageIndex(dest[0] as { num: number; gen: number })) + 1 : undefined;
      }
      list.push({ ...(a.url ? { url: a.url } : {}), ...(page ? { page } : {}), rect: a.rect });
    }
    out.push(list);
  }
  await pdf.loadingTask.destroy();
  return out;
}

describe("links of the file", () => {
  it("reads where each link is and where it leads, names included", async () => {
    const lib = await PDFDocument.load(fixture("enlaces.pdf"));
    const links = readLinks(lib, 0, 0);
    expect(links.map((l) => l.url ?? l.page)).toEqual(["https://pliego.example.org/guia", 2, 1]);
    // Page space: from the top of the page.
    expect(links[1].box.y).toBeCloseTo(842 - 682, 1);
    expect(links[1].box.h).toBeCloseTo(15, 1);
    expect(readLinks(lib, 2, 0).map((l) => l.page)).toEqual([0]);
  });

  it("keeps links to pages right when the pages change order", async () => {
    const doc = await loadDoc(fixture("enlaces.pdf"), "enlaces.pdf");
    // The new order: page 3, page 1, page 2.
    const { bytes } = await buildPdf(refs(doc, [2, 0, 1]), { [doc.id]: doc });
    const links = await linksOf(bytes);
    expect(links[0].map((l) => l.page)).toEqual([2]);
    expect(links[1].map((l) => l.url ?? l.page)).toEqual(["https://pliego.example.org/guia", 1, 3]);
    // The old page objects the links pointed at are not left in the file.
    const out = await PDFDocument.load(bytes);
    const pagesInFile = out.context.enumerateIndirectObjects().filter(([, o]) => o.toString().includes("/Type /Page\n") || o.toString().includes("/Type /Page "));
    expect(pagesInFile.length).toBe(3);
  });

  it("drops a link whose page was left out", async () => {
    const doc = await loadDoc(fixture("enlaces.pdf"), "enlaces.pdf");
    const { bytes } = await buildPdf(refs(doc, [0, 1]), { [doc.id]: doc });
    const links = await linksOf(bytes);
    expect(links[0].map((l) => l.url ?? l.page)).toEqual(["https://pliego.example.org/guia", 2]);
  });

  it("writes new links, and changes or takes out the file's own", async () => {
    const doc = await loadDoc(fixture("enlaces.pdf"), "enlaces.pdf");
    const pages = refs(doc);
    const lib = await doc.lib;
    const [web, toP3] = readLinks(lib, 0, 0);
    const anns: LinkAnn[] = [
      { id: "l1", pageId: pages[0].id, kind: "link", x: 60, y: 230, w: 200, h: 16, url: "mailto:contacto@pliego.pe" },
      { id: "l2", pageId: pages[1].id, kind: "link", x: 60, y: 60, w: 100, h: 20, page: pages[2].id },
      // The web link now leads elsewhere; the one to page 3 is taken out.
      { id: "l3", pageId: pages[0].id, kind: "link", ...web.box, url: "https://otro.example.com/", origin: { rect: web.rect } },
      { id: "l4", pageId: pages[0].id, kind: "link", ...toP3.box, page: pages[2].id, origin: { rect: toP3.rect, removed: true } },
    ];
    const { bytes } = await buildPdf(pages, { [doc.id]: doc }, anns);
    const links = await linksOf(bytes);
    expect(links[0].map((l) => l.url ?? l.page).sort()).toEqual([2, "https://otro.example.com/", "mailto:contacto@pliego.pe"].sort());
    expect(links[1].map((l) => l.page)).toEqual([3]);
    const mail = links[0].find((l) => l.url?.startsWith("mailto:"))!;
    expect(mail.rect[0]).toBeCloseTo(60, 1);
    expect(mail.rect[3]).toBeCloseTo(842 - 230, 1);
  });

  it("places links right on a turned or cropped page", async () => {
    const doc = await loadDoc(fixture("rotado.pdf"), "rotado.pdf");
    const page = refs(doc)[0];
    const size = doc.sizes[0];
    const box = { x: 20, y: 30, w: 50, h: 10 };
    const crop = { x: 10, y: 10, w: size.width - 20, h: size.height - 20 };
    const { bytes } = await buildPdf([{ ...page, crop }], { [doc.id]: doc }, [{ id: "l", pageId: page.id, kind: "link", ...box, url: "https://a.example.com" }]);
    const out = await PDFDocument.load(bytes);
    const again = readLinks(out, 0, size.rotate);
    expect(again).toHaveLength(1);
    // Read on the cropped page: the same place, less the part cut off.
    expect(again[0].box.x).toBeCloseTo(box.x - 10, 1);
    expect(again[0].box.y).toBeCloseTo(box.y - 10, 1);
    expect(again[0].box.w).toBeCloseTo(50, 1);
  });
});

describe("addresses", () => {
  it("turns what people type into an address a browser opens", () => {
    expect(normalizeUrl("www.ejemplo.pe")).toBe("https://www.ejemplo.pe");
    expect(normalizeUrl("ejemplo.pe/ruta?a=1")).toBe("https://ejemplo.pe/ruta?a=1");
    expect(normalizeUrl("https://pliego.example.org")).toBe("https://pliego.example.org");
    expect(normalizeUrl("contacto@pliego.pe")).toBe("mailto:contacto@pliego.pe");
    expect(normalizeUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeUrl("file:///etc/passwd")).toBeNull();
    expect(normalizeUrl("hola")).toBeNull();
    expect(safeUrl("javascript:alert(1)")).toBe(false);
    expect(safeUrl("mailto:a@b.pe")).toBe(true);
  });

  it("finds web addresses and e-mails in the text, without the sentence's punctuation", () => {
    const even: Measure = (text) => [...text].map(() => 1);
    const line = "Escríbenos a Contacto@Pliego.pe o visita www.Ejemplo.pe/Guia, y https://a.example.org/x_(y).";
    const glyphs = glyphsFromItems(
      [{ str: line, transform: [12, 0, 0, 12, 50, 500], width: line.length * 6, fontName: "f1" }],
      { f1: { fontFamily: "sans-serif", ascent: 0.9, descent: -0.2 } },
      [1, 0, 0, -1, 0, 600],
      even,
    );
    const found = findLinks(indexPage(glyphs), glyphs);
    expect(found.map((f) => f.url)).toEqual(["mailto:Contacto@Pliego.pe", "https://www.Ejemplo.pe/Guia", "https://a.example.org/x_(y)"]);
    expect(found[0].rects).toHaveLength(1);
  });
});

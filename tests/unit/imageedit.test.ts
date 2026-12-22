import { describe, expect, it } from "vitest";
import { PDFDocument, degrees } from "pdf-lib";
import { fixture } from "./helpers";
import { editPageImages, pageImages } from "../../src/imageedit/content";
import { decodeImage } from "../../src/imageedit/decode";
import { pageContentBytes } from "../../src/textedit/pdfPage";

/** A page with the logo drawn twice: plain, and turned a quarter. Optionally the page itself is turned. */
async function twoLogos(rotate = 0) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([400, 300]);
  const png = await doc.embedPng(fixture("logo.png"));
  page.drawImage(png, { x: 50, y: 150, width: 100, height: 50 });
  page.drawImage(png, { x: 300, y: 50, width: 100, height: 40, rotate: degrees(90) });
  if (rotate) page.setRotation(degrees(rotate));
  // Embedded pictures are written into the file when it is flushed.
  await doc.flush();
  return doc;
}

const close = (a: { x: number; y: number; w: number; h: number }, b: typeof a) => {
  for (const k of ["x", "y", "w", "h"] as const) expect(a[k]).toBeCloseTo(b[k], 2);
};

describe("pictures of the page", () => {
  it("finds each picture with its box in page space", async () => {
    const doc = await twoLogos();
    const imgs = pageImages(doc.getPage(0), 0);
    expect(imgs).toHaveLength(2);
    close(imgs[0].box, { x: 50, y: 100, w: 100, h: 50 });
    // Turned a quarter about its lower-left corner: 40 wide, 100 tall, to the left of x = 300.
    close(imgs[1].box, { x: 260, y: 150, w: 40, h: 100 });
    expect(imgs[0].name).toBeTruthy();
    expect(imgs[0].width).toBeGreaterThan(0);
  });

  it("moves and resizes a picture without touching anything else", async () => {
    const doc = await twoLogos();
    const page = doc.getPage(0);
    const before = pageContentBytes(page).length;
    expect(editPageImages(page, 0, [{ n: 1, to: { x: 10, y: 20, w: 80, h: 200 } }])).toBe(1);
    const after = pageImages(page, 0);
    close(after[0].box, { x: 50, y: 100, w: 100, h: 50 });
    close(after[1].box, { x: 10, y: 20, w: 80, h: 200 });
    expect(pageContentBytes(page).length).toBeGreaterThan(before);
    // Saved and read again, it is the same.
    const again = await PDFDocument.load(await doc.save());
    close(pageImages(again.getPage(0), 0)[1].box, { x: 10, y: 20, w: 80, h: 200 });
  });

  it("works the same on a page turned by its /Rotate", async () => {
    for (const r of [90, 180, 270]) {
      const doc = await twoLogos(r);
      const page = doc.getPage(0);
      const imgs = pageImages(page, r);
      const to = { x: imgs[0].box.x + 15, y: imgs[0].box.y + 5, w: imgs[0].box.w * 2, h: imgs[0].box.h };
      editPageImages(page, r, [{ n: 0, to }]);
      close(pageImages(page, r)[0].box, to);
    }
  });

  it("takes a picture out", async () => {
    const doc = await twoLogos();
    const page = doc.getPage(0);
    editPageImages(page, 0, [{ n: 0, remove: true }]);
    const left = pageImages(page, 0);
    expect(left).toHaveLength(1);
    close(left[0].box, { x: 260, y: 150, w: 40, h: 100 });
  });

  it("finds pictures written inside the content", async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([200, 200]);
    const ctx = doc.context;
    const pixels = "ff0000 00ff00 0000ff ffffff".replace(/ /g, "");
    page.node.set(
      (await import("pdf-lib")).PDFName.of("Contents"),
      ctx.register(ctx.stream(`q 40 0 0 20 10 30 cm BI /W 2 /H 2 /CS /RGB /BPC 8 /F /AHx ID ${pixels}> EI Q`)),
    );
    const imgs = pageImages(page, 0);
    expect(imgs).toHaveLength(1);
    expect(imgs[0].name).toBeNull();
    expect([imgs[0].width, imgs[0].height]).toEqual([2, 2]);
    close(imgs[0].box, { x: 10, y: 150, w: 40, h: 20 });
    editPageImages(page, 0, [{ n: 0, to: { x: 0, y: 0, w: 20, h: 10 } }]);
    close(pageImages(page, 0)[0].box, { x: 0, y: 0, w: 20, h: 10 });
  });

  it("reads the pixels of JPEG and PNG pictures", async () => {
    const fotos = await PDFDocument.load(fixture("fotos.pdf"));
    const page = fotos.getPage(0);
    const [img] = pageImages(page, 0);
    const { imageStream } = await import("../../src/imageedit/content");
    const jpeg = decodeImage(fotos, imageStream(page, img.name!));
    expect(jpeg).toMatchObject({ kind: "jpeg", width: 2000, height: 1400, alpha: null });

    const logos = await twoLogos();
    const p2 = logos.getPage(0);
    const png = decodeImage(logos, imageStream(p2, pageImages(p2, 0)[0].name!));
    expect(png?.kind).toBe("raw");
    expect(png!.alpha === null || png!.alpha.length === png!.width * png!.height).toBe(true);
  });
});

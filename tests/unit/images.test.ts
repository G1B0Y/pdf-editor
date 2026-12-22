import { describe, expect, it } from "vitest";
import { PDFDocument, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import { fixture } from "./helpers";
import { imagePdf, isImageFile, jpegOrientation } from "../../src/convert/images";


/** The drawing commands of the page's content. */
async function pageOps(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes);
  const page = doc.getPage(0);
  const text: string[] = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects())
    if (obj instanceof PDFRawStream && !obj.dict.get(doc.context.obj("Subtype") as never)) {
      const data = decodePDFRawStream(obj).decode();
      text.push(new TextDecoder("latin1").decode(data));
    }
  return { page, ops: text.join("\n") };
}

describe("pictures as pages", () => {
  it("knows picture files by type or by name", () => {
    expect(isImageFile({ name: "a.jpg", type: "image/jpeg" })).toBe(true);
    expect(isImageFile({ name: "FOTO.JPEG", type: "" })).toBe(true);
    expect(isImageFile({ name: "a.webp", type: "image/webp" })).toBe(true);
    expect(isImageFile({ name: "a.svg", type: "image/svg+xml" })).toBe(false);
    expect(isImageFile({ name: "a.pdf", type: "application/pdf" })).toBe(false);
    expect(isImageFile({ name: "raro.png", type: "application/octet-stream" })).toBe(false);
  });

  it("reads which way a camera picture is meant to be seen", () => {
    expect(jpegOrientation(fixture("girada.jpg"))).toBe(6);
    expect(jpegOrientation(fixture("logo.png"))).toBe(1);
    expect(jpegOrientation(new Uint8Array([0xff, 0xd8, 0xff]))).toBe(1);
  });

  it("makes a page of the picture's proportions, its long side as long as an A4 sheet", async () => {
    const { page, ops } = await pageOps(await imagePdf(fixture("logo.png"), "image/png", "Logo"));
    const png = fixture("logo.png");
    const w = (png[16] << 24) | (png[17] << 16) | (png[18] << 8) | png[19];
    const h = (png[20] << 24) | (png[21] << 16) | (png[22] << 8) | png[23];
    const { width, height } = page.getSize();
    expect(Math.max(width, height)).toBeCloseTo(842, 3);
    expect(width / height).toBeCloseTo(w / h, 3);
    expect(ops).toMatch(/\/Im-?\d* Do/);
  });

  it("turns a sideways camera picture upright", async () => {
    // 60×40 pixels, left half red, saved with orientation 6 ("turn a quarter clockwise").
    const bytes = await imagePdf(fixture("girada.jpg"), "image/jpeg", "Girada", 6);
    const { page, ops } = await pageOps(bytes);
    const { width, height } = page.getSize();
    expect(height).toBeCloseTo(842, 3);
    expect(width).toBeCloseTo(842 * (40 / 60), 3);
    // x = ih·v, y = iw·(1 − u): the picture's top row runs down the right edge.
    expect(ops).toMatch(new RegExp(`0 -842 ${(842 * 40 / 60).toFixed(2).replace(/0+$/, "")}\\d* 0 0 842 cm`));
    const doc = await PDFDocument.load(bytes);
    expect(doc.getTitle()).toBe("Girada");
  });

  it("refuses bytes that are not the picture they claim to be", async () => {
    await expect(imagePdf(new Uint8Array([1, 2, 3, 4]), "image/jpeg", "x")).rejects.toThrow();
  });
});

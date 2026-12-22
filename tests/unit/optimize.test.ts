import { describe, expect, it } from "vitest";
import { unzlibSync, zlibSync } from "fflate";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef } from "pdf-lib";
import { compressPlain, dedupe, drawnSizes, optimize, rawPixels, shrinkImages, unpredict, type Codec, type Source } from "../../src/convert/optimize";
import { buildPdf } from "../../src/lib/export";
import { EMPTY_SETTINGS } from "../../src/pages/types";
import { fixture, loadDoc } from "./helpers";

/** Pixels that do not compress well, as in a photograph. */
function photo(w: number, h: number, channels: number) {
  const px = new Uint8Array(w * h * channels);
  let s = 2463534242;
  for (let i = 0; i < px.length; i++) {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    px[i] = s & 0xff;
  }
  return px;
}

function addImage(doc: PDFDocument, w: number, h: number, extra: Record<string, unknown> = {}, pixels = photo(w, h, 3)) {
  const stream = doc.context.flateStream(pixels, {
    Type: "XObject",
    Subtype: "Image",
    Width: w,
    Height: h,
    ColorSpace: "DeviceRGB",
    BitsPerComponent: 8,
    ...extra,
  });
  return doc.context.register(stream);
}

/** A page that shows the image over all of it. */
function showOn(doc: PDFDocument, ref: PDFRef, size: [number, number] = [595, 842]) {
  const page = doc.addPage(size);
  const name = page.node.newXObject("Im", ref);
  const content = doc.context.flateStream(`q ${size[0]} 0 0 ${size[1]} 0 0 cm /${name.decodeText()} Do Q`);
  page.node.set(PDFName.of("Contents"), doc.context.register(content));
  return page;
}

/** A codec that records what it was asked and answers with a small stand-in JPEG. */
function fakeCodec() {
  const calls: Array<{ src: Source; w: number; h: number; tw: number; th: number; quality: number }> = [];
  const codec: Codec = async (src, w, h, tw, th, quality) => {
    calls.push({ src, w, h, tw, th, quality });
    return new Uint8Array([0xff, 0xd8, 0xff, 0xd9, tw & 0xff, th & 0xff]);
  };
  return { calls, codec };
}

const images = (doc: PDFDocument) =>
  [...doc.context.enumerateIndirectObjects()].filter(([, o]) => o instanceof PDFRawStream && o.dict.get(PDFName.of("Subtype"))?.toString() === "/Image");

describe("making a PDF lighter", () => {
  it("undoes PNG predictors row by row", () => {
    // Two rows of 2 RGB pixels: one with Sub, one with Paeth.
    const rows = [
      [10, 20, 30, 15, 25, 35],
      [11, 22, 33, 200, 100, 50],
    ];
    const sub = [1, ...rows[0].map((v, i) => (i < 3 ? v : v - rows[0][i - 3]) & 0xff)];
    const paeth = [4, ...rows[1].map((v, i) => {
      const a = i >= 3 ? rows[1][i - 3] : 0;
      const b = rows[0][i];
      const c = i >= 3 ? rows[0][i - 3] : 0;
      const p = a + b - c;
      const pa = Math.abs(p - a);
      const pb = Math.abs(p - b);
      const pc = Math.abs(p - c);
      return (v - (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 0xff;
    })];
    expect([...unpredict(Uint8Array.from([...sub, ...paeth]), 2, 3)!]).toEqual([...rows[0], ...rows[1]]);
    expect(unpredict(Uint8Array.from([9, 1, 2, 3]), 1, 3)).toBeNull();
  });

  it("reads the samples of raw and Flate images, with or without predictors", async () => {
    const doc = await PDFDocument.create();
    const px = photo(4, 3, 3);
    const plain = doc.context.register(doc.context.stream(px, { Subtype: "Image", Width: 4, Height: 3, BitsPerComponent: 8 }));
    const flat = addImage(doc, 4, 3, {}, px);
    const rows: number[] = [];
    for (let y = 0; y < 3; y++) rows.push(2, ...px.slice(y * 12, y * 12 + 12).map((v, i) => (y ? v - px[(y - 1) * 12 + i] : v) & 0xff));
    const predicted = doc.context.register(
      PDFRawStream.of(
        doc.context.obj({ Subtype: "Image", Width: 4, Height: 3, BitsPerComponent: 8, Filter: "FlateDecode", DecodeParms: { Predictor: 12, Columns: 4, Colors: 3 } }) as PDFDict,
        zlibSync(Uint8Array.from(rows)),
      ),
    );
    for (const ref of [plain, flat, predicted]) expect([...rawPixels(doc, doc.context.lookup(ref) as PDFRawStream, 3)!]).toEqual([...px]);
  });

  it("makes big pictures smaller, in JPEG, and leaves masks, small and odd ones alone", async () => {
    const doc = await PDFDocument.create();
    const big = addImage(doc, 3000, 2000);
    showOn(doc, big);
    // An image with a soft mask: the picture changes, its mask stays exact.
    const mask = addImage(doc, 3000, 2000, { ColorSpace: "DeviceGray" }, photo(3000, 2000, 1));
    const masked = addImage(doc, 3000, 2000, { SMask: mask });
    // A colour key names exact colours; a tiny logo is not worth it; CMYK is not redrawn.
    const keyed = addImage(doc, 1000, 1000, { Mask: [0, 0, 0, 0, 0, 0] });
    const tiny = addImage(doc, 40, 40);
    const cmyk = addImage(doc, 1000, 1000, { ColorSpace: "DeviceCMYK" }, photo(1000, 1000, 4));
    const icc = doc.context.register(doc.context.flateStream(new Uint8Array(200), { N: 3 }));
    const profiled = addImage(doc, 2000, 2000, { ColorSpace: [PDFName.of("ICCBased"), icc] });
    for (const r of [mask, masked, keyed, tiny, cmyk, profiled]) expect(doc.context.lookup(r)).toBeTruthy();

    const { calls, codec } = fakeCodec();
    const r = await shrinkImages(doc, "balanced", codec);
    // The page is 842 pt tall: 11.7 inches at 150 ppp is 1754 pixels on the longest side.
    expect(r.images).toBe(3);
    const bigNow = doc.context.lookup(big) as PDFRawStream;
    expect(bigNow.dict.get(PDFName.of("Filter"))).toBe(PDFName.of("DCTDecode"));
    expect((bigNow.dict.get(PDFName.of("Width")) as PDFNumber).asNumber()).toBe(1754);
    expect((bigNow.dict.get(PDFName.of("Height")) as PDFNumber).asNumber()).toBe(1169);
    expect(calls[0]).toMatchObject({ w: 3000, h: 2000, tw: 1754, th: 1169, quality: 0.72 });
    expect(calls[0].src.kind).toBe("raw");
    // The mask stays as it was, and the masked picture still points at it.
    expect((doc.context.lookup(mask) as PDFRawStream).dict.get(PDFName.of("Filter"))).toBe(PDFName.of("FlateDecode"));
    expect((doc.context.lookup(masked) as PDFRawStream).dict.get(PDFName.of("SMask"))).toBe(mask);
    for (const r of [keyed, tiny, cmyk]) expect((doc.context.lookup(r) as PDFRawStream).dict.get(PDFName.of("Filter"))).toBe(PDFName.of("FlateDecode"));
    // An RGB profile still applies to the JPEG.
    expect((doc.context.lookup(profiled) as PDFRawStream).dict.get(PDFName.of("ColorSpace"))).toBeInstanceOf(PDFArray);
    expect(r.saved).toBeGreaterThan(10_000_000);
  });

  it("knows how big each picture is drawn, also inside forms, and sizes it for that", async () => {
    const doc = await PDFDocument.create();
    const photoRef = addImage(doc, 2000, 1500);
    const page = doc.addPage([595, 842]);
    // Drawn 200 × 150 pt inside a form XObject that is scaled by half: 100 × 75 pt on the page.
    const form = doc.context.register(
      doc.context.flateStream("q 200 0 0 150 0 0 cm /P Do Q", {
        Type: "XObject",
        Subtype: "Form",
        BBox: [0, 0, 200, 150],
        Matrix: [0.5, 0, 0, 0.5, 0, 0],
        Resources: { XObject: { P: photoRef } },
      }),
    );
    page.node.set(PDFName.of("Resources"), doc.context.obj({ XObject: { F: form } }));
    page.node.set(PDFName.of("Contents"), doc.context.register(doc.context.flateStream("q 1 0 0 1 50 600 cm /F Do Q BI /W 1 /H 1 /BPC 8 /CS /G ID \x00 EI")));
    const size = drawnSizes(doc).get(photoRef)!;
    expect(size.w).toBeCloseTo(100);
    expect(size.h).toBeCloseTo(75);
    const { calls, codec } = fakeCodec();
    await shrinkImages(doc, "balanced", codec);
    // 100 pt at 150 ppp is about 208 pixels wide.
    expect(calls[0]).toMatchObject({ tw: 208, th: 156 });
  });

  it("keeps the picture when the JPEG would not be smaller, or the codec cannot", async () => {
    const doc = await PDFDocument.create();
    // Flat colour compresses to almost nothing with Flate: a JPEG of it is no gain.
    const flat = addImage(doc, 2000, 2000, {}, new Uint8Array(2000 * 2000 * 3).fill(200));
    const noisy = addImage(doc, 2000, 2000);
    const before = (doc.context.lookup(flat) as PDFRawStream).contents;
    const r = await shrinkImages(doc, "strong", async (_s, _w, _h, tw) => (tw > 0 ? null : null));
    expect(r.images).toBe(0);
    expect((doc.context.lookup(flat) as PDFRawStream).contents).toBe(before);
    expect((doc.context.lookup(noisy) as PDFRawStream).dict.get(PDFName.of("Filter"))).toBe(PDFName.of("FlateDecode"));
  });

  it("keeps one copy of the same picture repeated across merged files", async () => {
    const parts = await Promise.all(
      [0, 1, 2].map(async () => {
        const d = await PDFDocument.create();
        showOn(d, addImage(d, 300, 300));
        return d;
      }),
    );
    const out = await PDFDocument.create();
    for (const d of parts) for (const p of await out.copyPages(d, [0])) out.addPage(p);
    expect(images(out)).toHaveLength(3);
    const saved = dedupe(out);
    expect(saved).toBeGreaterThan(2 * 260_000);
    expect(images(out)).toHaveLength(1);
    const back = await PDFDocument.load(await out.save());
    const refs = back.getPages().map((p) => p.node.Resources()!.lookup(PDFName.of("XObject"), PDFDict).values()[0]);
    expect(new Set(refs.map(String)).size).toBe(1);
  });

  it("compresses parts saved without compression, but not the XMP metadata", async () => {
    const doc = await PDFDocument.create();
    const text = "BT /F1 12 Tf 72 720 Td (Hola) Tj ET\n".repeat(200);
    const content = doc.context.register(doc.context.stream(text));
    const xmp = doc.context.register(doc.context.stream("<x:xmpmeta>" + " ".repeat(2000) + "</x:xmpmeta>", { Type: "Metadata", Subtype: "XML" }));
    const saved = compressPlain(doc);
    const now = doc.context.lookup(content) as PDFRawStream;
    expect(now.dict.get(PDFName.of("Filter"))).toBe(PDFName.of("FlateDecode"));
    expect(new TextDecoder().decode(unzlibSync(now.contents))).toBe(text);
    expect(saved).toBeGreaterThan(text.length * 0.8);
    expect((doc.context.lookup(xmp) as PDFRawStream).dict.get(PDFName.of("Filter"))).toBeUndefined();
  });

  it("runs on download when asked, and says what it took off", async () => {
    const d = await PDFDocument.create();
    showOn(d, addImage(d, 2400, 2400));
    const doc = await loadDoc(await d.save());
    const pages = [{ id: "p1", docId: doc.id, index: 0, rotation: 0 }];
    const { codec } = fakeCodec();
    const plain = await buildPdf(pages, { [doc.id]: doc }, [], undefined, { settings: EMPTY_SETTINGS, codec });
    expect(plain.optimized).toBeUndefined();
    const light = await buildPdf(pages, { [doc.id]: doc }, [], undefined, { settings: { ...EMPTY_SETTINGS, optimize: "strong" }, codec });
    expect(light.optimized?.images).toBe(1);
    expect(light.bytes.length).toBeLessThan(plain.bytes.length / 10);
    // Without a codec (outside the browser) the rest still runs and the pictures stay.
    const kept = await buildPdf(pages, { [doc.id]: doc }, [], undefined, { settings: { ...EMPTY_SETTINGS, optimize: "strong" } });
    expect(kept.optimized?.images).toBe(0);
    // A real file still opens and keeps its text.
    const carta = await loadDoc(fixture("carta.pdf"));
    const out = await buildPdf([{ id: "c1", docId: carta.id, index: 0, rotation: 0 }], { [carta.id]: carta }, [], undefined, {
      settings: { ...EMPTY_SETTINGS, optimize: "balanced" },
      codec,
    });
    expect((await PDFDocument.load(out.bytes)).getPageCount()).toBe(1);
  });

  it("does all three in one call", async () => {
    const doc = await PDFDocument.create();
    showOn(doc, addImage(doc, 3000, 3000));
    const r = await optimize(doc, "light", fakeCodec().codec);
    expect(r.images).toBe(1);
  });
});

import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { loadDecrypted, WrongPasswordError } from "../../src/lib/decrypt";
import { md5, rc4 } from "../../src/lib/crypto";
import { fixture, pageTexts } from "./helpers";

const hex = (b: Uint8Array) => Array.from(b, (v) => v.toString(16).padStart(2, "0")).join("");
const utf8 = (s: string) => new TextEncoder().encode(s);

describe("crypto", () => {
  it("computes MD5 like the reference", () => {
    expect(hex(md5(utf8("")))).toBe("d41d8cd98f00b204e9800998ecf8427e");
    expect(hex(md5(utf8("The quick brown fox jumps over the lazy dog")))).toBe("9e107d9d372bb6826bd81d3542a419d6");
    expect(hex(md5(new Uint8Array(1000).fill(97)))).toBe("cabe45dcc9ae5b66ba86600cca6b8ba8");
  });
  it("computes RC4 like the reference and round-trips", () => {
    expect(hex(rc4(utf8("Key"), utf8("Plaintext")))).toBe("bbf316e8d940af0ad3");
    const data = utf8("datos de prueba");
    expect(rc4(utf8("k"), rc4(utf8("k"), data))).toEqual(data);
  });
});

describe("encrypted PDFs", () => {
  const plainForm = fixture("formulario.pdf");
  const cases = [
    ["enc-rc4-40.pdf", "formulario.pdf"],
    ["enc-rc4-128.pdf", "formulario.pdf"],
    ["enc-aes128.pdf", "formulario.pdf"],
    ["enc-aes256.pdf", "carta.pdf"],
    ["restringido.pdf", "carta.pdf"],
  ] as const;

  for (const [file, original] of cases) {
    it(`opens ${file} without its restrictions, with the same text and fields`, async () => {
      await expect(PDFDocument.load(fixture(file))).rejects.toThrow(/encrypted/);
      const pdf = await loadDecrypted(fixture(file));
      expect(pdf.isEncrypted).toBe(false);
      const out = await pdf.save();
      const again = await PDFDocument.load(out);
      expect(again.getPageCount()).toBe((await PDFDocument.load(fixture(original))).getPageCount());
      expect(await pageTexts(out)).toEqual(await pageTexts(fixture(original)));
      if (original === "formulario.pdf") {
        const names = (d: PDFDocument) => d.getForm().getFields().map((f) => f.getName()).sort();
        expect(names(again)).toEqual(names(await PDFDocument.load(plainForm)));
      }
    });
  }

  it("asks for the password of a file that needs one, and accepts it", async () => {
    await expect(loadDecrypted(fixture("con-clave.pdf"))).rejects.toBeInstanceOf(WrongPasswordError);
    await expect(loadDecrypted(fixture("con-clave.pdf"), "mala")).rejects.toBeInstanceOf(WrongPasswordError);
    const pdf = await loadDecrypted(fixture("con-clave.pdf"), "abc");
    expect(await pageTexts(await pdf.save())).toEqual(await pageTexts(fixture("carta.pdf")));
  });

  it("also opens restricted files with their owner password", async () => {
    const pdf = await loadDecrypted(fixture("enc-rc4-128.pdf"), "dueño");
    expect(pdf.getPageCount()).toBe(2);
    const pdf256 = await loadDecrypted(fixture("enc-aes256.pdf"), "dueño");
    expect(pdf256.getPageCount()).toBe(1);
  });

  it("leaves a plain file as it is", async () => {
    const pdf = await loadDecrypted(fixture("carta.pdf"));
    expect(pdf.getPageCount()).toBe(1);
  });
});

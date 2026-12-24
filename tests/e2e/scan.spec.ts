import { PDFName, PDFRawStream, PDFNumber } from "pdf-lib";
import { axe, expect, noHorizontalOverflow, pdfLib, test, type App } from "./app";

// foto-documento.pdf: a phone photo of a printed page lying at a slant on a desk, with a shadow and dust.
// carta.pdf: a letter with real text.

async function openScan(app: App) {
  await app.page.getByRole("button", { name: "Documento", exact: true }).click();
  await app.page.getByRole("menuitem", { name: "Mejorar escaneo…" }).click();
  const d = app.page.getByRole("dialog", { name: "Mejorar escaneo" });
  await expect(d.getByText("Preparando la vista previa…")).toBeHidden({ timeout: 20_000 });
  return d;
}

/** The pictures a page of a PDF draws, with their size and bits a pixel. */
async function pictures(bytes: Uint8Array, n = 0) {
  const pdf = await pdfLib(bytes);
  const page = pdf.getPage(n);
  const xobjects = page.node.Resources()?.lookup(PDFName.of("XObject"));
  const out: Array<{ width: number; height: number; bits: number; filter: string }> = [];
  if (!xobjects || !("entries" in xobjects)) return { size: page.getSize(), out };
  for (const [, ref] of (xobjects as unknown as { entries(): Array<[unknown, unknown]> }).entries()) {
    const s = pdf.context.lookup(ref as never) as PDFRawStream;
    const num = (k: string) => (s.dict.lookup(PDFName.of(k)) as PDFNumber).asNumber();
    out.push({ width: num("Width"), height: num("Height"), bits: num("BitsPerComponent"), filter: String(s.dict.lookup(PDFName.of("Filter"))) });
  }
  return { size: page.getSize(), out };
}

test.describe("Mejorar escaneo", () => {
  test("una foto de un papel: se recorta la hoja, se endereza y queda en blanco y negro; se puede deshacer", async ({ app, page }) => {
    await app.open("foto-documento.pdf");
    const d = await openScan(app);
    // The sheet on the desk was found: cutting it out is on, and its corners can be moved.
    const crop = d.getByRole("checkbox", { name: /Recortar la hoja/ });
    await expect(crop).toBeChecked();
    await d.getByRole("radio", { name: "Antes" }).click();
    const corner = d.getByRole("button", { name: /Esquina superior izquierda/ });
    await expect(d.getByRole("button", { name: /Esquina/ })).toHaveCount(4);
    const at = await corner.getAttribute("style");
    await corner.focus();
    await page.keyboard.press("Shift+ArrowRight");
    await expect(corner).not.toHaveAttribute("style", at!);
    await d.getByRole("button", { name: "Volver a las esquinas encontradas" }).click();
    await expect(corner).toHaveAttribute("style", at!);
    expect(await axe(page)).toEqual([]);

    await d.getByRole("radio", { name: /Blanco y negro/ }).check();
    await d.getByRole("button", { name: "Mejorar la página" }).click();
    await expect(d).toBeHidden({ timeout: 60_000 });
    await expect(app.toast()).toContainText("Página mejorada. Para buscar y copiar su texto, reconócelo.");
    await expect(page.locator(".docstate")).toContainText("con cambios sin descargar");

    const { name, bytes } = await app.downloadAll();
    expect(name).toBe("foto-documento (editado).pdf");
    const { size, out } = await pictures(bytes);
    // The page keeps its size; the picture is one bit a pixel, at 300 dpi, compressed without loss.
    expect(Math.round(size.width)).toBe(595);
    expect(Math.round(size.height)).toBe(833);
    expect(out).toEqual([{ width: 2479, height: 3471, bits: 1, filter: "/FlateDecode" }]);
    // Black and white is lighter than the photo was.
    expect(bytes.length).toBeLessThan(110_000);

    await page.keyboard.press("Control+z");
    const back = await pictures((await app.downloadAll()).bytes);
    expect(back.out[0]).toMatchObject({ width: 1000, height: 1400, bits: 8, filter: "/DCTDecode" });
  });

  test("un documento con texto avisa que pasa a ser imagen; en color sale como JPEG", async ({ app, page }) => {
    await app.open("carta.pdf");
    const d = await openScan(app);
    await expect(d).toContainText("Esta página tiene texto que se puede copiar: al mejorarla pasa a ser una imagen.");
    // Nothing to cut out of a page that is all paper.
    await expect(d.getByRole("checkbox", { name: /Recortar la hoja/ })).not.toBeChecked();
    await expect(d.getByText("Las líneas ya están derechas.")).toBeVisible();
    await d.getByRole("button", { name: "Mejorar la página" }).click();
    await expect(d).toBeHidden({ timeout: 60_000 });
    const { bytes } = await app.downloadAll();
    const { out } = await pictures(bytes);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ bits: 8, filter: "/DCTDecode" });
    await expect(page.locator(".docstate")).toContainText("sin cambios");
  });

  test("en el móvil el diálogo cabe @mobile", async ({ app, page }) => {
    await app.open("foto-documento.pdf");
    await page.getByRole("button", { name: "Documento", exact: true }).click();
    await page.getByRole("menuitem", { name: "Mejorar escaneo…" }).click();
    const d = page.getByRole("dialog", { name: "Mejorar escaneo" });
    await expect(d.getByRole("img", { name: "La página mejorada" })).toBeVisible({ timeout: 20_000 });
    await noHorizontalOverflow(page);
    await d.getByRole("radio", { name: /Escala de grises/ }).check();
    await d.getByRole("button", { name: "Mejorar la página" }).click();
    await expect(d).toBeHidden({ timeout: 60_000 });
    await expect(app.toast()).toContainText("Página mejorada");
  });
});

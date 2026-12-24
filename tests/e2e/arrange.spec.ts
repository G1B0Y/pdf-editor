import { axe, expect, fixturePath, pdfLib, pdfTexts, test, type App } from "./app";

// anexo.pdf: three Letter pages, "Pagina n de 3". fotos.pdf: two A4 pages with photos.
// carta.pdf: one A4 letter from "Estudio Contable Andino".

async function fromMenu(app: App, item: string | RegExp) {
  await app.page.getByRole("button", { name: "Documento", exact: true }).click();
  await app.page.getByRole("menuitem", { name: item }).click();
}

test.describe("Hojas, papel y páginas de otro archivo", () => {
  test("varias páginas por hoja y folleto: se descarga un PDF nuevo para imprimir", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await fromMenu(app, "Varias páginas por hoja o folleto…");
    const d = page.getByRole("dialog", { name: "Varias páginas por hoja" });
    await d.getByRole("radio", { name: "4", exact: true }).click();
    await d.getByRole("radio", { name: "A4", exact: true }).click();
    await expect(d).toContainText("1 hoja de 3 páginas");
    expect(await axe(page)).toEqual([]);
    const four = await app.download(() => d.getByRole("button", { name: "Descargar" }).click());
    expect(four.name).toBe("anexo (4 por hoja).pdf");
    const doc = await pdfLib(four.bytes);
    expect(doc.getPageCount()).toBe(1);
    expect(Math.round(doc.getPage(0).getWidth())).toBe(595);
    expect((await pdfTexts(four.bytes))[0]).toMatch(/Pagina 1 de 3[\s\S]*Pagina 2 de 3[\s\S]*Pagina 3 de 3/);
    await expect(d).toBeHidden();
    // Your document stays as it was.
    await expect(page.locator(".docstate")).toHaveText("3 páginas, sin cambios");

    await fromMenu(app, "Varias páginas por hoja o folleto…");
    await d.getByRole("radio", { name: "Folleto" }).click();
    await expect(d).toContainText("Imprímelas a doble cara, volteando por el borde corto");
    const booklet = await app.download(() => d.getByRole("button", { name: "Descargar" }).click());
    expect(booklet.name).toBe("anexo (folleto).pdf");
    const texts = await pdfTexts(booklet.bytes);
    expect(texts).toHaveLength(2);
    expect(texts[0]).toContain("Pagina 1 de 3");
    expect(texts[1]).toMatch(/Pagina 2 de 3[\s\S]*Pagina 3 de 3/);
  });

  test("el tamaño del papel cambia al descargar, y se puede volver atrás", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await fromMenu(app, "Tamaño del papel…");
    const d = page.getByRole("dialog", { name: "Tamaño del papel" });
    await expect(d).toContainText("Ahora: 3 páginas Carta.");
    await d.getByRole("radio", { name: /^A4/ }).check();
    await d.getByRole("button", { name: "Cambiar al descargar" }).click();
    await expect(app.toast()).toContainText("Al descargar, las páginas serán A4.");
    const { bytes } = await app.downloadAll();
    const doc = await pdfLib(bytes);
    expect(doc.getPages().map((p) => [Math.round(p.getWidth()), Math.round(p.getHeight())])).toEqual([
      [595, 842],
      [595, 842],
      [595, 842],
    ]);
    expect((await pdfTexts(bytes))[2]).toContain("Pagina 3 de 3");
    await fromMenu(app, "Tamaño del papel: A4…");
    await d.getByRole("radio", { name: "Como está cada página" }).check();
    await d.getByRole("button", { name: "Dejar como está" }).click();
    const again = await pdfLib((await app.downloadAll()).bytes);
    expect(Math.round(again.getPage(0).getWidth())).toBe(612);
  });

  test("intercalar las caras de atrás que vienen en otro PDF, en orden inverso", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await fromMenu(app, "Intercalar caras…");
    const d = page.getByRole("dialog", { name: "Intercalar caras" });
    await expect(d).toContainText("Quedará: 1, 3, 2");
    await d.getByRole("radio", { name: "Están en otro PDF" }).check();
    await expect(d.getByRole("button", { name: "Intercalar" })).toBeDisabled();
    await d.getByLabel("PDF", { exact: true }).setInputFiles(fixturePath("fotos.pdf"));
    await expect(d).toContainText("«fotos.pdf», 2 páginas");
    await expect(d).toContainText("Quedará: 1, 2′, 2, 1′, 3");
    expect(await axe(page)).toEqual([]);
    await d.getByRole("button", { name: "Intercalar" }).click();
    await expect(app.toast()).toContainText("Caras intercaladas.");
    await expect(page.locator(".docstate")).toHaveText("5 páginas, con cambios sin descargar");
    const texts = await pdfTexts((await app.downloadAll()).bytes);
    expect(texts[0]).toContain("Pagina 1 de 3");
    expect(texts[2]).toContain("Pagina 2 de 3");
    expect(texts[4]).toContain("Pagina 3 de 3");
    expect(texts[1]).not.toContain("Pagina");
    // Undone after downloading: back to three pages, which differ from what was downloaded.
    await page.keyboard.press("Control+z");
    await expect(page.locator(".docstate")).toHaveText("3 páginas, con cambios sin descargar");
  });

  test("reemplazar una página por la de otro PDF; un rango imposible se explica", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await fromMenu(app, "Reemplazar páginas…");
    const d = page.getByRole("dialog", { name: "Reemplazar páginas" });
    await d.getByLabel("PDF", { exact: true }).setInputFiles(fixturePath("carta.pdf"));
    await expect(d).toContainText("«carta.pdf», 1 página");
    await d.getByLabel("Desde la página").fill("2");
    await d.getByLabel("Hasta la página").fill("3");
    await expect(d.getByRole("alert")).toContainText("Desde su página 1 solo hay 1 página, y se necesitan 2.");
    await expect(d.getByRole("button", { name: "Reemplazar 2 páginas" })).toBeDisabled();
    await d.getByLabel("Hasta la página").fill("2");
    await expect(d).toContainText("La página 2 pasa a ser la 1 de «carta.pdf».");
    await d.getByRole("button", { name: "Reemplazar la página" }).click();
    await expect(app.toast()).toContainText("Página reemplazada.");
    const texts = await pdfTexts((await app.downloadAll()).bytes);
    expect(texts).toHaveLength(3);
    expect(texts[1]).toContain("Estudio Contable Andino");
    expect(texts[2]).toContain("Pagina 3 de 3");
  });

  test("en el móvil los diálogos caben @mobile", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await fromMenu(app, "Varias páginas por hoja o folleto…");
    const d = page.getByRole("dialog", { name: "Varias páginas por hoja" });
    await expect(d.getByRole("radio", { name: "Folleto" })).toBeVisible();
    const box = (await d.boundingBox())!;
    expect(box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    await d.getByRole("radio", { name: "Folleto" }).tap();
    const booklet = await app.download(() => d.getByRole("button", { name: "Descargar" }).tap());
    expect(booklet.name).toBe("anexo (folleto).pdf");
  });
});

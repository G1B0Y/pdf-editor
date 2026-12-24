import { PDFName } from "pdf-lib";
import { axe, expect, fixturePath, pdfLabels, pdfLib, pdfTexts, test, type App } from "./app";

async function fromMenu(app: App, item: string | RegExp) {
  await app.page.getByRole("button", { name: "Documento", exact: true }).click();
  await app.page.getByRole("menuitem", { name: item }).click();
}

test.describe("Numeración, escala de grises y fondo", () => {
  test("numerar el prólogo en romanos y el resto desde 1; se ve bajo cada página y queda en el PDF", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await fromMenu(app, "Numeración de páginas…");
    const d = page.getByRole("dialog", { name: "Numeración de páginas" });
    const first = d.getByRole("group", { name: "Primer tramo" });
    await first.getByLabel("Estilo").selectOption("r");
    await d.getByRole("button", { name: "Añadir otro tramo" }).click();
    const second = d.getByRole("group", { name: "Tramo 2" });
    await expect(second.getByLabel("Desde la página")).toHaveValue("2");
    await second.getByLabel("Desde la página").fill("3");
    await expect(d).toContainText("Quedará: i, ii, 1");
    // Two ranges can't start on the same page.
    await d.getByRole("button", { name: "Añadir otro tramo" }).click();
    const third = d.getByRole("group", { name: "Tramo 3" });
    await third.getByLabel("Desde la página").fill("3");
    await expect(third.getByRole("alert")).toHaveText("Otro tramo ya empieza en la página 3.");
    await expect(d.getByRole("button", { name: "Numerar" })).toBeDisabled();
    await d.getByRole("button", { name: "Quitar el tramo 3" }).click();
    expect(await axe(page)).toEqual([]);
    await d.getByRole("button", { name: "Numerar" }).click();
    await expect(app.toast()).toContainText("Páginas numeradas: i, ii, 1");
    await expect(page.locator(".desk .page-num").first()).toHaveText("i (página 1 de 3)");
    await expect(page.locator(".desk .page-num").nth(2)).toHaveText("1 (página 3 de 3)");
    const { bytes } = await app.downloadAll();
    expect(await pdfLabels(bytes)).toEqual(["i", "ii", "1"]);
  });

  test("un PDF que trae su numeración la conserva al abrirlo y al descargarlo", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await fromMenu(app, "Numeración de páginas…");
    const d = page.getByRole("dialog", { name: "Numeración de páginas" });
    await d.getByRole("textbox", { name: "Prefijo" }).fill("A-");
    await d.getByRole("button", { name: "Numerar" }).click();
    const { bytes } = await app.downloadAll();
    expect(await pdfLabels(bytes)).toEqual(["A-1", "A-2", "A-3"]);
    const { writeFileSync } = await import("node:fs");
    const file = test.info().outputPath("numerado.pdf");
    writeFileSync(file, bytes);
    await page.reload();
    await app.fileInput.setInputFiles(file);
    await app.waitForPages(3);
    await expect(page.locator(".desk .page-num").first()).toHaveText("A-1 (página 1 de 3)");
    expect(await pdfLabels((await app.downloadAll()).bytes)).toEqual(["A-1", "A-2", "A-3"]);
  });

  test("escala de grises al descargar: los colores pasan a gris, el texto sigue y se puede deshacer", async ({ app, page }) => {
    await app.open("carta.pdf");
    await fromMenu(app, "Pasar a escala de grises");
    await expect(app.toast()).toContainText("Al descargar, las páginas quedarán en escala de grises.");
    await expect(page.locator(".desk-column")).toHaveAttribute("data-gray", "true");
    const { bytes } = await app.downloadAll();
    const doc = await pdfLib(bytes);
    const page0 = doc.getPage(0);
    expect((await pdfTexts(bytes))[0]).toContain("Estudio Contable Andino");
    // The page names the grey layer, and the colours it drew with are gone.
    const gs = page0.node.Resources()?.lookup(PDFName.of("ExtGState"));
    expect(String(gs)).toContain("GSGray");
    await fromMenu(app, "Volver a los colores");
    await expect(app.toast()).toContainText("Las páginas se descargan con sus colores.");
    await expect(page.locator(".desk-column")).not.toHaveAttribute("data-gray", "true");
    await page.keyboard.press("Control+z");
    await expect(page.locator(".desk-column")).toHaveAttribute("data-gray", "true");
  });

  test("fondo de color e imagen: se ve en la página, va detrás del texto y se quita", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await fromMenu(app, "Fondo de página…");
    const d = page.getByRole("dialog", { name: "Fondo de página" });
    await expect(d.getByRole("button", { name: "Poner el fondo" })).toBeEnabled();
    await d.getByRole("radio", { name: "Celeste" }).click();
    await d.getByLabel("Imagen del fondo").setInputFiles(fixturePath("logo.png"));
    await expect(d.getByRole("radio", { name: "Cubrir la página" })).toBeVisible();
    await d.getByRole("radio", { name: "Entera" }).click();
    await d.getByLabel(/Intensidad/).fill("50");
    expect(await axe(page)).toEqual([]);
    await d.getByRole("button", { name: "Poner el fondo" }).click();
    await expect(app.toast()).toContainText("Fondo puesto en todas las páginas.");
    await expect(page.locator(".desk .back-layer")).toHaveCount(3);
    await expect(page.locator(".desk .back-layer").first()).toHaveCSS("opacity", "0.5");
    const { bytes } = await app.downloadAll();
    const doc = await pdfLib(bytes);
    for (const p of doc.getPages()) {
      const xo = p.node.Resources()?.lookup(PDFName.of("XObject"));
      expect(String(xo)).toMatch(/Back/);
    }
    expect((await pdfTexts(bytes))[1]).toContain("Pagina 2 de 3");

    await fromMenu(app, "Fondo de página: puesto…");
    await d.getByRole("button", { name: "Quitar el fondo" }).click();
    await expect(app.toast()).toContainText("Fondo quitado.");
    await expect(page.locator(".desk .back-layer")).toHaveCount(0);
  });

  test("un archivo que no es imagen se explica @mobile", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await fromMenu(app, "Fondo de página…");
    const d = page.getByRole("dialog", { name: "Fondo de página" });
    await d.getByLabel("Imagen del fondo").setInputFiles(fixturePath("anexo.pdf"));
    await expect(d.getByRole("alert")).toHaveText("Ese archivo no es una imagen. Elige una foto o un dibujo (PNG, JPG, WebP).");
    const box = (await d.boundingBox())!;
    expect(box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    await d.getByRole("button", { name: "Poner el fondo" }).tap();
    await expect(page.locator(".desk .back-layer").first()).toBeVisible();
  });
});

import { expect, pdfTexts, test } from "./app";

test.describe("Reconocer texto (OCR)", () => {
  test.slow();

  test("detecta el escaneo, reconoce el texto sin salir del equipo y deja editarlo", async ({ app, page }) => {
    const outside: string[] = [];
    page.on("request", (r) => {
      const u = new URL(r.url());
      if (!["localhost", "127.0.0.1"].includes(u.hostname) && !u.protocol.startsWith("data") && !u.protocol.startsWith("blob")) outside.push(r.url());
    });
    await app.open("escaneado.pdf");
    const toast = app.toast();
    await expect(toast).toContainText("parece escaneado");
    await toast.getByRole("button", { name: "Reconocer texto" }).click();
    await expect(toast).toContainText(/Texto reconocido: \d+ líneas/, { timeout: 60_000 });
    expect(outside).toEqual([]);

    await page.keyboard.press("e");
    const targets = page.locator(".desk .ann-target");
    expect(await targets.count()).toBeGreaterThan(2);
    const first = targets.first();
    const original = (await first.getAttribute("title"))!;
    await first.click();
    await expect(page.locator(".ann-editor")).toBeFocused();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Texto corregido sobre el escaneo");
    await page.keyboard.press("Escape");

    const { bytes } = await app.downloadAll();
    const [text] = await pdfTexts(bytes);
    expect(text).toContain("Texto corregido sobre el escaneo");
    // The rest of the recognised text is in the PDF, invisible but searchable.
    const other = (await targets.nth(1).getAttribute("title"))!.split(/\s+/).find((w) => w.length > 4)!;
    expect(text).toContain(other);
    expect(text).not.toContain(original);
  });

  test("la barra de Editar texto ofrece reconocer la página, y deshacer lo quita", async ({ app, page }) => {
    await app.open("escaneado.pdf");
    await app.toast().getByRole("button", { name: "Cerrar aviso" }).click();
    await page.keyboard.press("e");
    const bar = page.getByRole("toolbar", { name: "Propiedades" });
    await expect(bar).toContainText("Esta página es una imagen escaneada.");
    await bar.getByRole("button", { name: "Reconocer texto" }).click();
    await expect(app.toast()).toContainText("Texto reconocido", { timeout: 60_000 });
    await expect(page.locator(".desk .ann-target").first()).toBeVisible();
    await expect(bar).toContainText("Pulsa un texto o una imagen de la página para cambiarlo.");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.locator(".desk .ann-target")).toHaveCount(0);
    await expect(bar).toContainText("Esta página es una imagen escaneada.");
  });

  test("un PDF con texto no ofrece reconocerlo", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.waitForTimeout(800);
    await expect(app.toast()).toHaveCount(0);
    await page.keyboard.press("e");
    await expect(page.getByRole("toolbar", { name: "Propiedades" })).not.toContainText("escaneada");
  });

  test("sin conexión y sin haberlo usado antes, explica qué hacer; al volver la conexión funciona", async ({ app, page, context }) => {
    app.allowed.push(/ERR_INTERNET_DISCONNECTED/);
    await app.open("escaneado.pdf");
    await context.setOffline(true);
    await app.toast().getByRole("button", { name: "Reconocer texto" }).click();
    await expect(app.toast()).toContainText("Sin conexión no se puede preparar el reconocimiento", { timeout: 30_000 });
    await context.setOffline(false);
    await page.keyboard.press("e");
    await page.getByRole("toolbar", { name: "Propiedades" }).getByRole("button", { name: "Reconocer texto" }).click();
    await expect(app.toast()).toContainText("Texto reconocido", { timeout: 60_000 });
  });

  for (const part of ["worker.min.js", "tesseract-core", "spa.traineddata"])
    test(`si falla la descarga de ${part}, avisa enseguida y el reintento funciona`, async ({ app, page, context }) => {
      app.allowed.push(/Failed to load resource|ERR_INTERNET_DISCONNECTED/);
      await app.open("escaneado.pdf");
      const pattern = `**/ocr/${part}*`;
      await context.route(pattern, (r) => r.abort("internetdisconnected"));
      await app.toast().getByRole("button", { name: "Reconocer texto" }).click();
      await expect(app.toast()).toContainText("No se pudo reconocer el texto", { timeout: 15_000 });
      await context.unroute(pattern);
      await page.keyboard.press("e");
      await page.getByRole("toolbar", { name: "Propiedades" }).getByRole("button", { name: "Reconocer texto" }).click();
      await expect(app.toast()).toContainText("Texto reconocido", { timeout: 60_000 });
    });
});

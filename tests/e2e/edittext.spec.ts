import { expect, pdfTexts, test, type App } from "./app";

async function editTarget(app: App, prefix: string, text: string) {
  const { page } = app;
  await page.locator(`.desk .ann-target[title^="${prefix}"]`).first().click();
  const editor = page.locator(".ann-editor");
  await expect(editor).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  if (text) await page.keyboard.type(text);
  else await page.keyboard.press("Backspace");
  await page.keyboard.press("Escape");
  await expect(editor).toBeHidden();
}

test.describe("Editar el texto del PDF", () => {
  test("muestra los textos que se pueden cambiar y la barra lo explica", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.keyboard.press("e");
    await expect(app.tool("Editar texto e imágenes")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("Pulsa un texto o una imagen de la página para cambiarlo.")).toBeVisible();
    await expect(page.locator(".desk .ann-target").first()).toBeVisible();
    expect(await page.locator(".desk .ann-target").count()).toBeGreaterThan(3);
  });

  test("cambia una línea y el PDF ya no tiene el texto viejo", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.keyboard.press("e");
    await page.getByRole("radio", { name: "Línea" }).click();
    await editTarget(app, "Segundo párrafo", "Segundo párrafo, corregido por Pliego.");
    await expect(page.locator(".docstate")).toContainText("con cambios");
    const { bytes } = await app.downloadAll();
    const [text] = await pdfTexts(bytes);
    expect(text).toContain("Segundo párrafo, corregido por Pliego.");
    expect(text).not.toContain("que ocupa una sola línea");
    expect(text).toContain("Estudio Contable Andino");
  });

  test("cambia un párrafo entero de varias líneas", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.keyboard.press("e");
    await page.getByRole("radio", { name: "Párrafo" }).click();
    await editTarget(app, "Por medio de la presente", "Texto nuevo y corto para todo el párrafo.");
    const { bytes } = await app.downloadAll();
    const [text] = await pdfTexts(bytes);
    expect(text).toContain("Texto nuevo y corto para todo el párrafo.");
    expect(text).not.toContain("comprobantes de gastos");
    expect(text).not.toContain("declaración anual");
  });

  test("dejar el texto igual no cambia nada", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.keyboard.press("e");
    await page.locator('.desk .ann-target[title^="Segundo párrafo"]').click();
    await expect(page.locator(".ann-editor")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.locator(".docstate")).toContainText("sin cambios");
  });

  test("borrar todo el texto lo quita del PDF", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.keyboard.press("e");
    await page.getByRole("radio", { name: "Línea" }).click();
    await editTarget(app, "Saldo a favor", "");
    const { bytes } = await app.downloadAll();
    expect((await pdfTexts(bytes))[0]).not.toContain("Saldo a favor");
  });

  test("«Volver al texto original» deshace el cambio de esa línea", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.keyboard.press("e");
    await page.getByRole("radio", { name: "Línea" }).click();
    await editTarget(app, "Segundo párrafo", "Otra cosa");
    await page.keyboard.press("v");
    await page.locator(".desk .ann-hit").first().click();
    await page.getByRole("button", { name: "Volver al texto original" }).click();
    await expect(page.locator(".desk .ann-hit")).toHaveCount(0);
    const { bytes } = await app.downloadAll();
    expect((await pdfTexts(bytes))[0]).toContain("Segundo párrafo, que ocupa una sola línea.");
  });

  test("editar dos veces el mismo texto sigue cambiando solo esa línea", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.keyboard.press("e");
    await page.getByRole("radio", { name: "Línea" }).click();
    await editTarget(app, "Segundo párrafo", "Primera versión");
    // Clicking the replaced text again edits the replacement.
    await page.locator(".desk .ann-hit").first().click();
    await expect(page.locator(".ann-editor")).toHaveValue("Primera versión");
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Segunda versión");
    await page.keyboard.press("Escape");
    const { bytes } = await app.downloadAll();
    const [text] = await pdfTexts(bytes);
    expect(text).toContain("Segunda versión");
    expect(text).not.toContain("Primera versión");
    expect(text).not.toContain("Segundo párrafo");
  });

  test("funciona en una factura impresa desde Chrome, con colores y fondos", async ({ app, page }) => {
    await app.open("factura-chrome.pdf");
    await page.keyboard.press("e");
    await page.getByRole("radio", { name: "Línea" }).click();
    await editTarget(app, "Cliente", "Cliente: Juan Pérez Rojas");
    await editTarget(app, "Factura", "Factura N.º 0043");
    const { bytes } = await app.downloadAll();
    const [text] = await pdfTexts(bytes);
    expect(text).toContain("Cliente: Juan Pérez Rojas");
    expect(text).toContain("Factura N.º 0043");
  });

  test("funciona en páginas con giro propio", async ({ app, page }) => {
    await app.open("rotado.pdf");
    await page.keyboard.press("e");
    const target = page.locator(".desk .ann-target").first();
    await expect(target).toBeVisible();
    const original = (await target.getAttribute("title"))!;
    await target.click();
    await expect(page.locator(".ann-editor")).toBeFocused();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Texto girado nuevo");
    await page.keyboard.press("Escape");
    const { bytes } = await app.downloadAll();
    const text = (await pdfTexts(bytes)).join(" ");
    expect(text).toContain("Texto girado nuevo");
    expect(text).not.toContain(original.split("\n")[0]);
  });

  test("el cambio se deshace y se rehace", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.keyboard.press("e");
    await page.getByRole("radio", { name: "Línea" }).click();
    await editTarget(app, "Segundo párrafo", "Cambio");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.locator(".docstate")).toContainText("sin cambios");
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect(page.locator(".docstate")).toContainText("con cambios");
  });

  test("un contrato largo de varias páginas: se edita la cuarta, que es apaisada", async ({ app, page }) => {
    await app.open("contrato-alquiler.pdf");
    const fourth = page.locator(".desk .sheet-page").nth(3);
    await fourth.scrollIntoViewIfNeeded();
    await page.keyboard.press("e");
    const target = fourth.locator(".ann-target").first();
    await expect(target).toBeVisible();
    await target.click();
    await expect(page.locator(".ann-editor")).toBeFocused();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Cuarta página editada");
    await page.keyboard.press("Escape");
    const { bytes } = await app.downloadAll();
    const texts = await pdfTexts(bytes);
    expect(texts[3]).toContain("Cuarta página editada");
    expect(texts).toHaveLength(8);
  });
});

test("edita una página apaisada con /Rotate cuyo texto se lee derecho", async ({ app, page }) => {
  await app.open("apaisado.pdf");
  await page.keyboard.press("e");
  const target = page.locator(".desk .ann-target").first();
  await expect(target).toBeVisible();
  const original = (await target.getAttribute("title"))!;
  await target.click();
  await expect(page.locator(".ann-editor")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Apaisado cambiado");
  await page.keyboard.press("Escape");
  const { bytes } = await app.downloadAll();
  const [text] = await pdfTexts(bytes);
  expect(text).toContain("Apaisado cambiado");
  expect(text).not.toContain(original.split("\n")[0]);
});

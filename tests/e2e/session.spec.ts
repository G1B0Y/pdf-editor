import { axe, expect, fixturePath, noHorizontalOverflow, test } from "./app";

test.describe("Seguir donde lo dejaste", () => {
  test("el trabajo sobrevive a recargar la página, con lo que se puede deshacer", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await page.getByRole("button", { name: "Documento", exact: true }).click();
    await page.getByRole("menuitem", { name: "Duplicar página" }).click();
    await expect(page.locator(".docstate")).toHaveText("4 páginas, con cambios sin descargar");
    // Kept a moment after the change: reloading asks nothing and loses nothing.
    await page.waitForTimeout(1200);
    await page.reload();
    const recent = page.getByRole("region", { name: "Seguir donde lo dejaste" });
    await expect(recent.getByRole("button", { name: /^anexo\.pdf/ })).toContainText("4 páginas, con cambios sin descargar, hace un momento");
    expect(await axe(page)).toEqual([]);
    await recent.getByRole("button", { name: /^anexo\.pdf/ }).click();
    await app.waitForPages();
    await expect(page.locator(".docstate")).toHaveText("4 páginas, con cambios sin descargar");
    await page.keyboard.press("Control+z");
    await expect(page.locator(".docstate")).toHaveText("3 páginas, sin cambios");
    await page.keyboard.press("Control+y");
    const { bytes } = await app.downloadAll();
    expect(bytes.length).toBeGreaterThan(1000);
    await expect(page.locator(".docstate")).toHaveText("4 páginas, sin cambios");
    // Closing goes straight back to the list, now as downloaded.
    await page.getByRole("button", { name: "Cerrar documento" }).click();
    await expect(recent.getByRole("button", { name: /^anexo\.pdf/ })).toContainText("4 páginas, descargado");
  });

  test("cerrar con cambios dice que quedan guardados; quitar uno con cambios se confirma", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.keyboard.press("r");
    await page.getByRole("button", { name: "Cerrar documento" }).click();
    const dialog = page.getByRole("dialog", { name: "¿Cerrar carta.pdf sin descargar?" });
    await expect(dialog).toContainText("Quedan guardados en este navegador");
    await dialog.getByRole("button", { name: "Cerrar sin descargar" }).click();
    const recent = page.getByRole("region", { name: "Seguir donde lo dejaste" });
    await expect(recent.getByRole("listitem")).toHaveCount(1);
    await recent.getByRole("button", { name: "Quitar «carta.pdf» de la lista" }).click();
    const ask = recent.getByRole("group", { name: "Quitar «carta.pdf»" });
    await expect(ask).toContainText("Tiene cambios sin descargar.");
    await ask.getByRole("button", { name: "Conservar" }).click();
    await expect(recent.getByRole("listitem")).toHaveCount(1);
    await recent.getByRole("button", { name: "Quitar «carta.pdf» de la lista" }).click();
    await recent.getByRole("button", { name: "Quitar", exact: true }).click();
    await expect(page.getByRole("region", { name: "Seguir donde lo dejaste" })).toHaveCount(0);
  });

  test("un PDF con contraseña vuelve a pedirla: la contraseña no se guarda", async ({ app, page }) => {
    await app.fileInput.setInputFiles(fixturePath("con-clave.pdf"));
    const dialog = page.getByRole("dialog", { name: "«con-clave.pdf» pide contraseña" });
    await dialog.getByLabel("Contraseña del PDF").fill("abc");
    await dialog.getByRole("button", { name: "Abrir" }).click();
    await app.waitForPages();
    await page.keyboard.press("r");
    await page.waitForTimeout(1200);
    await page.reload();
    await page.getByRole("button", { name: /^con-clave\.pdf/ }).click();
    await expect(dialog).toBeVisible();
    // Giving up leaves the list as it was.
    await dialog.getByRole("button", { name: "Cancelar" }).click();
    await expect(page.getByRole("button", { name: /^con-clave\.pdf/ })).toBeVisible();
    await page.getByRole("button", { name: /^con-clave\.pdf/ }).click();
    await dialog.getByLabel("Contraseña del PDF").fill("abc");
    await dialog.getByRole("button", { name: "Abrir" }).click();
    await app.waitForPages();
    await expect(page.locator(".docstate")).toContainText("con cambios sin descargar");
  });

  test("dejar de guardar borra lo guardado, después de preguntar", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.getByRole("button", { name: "Cerrar documento" }).click();
    await app.open("anexo.pdf");
    await page.getByRole("button", { name: "Cerrar documento" }).click();
    const recent = page.getByRole("region", { name: "Seguir donde lo dejaste" });
    await expect(recent.getByRole("listitem")).toHaveCount(2);
    // The newest first.
    await expect(recent.getByRole("listitem").first()).toContainText("anexo.pdf");
    // Asked first: the box stays ticked until the answer.
    await page.getByLabel("Guardar mi trabajo en este navegador").click();
    const ask = page.getByRole("group", { name: "Borrar el trabajo guardado" });
    await expect(ask).toContainText("Se borrarán los 2 trabajos guardados.");
    await ask.getByRole("button", { name: "Conservar" }).click();
    await expect(page.getByLabel("Guardar mi trabajo en este navegador")).toBeChecked();
    // Asked first: the box stays ticked until the answer.
    await page.getByLabel("Guardar mi trabajo en este navegador").click();
    await page.getByRole("button", { name: "Borrar", exact: true }).click();
    await expect(recent).toHaveCount(0);
    await expect(page.getByLabel("Guardar mi trabajo en este navegador")).not.toBeChecked();
    // Not kept from now on, and the choice is remembered.
    await app.open("carta.pdf");
    await page.waitForTimeout(1000);
    await page.reload();
    await expect(page.getByLabel("Guardar mi trabajo en este navegador")).not.toBeChecked();
    await expect(page.getByRole("region", { name: "Seguir donde lo dejaste" })).toHaveCount(0);
  });

  test("en el móvil la lista cabe y se abre con un toque @mobile", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await page.waitForTimeout(1000);
    await page.reload();
    await noHorizontalOverflow(page);
    await page.getByRole("button", { name: /^anexo\.pdf/ }).tap();
    await app.waitForPages();
    await expect(page.locator(".docstate")).toContainText("3 páginas");
  });
});

import { expect, pdfLib, pdfTexts, test, type App } from "./app";

const order = async (bytes: Uint8Array) => (await pdfTexts(bytes)).map((t) => Number(/Pagina (\d)/.exec(t)?.[1]));

async function grid(app: App) {
  await app.page.getByRole("radio", { name: "Ordenar" }).click();
  await expect(app.page.locator(".desk-grid")).toBeVisible();
  return app.page.locator(".desk-grid").getByRole("option");
}

test.describe("Ordenar páginas", () => {
  test("cambia entre leer y ordenar, también con G", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await page.keyboard.press("g");
    await expect(page.locator(".desk-grid")).toBeVisible();
    await expect(page.getByRole("radio", { name: "Ordenar" })).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("g");
    await expect(page.locator(".desk .sheet-page").first()).toBeVisible();
  });

  test("selecciona con clic, Ctrl y Shift, y la barra cuenta las páginas", async ({ app, page }) => {
    await app.open("anexo.pdf");
    const thumbs = await grid(app);
    await thumbs.nth(0).click();
    await expect(page.getByText("1 página seleccionada")).toBeVisible();
    await thumbs.nth(2).click({ modifiers: ["Shift"] });
    await expect(page.getByText("3 páginas seleccionadas")).toBeVisible();
    await thumbs.nth(1).click({ modifiers: ["ControlOrMeta"] });
    await expect(page.getByText("2 páginas seleccionadas")).toBeVisible();
    await expect(thumbs.nth(1)).toHaveAttribute("aria-selected", "false");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("toolbar", { name: "Acciones de las páginas seleccionadas" })).toBeHidden();
    await page.keyboard.press("ControlOrMeta+a");
    await expect(page.getByText("3 páginas seleccionadas")).toBeVisible();
    await page.getByRole("button", { name: "Quitar la selección" }).click();
    await expect(page.getByRole("toolbar", { name: "Acciones de las páginas seleccionadas" })).toBeHidden();
  });

  test("gira páginas a ambos lados y lo guarda en el PDF", async ({ app, page }) => {
    await app.open("anexo.pdf");
    const thumbs = await grid(app);
    await thumbs.nth(0).click();
    await page.getByRole("button", { name: "Girar a la derecha" }).click();
    await thumbs.nth(1).click();
    await page.getByRole("button", { name: "Girar a la izquierda" }).click();
    await expect(thumbs.nth(0)).toHaveAttribute("aria-label", "Página 1, girada 90°");
    await expect(thumbs.nth(1)).toHaveAttribute("aria-label", "Página 2, girada 270°");
    const { bytes } = await app.downloadAll();
    const pdf = await pdfLib(bytes);
    expect(pdf.getPages().map((p) => p.getRotation().angle)).toEqual([90, 270, 0]);
  });

  test("R y Shift+R giran la página que se lee", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.keyboard.press("r");
    await page.keyboard.press("r");
    await page.keyboard.press("Shift+R");
    const { bytes } = await app.downloadAll();
    expect((await pdfLib(bytes)).getPage(0).getRotation().angle).toBe(90);
  });

  test("mueve páginas con Alt y las flechas", async ({ app, page }) => {
    await app.open("anexo.pdf");
    const thumbs = await grid(app);
    await thumbs.nth(0).click();
    await page.keyboard.press("Alt+ArrowRight");
    await page.keyboard.press("Alt+ArrowRight");
    await expect(thumbs.nth(2)).toBeFocused();
    const { bytes } = await app.downloadAll();
    expect(await order(bytes)).toEqual([2, 3, 1]);
  });

  test("arrastra una página a otra posición", async ({ app, page }) => {
    await app.open("anexo.pdf");
    const thumbs = await grid(app);
    const from = (await thumbs.nth(2).boundingBox())!;
    const to = (await thumbs.nth(0).boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2 - 20, from.y + from.height / 2, { steps: 4 });
    await page.mouse.move(to.x + to.width / 3, to.y + to.height / 2, { steps: 12 });
    await page.mouse.up();
    await app.afterDrop();
    await expect(page.locator(".docstate")).toContainText("con cambios");
    const { bytes } = await app.downloadAll();
    expect(await order(bytes)).toEqual([3, 1, 2]);
  });

  test("elimina con la barra o con Supr y se puede deshacer desde el aviso", async ({ app, page }) => {
    await app.open("anexo.pdf");
    const thumbs = await grid(app);
    await thumbs.nth(1).click();
    await page.getByRole("button", { name: "Eliminar" }).click();
    await expect(thumbs).toHaveCount(2);
    await expect(app.toast()).toContainText("Se eliminó 1 página.");
    await app.toast().getByRole("button", { name: "Deshacer" }).click();
    await expect(thumbs).toHaveCount(3);
    await thumbs.nth(0).click();
    await page.keyboard.press("Delete");
    await expect(thumbs).toHaveCount(2);
    const { bytes } = await app.downloadAll();
    expect(await order(bytes)).toEqual([2, 3]);
  });

  test("Supr sin páginas seleccionadas no borra la que se lee", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await page.keyboard.press("Delete");
    await page.keyboard.press("Backspace");
    await expect(page.locator(".docstate")).toHaveText("3 páginas, sin cambios");
  });

  test("sin páginas, ofrece deshacer o añadir otro PDF", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await grid(app);
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.press("Delete");
    await expect(page.getByRole("heading", { name: "No quedan páginas." })).toBeVisible();
    await expect(page.getByRole("button", { name: "Descargar PDF" })).toBeDisabled();
    await page.locator(".empty").getByRole("button", { name: "Deshacer" }).click();
    await expect(page.locator(".docstate")).toHaveText("3 páginas, sin cambios");
  });

  test("extrae solo las páginas seleccionadas, sin tocar el documento", async ({ app, page }) => {
    await app.open("anexo.pdf");
    const thumbs = await grid(app);
    await thumbs.nth(2).click();
    await thumbs.nth(0).click({ modifiers: ["ControlOrMeta"] });
    const { name, bytes } = await app.download(() => page.getByRole("button", { name: "Extraer" }).click());
    expect(name).toBe("anexo (extracto).pdf");
    expect(await order(bytes)).toEqual([1, 3]);
    await expect(page.locator(".docstate")).toHaveText("3 páginas, sin cambios");
  });

  test("deshacer y rehacer recorren todos los pasos, también con el teclado", async ({ app, page }) => {
    await app.open("anexo.pdf");
    const thumbs = await grid(app);
    await thumbs.nth(0).click();
    await page.keyboard.press("r");
    await page.keyboard.press("Alt+ArrowRight");
    await page.keyboard.press("Delete");
    await expect(thumbs).toHaveCount(2);
    await page.keyboard.press("ControlOrMeta+z");
    await page.keyboard.press("ControlOrMeta+z");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.locator(".docstate")).toHaveText("3 páginas, sin cambios");
    await expect(page.locator(".topbar").getByRole("button", { name: "Deshacer" })).toBeDisabled();
    // The removal's own offer to undo went away with it.
    await expect(app.toast().getByRole("button", { name: "Deshacer" })).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await page.keyboard.press("ControlOrMeta+y");
    await page.keyboard.press("ControlOrMeta+y");
    await expect(thumbs).toHaveCount(2);
    await expect(page.locator(".topbar").getByRole("button", { name: "Rehacer" })).toBeDisabled();
  });

  test("descargar deja el documento sin cambios pendientes y Ctrl+S también descarga", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await page.keyboard.press("r");
    await expect(page.locator(".docstate")).toContainText("con cambios sin descargar");
    const { name } = await app.download(() => page.keyboard.press("ControlOrMeta+s"));
    expect(name).toBe("anexo (editado).pdf");
    await expect(page.locator(".docstate")).toHaveText("3 páginas, sin cambios");
  });

  test("cerrar con cambios pide confirmación; sin cambios cierra directo", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await page.getByRole("button", { name: "Cerrar documento" }).click();
    await expect(page.getByRole("button", { name: "Elegir PDF" })).toBeVisible();
    await app.open("anexo.pdf");
    await page.keyboard.press("r");
    await page.getByRole("button", { name: "Cerrar documento" }).click();
    const dialog = page.getByRole("dialog", { name: "¿Cerrar anexo.pdf sin descargar?" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Seguir editando" }).click();
    await expect(dialog).toBeHidden();
    await page.getByRole("button", { name: "Cerrar documento" }).click();
    await page.getByRole("button", { name: "Cerrar sin descargar" }).click();
    await expect(page.getByRole("button", { name: "Elegir PDF" })).toBeVisible();
    await expect(page).toHaveTitle("Pliego, editor de PDF");
  });

  test("con cambios, salir de la página pide confirmación al navegador", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await page.keyboard.press("r");
    let asked = false;
    page.on("dialog", (d) => {
      asked = d.type() === "beforeunload";
      void d.accept();
    });
    await page.reload();
    expect(asked).toBe(true);
    // Accepting leaves: the start page is back.
    await expect(page.getByRole("button", { name: "Elegir PDF" })).toBeVisible();
  });
});

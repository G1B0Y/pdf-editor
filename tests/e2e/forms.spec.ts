import { expect, pdfLib, pdfTexts, test, type App } from "./app";

async function fillAll(app: App) {
  const { page } = app;
  await page.getByRole("textbox", { name: "nombre" }).fill("María Núñez Tapia");
  await page.getByRole("textbox", { name: "correo" }).fill("maria@correo.pe");
  await page.getByRole("textbox", { name: "comentarios" }).fill("Quisiera el turno de la tarde.\nGracias.");
  await page.getByRole("checkbox", { name: "acepto" }).check();
  await page.getByRole("radio", { name: "turno: tarde" }).check();
  await page.getByRole("combobox", { name: "pais" }).selectOption("Chile");
  await page.getByRole("listbox", { name: "intereses" }).selectOption(["Diseño", "Música"]);
  const city = page.getByRole("textbox", { name: "ciudad" });
  await city.scrollIntoViewIfNeeded();
  await city.fill("Tacna");
  await city.press("Enter");
}

test.describe("Formularios", () => {
  test("cuenta los campos y ofrece cómo descargarlos", async ({ app, page }) => {
    await app.open("formulario.pdf");
    const bar = page.getByRole("toolbar", { name: "Formulario" });
    await expect(bar).toContainText("8 campos para rellenar");
    await expect(bar.getByRole("radio", { name: "Editable" })).toHaveAttribute("aria-checked", "true");
  });

  test("rellena todos los tipos de campo y el PDF editable los conserva", async ({ app, page }) => {
    await app.open("formulario.pdf");
    await fillAll(app);
    await expect(page.locator(".docstate")).toContainText("con cambios");
    const { bytes } = await app.downloadAll();
    const form = (await pdfLib(bytes)).getForm();
    expect(form.getTextField("nombre").getText()).toBe("María Núñez Tapia");
    expect(form.getTextField("correo").getText()).toBe("maria@correo.pe");
    expect(form.getTextField("comentarios").getText()).toBe("Quisiera el turno de la tarde.\nGracias.");
    expect(form.getCheckBox("acepto").isChecked()).toBe(true);
    expect(form.getRadioGroup("turno").getSelected()).toBe("tarde");
    expect(form.getDropdown("pais").getSelected()).toEqual(["Chile"]);
    expect(form.getOptionList("intereses").getSelected().sort()).toEqual(["Diseño", "Música"]);
    expect(form.getTextField("ciudad").getText()).toBe("Tacna");
  });

  test("«Fijo» escribe los valores en la página y quita los campos", async ({ app, page }) => {
    await app.open("formulario.pdf");
    await fillAll(app);
    await page.getByRole("toolbar", { name: "Formulario" }).getByRole("radio", { name: "Fijo" }).click();
    const { bytes } = await app.downloadAll();
    await expect(app.toast()).toContainText("PDF descargado");
    const pdf = await pdfLib(bytes);
    expect(pdf.getForm().getFields()).toHaveLength(0);
    const text = (await pdfTexts(bytes)).join(" ");
    expect(text).toContain("María Núñez Tapia");
    expect(text).toContain("Tacna");
    // The choice is remembered for next time.
    await page.reload();
    await app.open("formulario.pdf");
    await expect(page.getByRole("toolbar", { name: "Formulario" }).getByRole("radio", { name: "Fijo" })).toHaveAttribute("aria-checked", "true");
  });

  test("Escape descarta lo escrito en un campo; deshacer y rehacer recorren los valores", async ({ app, page }) => {
    await app.open("formulario.pdf");
    const name = page.getByRole("textbox", { name: "nombre" });
    await name.fill("Primero");
    await name.press("Tab");
    await name.click();
    await name.fill("Descartado");
    await name.press("Escape");
    await expect(name).toHaveValue("Primero");
    await page.locator(".topbar").getByRole("button", { name: "Deshacer" }).click();
    await expect(name).toHaveValue("");
    await page.locator(".topbar").getByRole("button", { name: "Rehacer" }).click();
    await expect(name).toHaveValue("Primero");
  });

  test("un radio marcado se desmarca con otro clic", async ({ app, page }) => {
    await app.open("formulario.pdf");
    const tarde = page.getByRole("radio", { name: "turno: tarde" });
    await tarde.click();
    await expect(tarde).toBeChecked();
    await tarde.click();
    await expect(tarde).not.toBeChecked();
  });

  test("las letras que se escriben en un campo no cambian de herramienta", async ({ app, page }) => {
    await app.open("formulario.pdf");
    await page.getByRole("textbox", { name: "nombre" }).click();
    await page.keyboard.type("Eduardo Torres");
    await expect(app.tool("Seleccionar")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("textbox", { name: "nombre" })).toHaveValue("Eduardo Torres");
  });

  test("firma dentro del campo de firma", async ({ app, page }) => {
    await app.open("formulario.pdf");
    const signHere = page.getByRole("button", { name: "Firmar aquí" });
    await signHere.scrollIntoViewIfNeeded();
    const field = (await signHere.boundingBox())!;
    await signHere.click();
    const pad = (await page.locator(".sig-pad").boundingBox())!;
    await page.mouse.move(pad.x + 40, pad.y + 100);
    await page.mouse.down();
    for (let i = 0; i < 30; i++) await page.mouse.move(pad.x + 40 + i * 12, pad.y + 100 - Math.sin(i / 2) * 30);
    await page.mouse.up();
    await page.getByRole("button", { name: "Guardar y colocar" }).click();
    await expect(signHere).toBeHidden();
    const sig = (await page.locator(".desk .ann-hit").first().boundingBox())!;
    // The signature sits inside the field.
    expect(sig.x).toBeGreaterThanOrEqual(field.x - 2);
    expect(sig.x + sig.width).toBeLessThanOrEqual(field.x + field.width + 2);
    const { bytes } = await app.downloadAll();
    expect((await pdfLib(bytes)).getPageCount()).toBe(2);
  });

  test("un formulario cifrado también se rellena y descarga", async ({ app, page }) => {
    await app.open("enc-aes128.pdf");
    await page.getByRole("textbox", { name: "nombre" }).fill("Desde un PDF cifrado");
    await page.getByRole("textbox", { name: "nombre" }).press("Tab");
    const { bytes } = await app.downloadAll();
    const pdf = await pdfLib(bytes);
    expect(pdf.isEncrypted).toBe(false);
    expect(pdf.getForm().getTextField("nombre").getText()).toBe("Desde un PDF cifrado");
  });

  test("el mismo formulario dos veces: cada copia guarda lo suyo", async ({ app, page }) => {
    await app.open("formulario.pdf", "formulario.pdf");
    const names = page.getByRole("textbox", { name: "nombre" });
    await expect(names).toHaveCount(2);
    await names.nth(0).fill("Ana");
    await names.nth(0).press("Tab");
    await names.nth(1).scrollIntoViewIfNeeded();
    await names.nth(1).fill("Beto");
    await names.nth(1).press("Tab");
    await expect(names.nth(0)).toHaveValue("Ana");
    const { bytes } = await app.downloadAll();
    const fields = (await pdfLib(bytes)).getForm().getFields();
    const unique = new Set(fields.map((f) => f.getName()));
    expect(unique.size).toBe(fields.length);
    const form = (await pdfLib(bytes)).getForm();
    expect(form.getTextField("nombre").getText()).toBe("Ana");
    expect(form.getTextField("nombre (2)").getText()).toBe("Beto");
  });

  test("las miniaturas muestran los valores escritos", async ({ app, page }) => {
    await app.open("formulario.pdf");
    await page.getByRole("textbox", { name: "nombre" }).fill("Visible en miniatura");
    await page.getByRole("textbox", { name: "nombre" }).press("Tab");
    await expect(page.locator('.rail .fm-static[data-text="Visible en miniatura"]')).toBeVisible();
  });
});

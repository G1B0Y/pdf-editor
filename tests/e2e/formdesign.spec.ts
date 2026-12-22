import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { PDFDict, PDFHexString, PDFName, PDFString, PDFTextField } from "pdf-lib";
import { axe, expect, noHorizontalOverflow, pdfLib, test, type App } from "./app";

const panel = (app: App) => app.page.getByRole("complementary", { name: "Campos del formulario" });
const palette = (app: App) => app.page.getByRole("toolbar", { name: "Campos" });

async function fromMenu(app: App, item: string) {
  await app.page.getByRole("button", { name: "Documento", exact: true }).click();
  await app.page.getByRole("menuitem", { name: item }).click();
}

/** Picks a field tool and draws a box with it, in fractions of the page. */
async function draw(app: App, tool: string, from: [number, number], to: [number, number]) {
  await palette(app).getByRole("button", { name: tool }).click();
  await app.drag(from, to);
}

/** Changes a setting of the selected field the way a person does: type, then leave the box. */
async function setText(app: App, label: string, value: string) {
  const box = panel(app).getByLabel(label, { exact: true });
  await box.fill(value);
  await box.press("Tab");
}

test.describe("Diseñar formularios", () => {
  test("crea campos con formato y cálculo, exige los obligatorios y los escribe en el PDF", async ({ app, page }) => {
    await app.open("carta.pdf");
    await fromMenu(app, "Crear un formulario");
    await expect(palette(app)).toBeVisible();
    await expect(panel(app)).toContainText("Aún no hay campos");

    await draw(app, "Texto", [0.12, 0.42], [0.55, 0.45]);
    await setText(app, "Nombre", "Cliente");
    await panel(app).getByRole("checkbox", { name: "Obligatorio" }).check();
    await setText(app, "Texto de ayuda (opcional)", "Nombre del cliente");

    for (const [name, y] of [["Precio", 0.5], ["IGV", 0.55]] as const) {
      await draw(app, "Texto", [0.12, y], [0.4, y + 0.03]);
      await setText(app, "Nombre", name);
      await panel(app).getByLabel("Acepta").selectOption("currency");
    }
    await draw(app, "Texto", [0.12, 0.6], [0.4, 0.63]);
    await setText(app, "Nombre", "Total");
    await panel(app).getByLabel("Calcular").selectOption("SUM");
    await panel(app).getByRole("checkbox", { name: "Precio" }).check();
    await panel(app).getByRole("checkbox", { name: "IGV" }).check();
    await expect(panel(app).getByLabel("Acepta")).toHaveValue("number");
    await expect(panel(app).getByRole("checkbox", { name: "Solo lectura" })).toBeChecked();
    await panel(app).getByLabel("Acepta").selectOption("currency");

    // A group of two options: the second joins the first while it is selected.
    await draw(app, "Opción", [0.6, 0.5], [0.62, 0.51]);
    await setText(app, "Grupo", "Pago");
    await setText(app, "Valor de esta opción", "Contado");
    await app.clickAt([0.7, 0.505]);
    await setText(app, "Valor de esta opción", "Crédito");
    await panel(app).getByRole("button", { name: "Todos los campos" }).click();
    await expect(panel(app)).toContainText(/Campos\s*5/);
    await expect(panel(app).getByRole("button", { name: /Pago: Crédito/ })).toBeVisible();
    expect(await axe(page)).toEqual([]);

    await page.getByRole("button", { name: "Terminar" }).click();
    await expect(palette(app)).toBeHidden();
    await page.getByRole("textbox", { name: "Precio" }).fill("1200");
    await page.getByRole("textbox", { name: "IGV" }).fill("216");
    await page.getByRole("textbox", { name: "IGV" }).press("Tab");
    await expect(page.getByRole("textbox", { name: "Precio" })).toHaveValue("S/ 1,200.00");
    await expect(page.getByRole("textbox", { name: "Total" })).toHaveValue("S/ 1,416.00");

    // The required field is empty: the download stops, says which, and marks it.
    await page.getByRole("button", { name: "Descargar PDF" }).click();
    await expect(app.toast()).toContainText("1 campo obligatorio está vacío: «Cliente»");
    await expect(page.locator(".desk .fm[data-invalid]")).toHaveCount(1);
    await expect(page.getByRole("textbox", { name: "Nombre del cliente" })).toBeFocused();
    await page.getByRole("textbox", { name: "Nombre del cliente" }).fill("Ana Quispe");
    await page.getByRole("radio", { name: "Pago: Crédito" }).check();

    const { bytes } = await app.downloadAll();
    const pdf = await pdfLib(bytes);
    const form = pdf.getForm();
    expect(form.getFields().map((f) => f.getName()).sort()).toEqual(["Cliente", "IGV", "Pago", "Precio", "Total"]);
    const cliente = form.getTextField("Cliente");
    expect(cliente.getText()).toBe("Ana Quispe");
    expect(cliente.isRequired()).toBe(true);
    expect(cliente.acroField.dict.lookup(PDFName.of("TU"), PDFHexString, PDFString).decodeText()).toBe("Nombre del cliente");
    expect(form.getTextField("Precio").getText()).toBe("1200");
    expect(form.getTextField("Total").getText()).toBe("1416");
    expect(form.getTextField("Total").isReadOnly()).toBe(true);
    expect(form.getRadioGroup("Pago").getSelected()).toBe("Crédito");
    // Acrobat keeps formatting and calculating: the scripts and the calculation order are there.
    const aa = form.getTextField("Total").acroField.dict.lookup(PDFName.of("AA"), PDFDict);
    expect(aa.has(PDFName.of("C")) && aa.has(PDFName.of("F"))).toBe(true);
    expect(pdf.catalog.lookup(PDFName.of("AcroForm"), PDFDict).has(PDFName.of("CO"))).toBe(true);
  });

  test("edita los campos que ya traía el PDF: mover, renombrar y quitar", async ({ app, page }) => {
    await app.open("formulario.pdf");
    await page.getByRole("textbox", { name: "correo" }).fill("ana@correo.pe");
    await page.getByRole("toolbar", { name: "Formulario" }).getByRole("button", { name: "Editar campos" }).click();
    await expect(panel(app)).toContainText(/Campos\s*9/);

    const box = (await page.locator('.df[title="correo"]').boundingBox())!;
    await page.mouse.move(box.x + 20, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + 20, box.y + box.height / 2 + 40, { steps: 6 });
    await page.mouse.up();
    await setText(app, "Nombre", "email");
    await page.locator('.df[title="ciudad"]').click();
    await panel(app).getByRole("button", { name: "Eliminar" }).click();
    await expect(page.locator('.df[title="ciudad"]')).toHaveCount(0);
    await page.getByRole("button", { name: "Terminar" }).click();

    // The value written before follows the field to its new name.
    await expect(page.getByRole("textbox", { name: "email" })).toHaveValue("ana@correo.pe");
    const { bytes } = await app.downloadAll();
    const form = (await pdfLib(bytes)).getForm();
    const names = form.getFields().map((f) => f.getName());
    expect(names).toContain("email");
    expect(names).not.toContain("correo");
    expect(names).not.toContain("ciudad");
    expect(names).toContain("nombre");
    expect(form.getTextField("email").getText()).toBe("ana@correo.pe");
    expect(form.getField("email")).toBeInstanceOf(PDFTextField);
  });

  test("teclado: herramientas con letras, flechas para mover, Supr para quitar y Escape", async ({ app, page }) => {
    await app.open("carta.pdf");
    await fromMenu(app, "Crear un formulario");
    await page.keyboard.press("c");
    await expect(palette(app).getByRole("button", { name: "Casilla" })).toHaveAttribute("aria-pressed", "true");
    await app.clickAt([0.3, 0.5]);
    const field = page.locator(".desk .df").first();
    await expect(field).toHaveAttribute("data-kind", "checkbox");
    // Back to the select tool after drawing one; the new field is selected.
    await expect(palette(app).getByRole("button", { name: "Seleccionar" })).toHaveAttribute("aria-pressed", "true");
    await page.locator(".desk").click({ position: { x: 5, y: 5 }, force: true }).catch(() => undefined);
    await field.click();
    const before = (await field.boundingBox())!;
    await page.keyboard.press("Shift+ArrowRight");
    await expect.poll(async () => (await field.boundingBox())!.x).toBeGreaterThan(before.x + 5);
    await page.keyboard.press("Control+d");
    await expect(page.locator(".desk .df")).toHaveCount(2);
    await page.keyboard.press("Delete");
    await expect(page.locator(".desk .df")).toHaveCount(1);
    await page.keyboard.press("Control+z");
    await expect(page.locator(".desk .df")).toHaveCount(2);
    await page.keyboard.press("Escape");
    await expect(panel(app).getByRole("button", { name: "Todos los campos" })).toBeHidden();
  });

  test("detecta los campos de un formulario plano y les pone nombre", async ({ app, page }) => {
    await app.open("formulario-plano.pdf");
    await expect(page.getByRole("toolbar", { name: "Formulario" })).toBeHidden();
    await fromMenu(app, "Crear un formulario");
    await page.getByRole("button", { name: "Detectar campos" }).click();
    await expect(app.toast()).toContainText("Se añadieron 15 campos");
    const names = await panel(app).locator(".fp-name").allTextContents();
    expect(names).toEqual(expect.arrayContaining(["Nombre completo", "DNI", "Teléfono", "Dirección", "Sí", "No", "Empresa", "Comentarios", "Firma", "Fecha"]));
    await expect(page.locator('.df[title="Sí"]')).toHaveAttribute("data-kind", "checkbox");
    await expect(page.locator('.df[title="Comentarios"]')).toHaveAttribute("data-kind", "text");
    await expect(page.locator('.df[title="Firma"]')).toHaveAttribute("data-kind", "signature");
    // Run again: nothing new, the places already have fields.
    await page.getByRole("button", { name: "Detectar campos" }).click();
    await expect(app.toast()).toContainText("No se encontraron");
    // One step to undo all of them.
    await page.keyboard.press("Control+z");
    await expect(page.locator(".desk .df")).toHaveCount(0);
  });

  test("exporta, vacía e importa los datos (XFDF, CSV, JSON y FDF)", async ({ app, page }) => {
    await app.open("formulario.pdf");
    await page.getByRole("textbox", { name: "nombre" }).fill("Ana Núñez");
    await page.getByRole("checkbox", { name: "acepto" }).check();
    await page.getByRole("listbox", { name: "intereses" }).selectOption(["Diseño", "Música"]);
    for (const format of ["XFDF", "CSV", "JSON", "FDF"]) {
      await fromMenu(app, "Exportar datos del formulario…");
      const dialog = page.getByRole("dialog", { name: "Exportar los datos del formulario" });
      await dialog.getByRole("radio", { name: new RegExp(`^${format}`) }).check();
      if (format === "XFDF") expect(await axe(page)).toEqual([]);
      const file = await app.download(() => dialog.getByRole("button", { name: "Descargar los datos" }).click());
      expect(file.name).toBe(`formulario (datos).${format.toLowerCase()}`);

      await fromMenu(app, "Vaciar el formulario");
      await expect(page.getByRole("textbox", { name: "nombre" })).toHaveValue("");
      await expect(page.getByRole("checkbox", { name: "acepto" })).not.toBeChecked();
      await page.locator('input[aria-label="Archivo de datos del formulario"]').setInputFiles({ name: file.name, mimeType: "application/octet-stream", buffer: Buffer.from(file.bytes) });
      await expect(app.toast()).toContainText("Se cargaron");
      await expect(page.getByRole("textbox", { name: "nombre" })).toHaveValue("Ana Núñez");
      await expect(page.getByRole("checkbox", { name: "acepto" })).toBeChecked();
      await expect(page.getByRole("listbox", { name: "intereses" })).toHaveValues(["Diseño", "Música"]);
    }
    // A file that is not form data says so.
    await page.locator('input[aria-label="Archivo de datos del formulario"]').setInputFiles({ name: "nota.txt", mimeType: "text/plain", buffer: Buffer.from("hola") });
    await expect(app.toast()).toContainText("no tiene datos de formulario");
    // Data for another form matches nothing.
    await page.locator('input[aria-label="Archivo de datos del formulario"]').setInputFiles({ name: "otro.json", mimeType: "application/json", buffer: Buffer.from('{"x": 1}') });
    await expect(app.toast()).toContainText("Ninguno de los campos");
  });
});

test.describe("Formularios diseñados con otras funciones", () => {
  test("en una página recortada y con contraseña, el campo queda donde se dibujó", async ({ app, page }) => {
    await app.open("carta.pdf");
    await fromMenu(app, "Recortar páginas…");
    const crop = page.getByRole("dialog", { name: "Recortar páginas" });
    await crop.getByLabel("Arriba").fill("30");
    await crop.getByLabel("Izquierda").fill("20");
    await crop.getByRole("button", { name: "Recortar", exact: true }).click();
    await expect(crop).toBeHidden();

    await fromMenu(app, "Crear un formulario");
    await draw(app, "Texto", [0.2, 0.4], [0.6, 0.45]);
    await setText(app, "Nombre", "Referencia");
    await page.getByRole("button", { name: "Terminar" }).click();
    await page.getByRole("textbox", { name: "Referencia" }).fill("Exp. 2026-118");

    await fromMenu(app, "Proteger con contraseña…");
    const lock = page.getByRole("dialog", { name: "Proteger con contraseña" });
    await lock.getByLabel("Contraseña para abrir", { exact: true }).fill("clave");
    await lock.getByLabel("Repítela").first().fill("clave");
    await lock.getByRole("button", { name: "Proteger el PDF" }).click();
    await expect(lock).toBeHidden();

    const { bytes } = await app.downloadAll();
    const doc = await pdfjs.getDocument({ data: bytes.slice(), verbosity: 0, password: "clave" }).promise;
    const page1 = await doc.getPage(1);
    const widgets = (await page1.getAnnotations()) as Array<{ fieldName?: string; fieldValue?: string; rect: number[] }>;
    const field = widgets.find((w) => w.fieldName === "Referencia")!;
    expect(field.fieldValue).toBe("Exp. 2026-118");
    // The page shows only its crop box: the field sits at the same fractions of it as on screen.
    const [x0, y0, x1, y1] = page1.view;
    const w = x1 - x0;
    const h = y1 - y0;
    expect((field.rect[0] - x0) / w).toBeCloseTo(0.2, 1);
    expect((field.rect[2] - x0) / w).toBeCloseTo(0.6, 1);
    expect((y1 - field.rect[3]) / h).toBeCloseTo(0.4, 1);
    expect((y1 - field.rect[1]) / h).toBeCloseTo(0.45, 1);
    await doc.loadingTask.destroy();
  });
});

test.describe("Diseñar formularios en el móvil @mobile", () => {
  test("la paleta, la barra y el panel caben", async ({ app, page }) => {
    await app.open("formulario.pdf");
    await page.getByRole("toolbar", { name: "Formulario" }).getByRole("button", { name: "Editar campos" }).click();
    await expect(palette(app)).toBeVisible();
    await noHorizontalOverflow(page);
    // The panel waits until a field is picked, so the page and the palette stay in view.
    await expect(panel(app)).toBeHidden();
    const vp = page.viewportSize()!;
    for (const el of [page.getByRole("button", { name: "Terminar" }), page.getByRole("button", { name: "Detectar campos" }), palette(app)]) {
      const b = (await el.boundingBox())!;
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(vp.width);
    }
    await page.locator('.df[title="nombre"]').click();
    await expect(panel(app).getByLabel("Nombre", { exact: true })).toHaveValue("nombre");
    const sheet = (await panel(app).boundingBox())!;
    expect(sheet.x).toBeGreaterThanOrEqual(0);
    expect(sheet.x + sheet.width).toBeLessThanOrEqual(vp.width + 1);
    await noHorizontalOverflow(page);
    const done = (await page.getByRole("button", { name: "Terminar" }).boundingBox())!;
    expect(done.x + done.width).toBeLessThanOrEqual(vp.width);
    await page.getByRole("button", { name: "Terminar" }).click();
    await expect(palette(app)).toBeHidden();
  });
});

import { expect, fixturePath, pdfLib, pdfTexts, test } from "./app";

test.describe("Abrir archivos", () => {
  test("la portada invita a abrir un PDF y no tiene cambios", async ({ app, page }) => {
    await expect(page.getByRole("heading", { name: "Suelta un PDF sobre la mesa." })).toBeVisible();
    await expect(page.getByRole("button", { name: "Elegir PDF" })).toBeEnabled();
    await expect(page).toHaveTitle("Pliego, editor de PDF");
    void app;
  });

  test("abre un PDF, muestra sus páginas y el título cambia", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await expect(page.locator(".docname")).toHaveText("anexo.pdf");
    await expect(page.locator(".docstate")).toHaveText("3 páginas, sin cambios");
    await expect(page.locator(".desk .sheet-page")).toHaveCount(3);
    await expect(page.getByRole("listbox", { name: "Páginas del documento" }).getByRole("option")).toHaveCount(3);
    await expect(page).toHaveTitle("anexo.pdf | Pliego");
  });

  test("abre varios PDF a la vez y los une en ese orden", async ({ app, page }) => {
    await app.open("carta.pdf", "anexo.pdf");
    await expect(page.locator(".docstate")).toHaveText("4 páginas, sin cambios");
    const { name, bytes } = await app.downloadAll();
    expect(name).toBe("carta (unido).pdf");
    const texts = await pdfTexts(bytes);
    expect(texts).toHaveLength(4);
    expect(texts[0]).toContain("Estudio Contable Andino");
  });

  test("añadir otro PDF pone sus páginas al final y se puede deshacer", async ({ app, page }) => {
    await app.open("carta.pdf");
    await app.add("anexo.pdf");
    await expect(page.locator(".docstate")).toHaveText("4 páginas, con cambios sin descargar");
    await expect(app.toast()).toContainText("Se añadieron 3 páginas de «anexo.pdf» al final.");
    await page.getByRole("button", { name: "Deshacer" }).click();
    await expect(page.locator(".docstate")).toHaveText("1 página, sin cambios");
  });

  test("también abre arrastrando el archivo sobre la ventana", async ({ app, page }) => {
    const { readFileSync } = await import("node:fs");
    const b64 = readFileSync(fixturePath("carta.pdf")).toString("base64");
    const dt = await page.evaluateHandle((data) => {
      const bin = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const t = new DataTransfer();
      t.items.add(new File([bin], "soltado.pdf", { type: "application/pdf" }));
      return t;
    }, b64);
    await page.dispatchEvent("body", "dragenter", { dataTransfer: dt });
    await expect(page.getByRole("heading", { name: "Suéltalo." })).toBeVisible();
    await page.dispatchEvent("body", "drop", { dataTransfer: dt });
    await expect(page.locator(".docname")).toHaveText("soltado.pdf");
    void app;
  });

  test("rechaza archivos que no son PDF ni imágenes con un mensaje claro", async ({ app, page }) => {
    await app.fileInput.setInputFiles({ name: "notas.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: Buffer.from("PK") });
    await expect(app.toast()).toContainText("«notas.docx» no es un PDF ni una imagen");
    await expect(page.getByRole("button", { name: "Elegir PDF" })).toBeVisible();
  });

  test("avisa si el PDF está dañado o es falso", async ({ app }) => {
    app.allowed.push(/./);
    await app.fileInput.setInputFiles(fixturePath("falso.pdf"));
    await expect(app.toast()).toContainText("«falso.pdf» está dañado o no es un PDF válido");
    await app.fileInput.setInputFiles(fixturePath("danado.pdf"));
    await expect(app.toast()).toContainText("danado.pdf");
  });

  test("pide la contraseña, avisa si no es correcta y abre con la buena", async ({ app, page }) => {
    await app.fileInput.setInputFiles(fixturePath("con-clave.pdf"));
    const dialog = page.getByRole("dialog", { name: "«con-clave.pdf» pide contraseña" });
    await expect(dialog).toBeVisible();
    const field = dialog.getByLabel("Contraseña del PDF");
    await expect(field).toBeFocused();
    await expect(dialog.getByRole("button", { name: "Abrir" })).toBeDisabled();
    await field.fill("mala");
    await field.press("Enter");
    await expect(dialog.getByRole("alert")).toContainText("Esa contraseña no abre el archivo");
    await expect(field).toHaveValue("");
    await field.fill("abc");
    await dialog.getByRole("button", { name: "Abrir" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator(".docname")).toHaveText("con-clave.pdf");
    await app.waitForPages();
    // The download keeps the password it was opened with, and the lock says so.
    await expect(page.getByLabel("Se descarga con contraseña")).toBeVisible();
    const { bytes } = await app.downloadAll();
    await expect(pdfTexts(bytes)).rejects.toThrow(/password/i);
    expect((await pdfTexts(bytes, "abc"))[0]).toContain("Estudio Contable Andino");
  });

  test("cancelar la contraseña deja la portada como estaba", async ({ app, page }) => {
    await app.fileInput.setInputFiles(fixturePath("con-clave.pdf"));
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("button", { name: "Elegir PDF" })).toBeEnabled();
    await expect(app.toast()).toHaveCount(0);
  });

  for (const file of ["restringido.pdf", "enc-rc4-40.pdf", "enc-rc4-128.pdf", "enc-aes128.pdf", "enc-aes256.pdf"]) {
    test(`abre y descarga ${file}, que tiene restricciones de seguridad`, async ({ app, page }) => {
      await app.open(file);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await page.keyboard.press("r");
      const { bytes } = await app.downloadAll();
      const pdf = await pdfLib(bytes);
      expect(pdf.isEncrypted).toBe(false);
      expect(pdf.getPage(0).getRotation().angle % 360).toBe(90);
      await expect(app.toast()).toContainText("PDF descargado");
    });
  }

  test("abre un PDF de 120 páginas y lo descarga entero", async ({ app, page }) => {
    const { PDFDocument, StandardFonts } = await import("pdf-lib");
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    for (let i = 1; i <= 120; i++) doc.addPage([595, 842]).drawText(`Pagina ${i}`, { x: 50, y: 780, size: 24, font });
    const { writeFileSync, mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const path = `${mkdtempSync(`${tmpdir()}/pliego-`)}/largo.pdf`;
    writeFileSync(path, await doc.save());
    await app.fileInput.setInputFiles(path);
    await expect(page.locator(".docstate")).toHaveText("120 páginas, sin cambios");
    // Scroll to the end: the last page gets drawn.
    await page.locator(".desk .sheet-page").last().scrollIntoViewIfNeeded();
    await expect(page.locator(".desk .sheet-page").last().locator(".page-canvas")).toHaveAttribute("data-ready", "true");
    const { bytes } = await app.downloadAll();
    const texts = await pdfTexts(bytes);
    expect(texts).toHaveLength(120);
    expect(texts[119]).toBe("Pagina 120");
  });

  test("una página enorme (A0 apaisado) se dibuja a cualquier zoom", async ({ app, page }) => {
    const { PDFDocument, StandardFonts } = await import("pdf-lib");
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    doc.addPage([3370, 2384]).drawText("Plano", { x: 100, y: 2200, size: 120, font });
    const { writeFileSync, mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const path = `${mkdtempSync(`${tmpdir()}/pliego-`)}/plano.pdf`;
    writeFileSync(path, await doc.save());
    await app.fileInput.setInputFiles(path);
    await app.waitForPages();
    for (let i = 0; i < 9; i++) await page.getByRole("button", { name: "Acercar" }).click();
    await expect(page.getByRole("button", { name: /^Zoom 400 %/ })).toBeVisible();
    await page.waitForTimeout(600);
    const canvas = page.locator(".desk .page-canvas").first();
    await expect(canvas).toHaveAttribute("data-ready", "true");
    const size = await canvas.evaluate((c: HTMLCanvasElement) => c.width * c.height);
    expect(size).toBeGreaterThan(0);
    expect(size).toBeLessThanOrEqual(16_000_000);
  });
});

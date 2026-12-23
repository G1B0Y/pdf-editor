import { unzipSync } from "fflate";
import { axe, expect, fixturePath, noHorizontalOverflow, pdfTexts, test } from "./app";

test.describe("Procesar varios PDF", () => {
  test("desde el inicio: varios archivos con los mismos pasos, en un ZIP, y lo que falla se explica", async ({ app, page }) => {
    await page.getByRole("button", { name: "Procesar varios PDF por separado" }).click();
    const d = page.getByRole("dialog", { name: "Procesar varios PDF" });
    await expect(d.getByRole("button", { name: /^Procesar/ })).toBeDisabled();
    await d.getByLabel("PDF para procesar").setInputFiles([fixturePath("carta.pdf"), fixturePath("anexo.pdf"), fixturePath("con-clave.pdf"), fixturePath("logo.png")]);
    await expect(d.getByRole("alert")).toHaveText("«logo.png» no es un PDF: no se agregó.");
    const list = d.getByRole("listitem");
    await expect(list).toHaveCount(3);
    // The order is the order of the Bates numbers.
    await d.getByRole("button", { name: "Subir anexo.pdf" }).click();
    await expect(list.first()).toContainText("anexo.pdf");
    // No step chosen yet: nothing to do.
    await expect(d.getByRole("button", { name: "Procesar 3 archivos" })).toBeDisabled();
    await d.getByLabel("Numeración Bates").check();
    await d.getByLabel("Prefijo").fill("EXP-");
    await d.getByLabel("Empieza en").fill("41");
    await d.getByLabel("Números de página").check();
    expect(await axe(page)).toEqual([]);
    const zip = await app.download(() => d.getByRole("button", { name: "Procesar 3 archivos" }).click());
    expect(zip.name).toBe("PDF procesados.zip");
    await expect(d.getByRole("status")).toContainText("2 de 3 listos y descargados. Uno no se pudo procesar");
    await expect(d.getByRole("listitem").nth(2)).toContainText("Pide contraseña para abrirlo.");
    await expect(d.getByRole("listitem").nth(0)).toContainText("EXP-000041 a EXP-000043");
    const files = unzipSync(zip.bytes);
    expect(Object.keys(files)).toEqual(["anexo.pdf", "carta.pdf"]);
    const anexo = await pdfTexts(files["anexo.pdf"]);
    expect(anexo[0]).toContain("EXP-000041");
    expect(anexo[2]).toContain("3 de 3");
    expect((await pdfTexts(files["carta.pdf"]))[0]).toContain("EXP-000044");
    expect(await axe(page)).toEqual([]);

    // Back to the steps, with the same files.
    await d.getByRole("button", { name: "Cambiar los pasos" }).click();
    await expect(d.getByRole("listitem")).toHaveCount(3);
    await d.getByRole("button", { name: "Quitar con-clave.pdf" }).click();
    await d.getByRole("button", { name: "Quitar carta.pdf" }).click();
    // One file comes out as a PDF of its own.
    const one = await app.download(() => d.getByRole("button", { name: "Procesar 1 archivo" }).click());
    expect(one.name).toBe("anexo (procesado).pdf");
    await d.getByRole("button", { name: "Listo" }).click();
    await expect(d).toBeHidden();
  });

  test("con un documento abierto, desde Documento; la contraseña se pide y el PDF/A no va con ella", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.getByRole("button", { name: "Documento", exact: true }).click();
    await page.getByRole("menuitem", { name: "Procesar varios PDF…" }).click();
    const d = page.getByRole("dialog", { name: "Procesar varios PDF" });
    await d.getByLabel("PDF para procesar").setInputFiles([fixturePath("anexo.pdf")]);
    await d.getByLabel("Guardar como PDF/A").check();
    await d.getByLabel("Pedir contraseña para abrirlos").check();
    await expect(d.getByLabel("Guardar como PDF/A")).toBeDisabled();
    await expect(d.getByRole("button", { name: "Procesar 1 archivo" })).toBeDisabled();
    await d.getByLabel("Contraseña", { exact: true }).fill("lote");
    const one = await app.download(() => d.getByRole("button", { name: "Procesar 1 archivo" }).click());
    await expect(pdfTexts(one.bytes)).rejects.toThrow();
    expect((await pdfTexts(one.bytes, "lote"))[0]).toContain("Anexo");
    await d.getByRole("button", { name: "Listo" }).click();
    // The open document is as it was.
    await expect(page.locator(".docstate")).toContainText("sin cambios");
  });

  test("en el móvil el diálogo cabe y se puede usar @mobile", async ({ app, page }) => {
    await page.getByRole("button", { name: "Procesar varios PDF por separado" }).click();
    const d = page.getByRole("dialog", { name: "Procesar varios PDF" });
    await d.getByLabel("PDF para procesar").setInputFiles([fixturePath("carta.pdf"), fixturePath("anexo.pdf")]);
    await d.getByLabel("Marca de agua").check();
    await noHorizontalOverflow(page);
    await expect(d.getByRole("button", { name: "Procesar 2 archivos" })).toBeInViewport();
    const zip = await app.download(() => d.getByRole("button", { name: "Procesar 2 archivos" }).click());
    expect(Object.keys(unzipSync(zip.bytes))).toHaveLength(2);
    await expect(d.getByRole("status")).toContainText("Listos los 2");
    await noHorizontalOverflow(page);
  });
});

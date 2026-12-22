import { decodePDFRawStream, PDFArray, PDFDict, PDFName, PDFRawStream } from "pdf-lib";
import { axe, expect, fixtureBytes, fixturePath, noHorizontalOverflow, pdfLib, pdfTexts, test, type App } from "./app";
import { readAttachments } from "../../src/deliver/attachments";

// anexo.pdf: three pages. comentado.pdf: one page with a square, a text box ("OK del abogado"), a note
// with its pop-up and a hidden square. adjuntos.pdf: carries "gastos-marzo.csv". contrato-v1.pdf and
// contrato-v2.pdf: the same contract, with "doce" changed to "seis", the fourth clause taken out, a
// sixth clause added and, on the plan of page 2, the door moved.

const docMenu = (app: App) => app.page.getByRole("button", { name: "Documento", exact: true });

async function fromMenu(app: App, item: string | RegExp) {
  await docMenu(app).click();
  await app.page.getByRole("menuitem", { name: item }).click();
}

const dialog = (app: App, name: string) => app.page.getByRole("dialog", { name });

/** Annotations left on a page of a PDF, by kind. */
async function annotsOf(bytes: Uint8Array, n = 0) {
  const doc = await pdfLib(bytes);
  const annots = doc.getPage(n).node.lookup(PDFName.of("Annots"));
  if (!(annots instanceof PDFArray)) return [];
  return annots.asArray().map((r) => String((doc.context.lookup(r) as PDFDict).lookup(PDFName.of("Subtype"))));
}

/** Makes the browser's print window answer at once, keeping what it was handed. */
async function catchPrint(app: App) {
  await app.page.evaluate(() => {
    const w = window as unknown as { printed: Array<{ sheets: number; wide: number; scale: string; style: string; sizes: string[] }>; print: () => void };
    w.printed = [];
    w.print = () => {
      const root = document.getElementById("print-root")!;
      const sheets = [...root.querySelectorAll<HTMLElement>(".print-sheet")];
      w.printed.push({
        sheets: sheets.length,
        wide: sheets.filter((s) => s.classList.contains("wide")).length,
        scale: root.dataset.scale ?? "",
        style: root.querySelector("style")?.textContent ?? "",
        sizes: sheets.map((s) => `${s.style.width} × ${s.style.height}`),
      });
      window.dispatchEvent(new Event("afterprint"));
    };
  });
}
const printed = (app: App) =>
  app.page.evaluate(() => (window as unknown as { printed: Array<{ sheets: number; wide: number; scale: string; style: string; sizes: string[] }> }).printed);

test.describe("Numeración Bates", () => {
  test("numera cada página, se ve en pantalla y sigue en el próximo documento", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await fromMenu(app, "Numeración Bates…");
    const d = dialog(app, "Numeración Bates");
    await d.getByLabel("Prefijo").fill("CASO-");
    await d.getByLabel("Primer número").fill("41");
    await d.getByLabel("Dígitos").fill("5");
    await expect(d.getByText("De CASO-00041 a CASO-00043")).toBeVisible();
    await d.getByRole("radio", { name: "Abajo a la izquierda" }).click();
    await expect(d.getByRole("radio", { name: "Abajo a la izquierda" })).toHaveAttribute("aria-checked", "true");
    expect(await axe(page)).toEqual([]);
    await d.getByRole("button", { name: "Numerar todas las páginas" }).click();
    await expect(d).toBeHidden();
    await expect(app.sheet(0).locator("text.decor-bates")).toHaveText("CASO-00041");
    await expect(app.sheet(2).locator("text.decor-bates")).toHaveText("CASO-00043");

    const notice = app.toast().filter({ hasText: "PDF descargado" }).first().textContent();
    const { bytes } = await app.downloadAll();
    expect(await notice).toContain("Numerado de CASO-00041 a CASO-00043");
    const texts = await pdfTexts(bytes);
    expect(texts.map((t) => t.match(/CASO-\d+/)?.[0])).toEqual(["CASO-00041", "CASO-00042", "CASO-00043"]);

    // The next document goes on from the last number.
    await page.reload();
    await app.open("carta.pdf");
    await fromMenu(app, "Numeración Bates…");
    await expect(d.getByLabel("Primer número")).toHaveValue("44");
    await expect(d.getByLabel("Prefijo")).toHaveValue("CASO-");
    await expect(d.getByText(/sigue del último documento numerado, que terminó en CASO-00043/)).toBeVisible();
  });
});

test.describe("Aplanar", () => {
  test("las anotaciones del archivo pasan a ser parte de la página", async ({ app, page }) => {
    await app.open("comentado.pdf");
    await fromMenu(app, "Aplanar…");
    const d = dialog(app, "Aplanar");
    await expect(d.getByRole("checkbox", { name: /Lo escrito en el formulario/ })).toBeDisabled();
    const annots = d.getByRole("checkbox", { name: /Notas y anotaciones/ });
    await expect(d.getByText(/anotaciones del archivo/)).toBeVisible();
    await annots.check();
    expect(await axe(page)).toEqual([]);
    await d.getByRole("button", { name: "Guardar" }).click();
    await expect(d).toBeHidden();
    expect(await annotsOf(fixtureBytes("comentado.pdf"))).not.toEqual([]);
    const { bytes } = await app.downloadAll();
    expect(await annotsOf(bytes)).toEqual([]);
    // What the text box said is now text of the page.
    expect((await pdfTexts(bytes))[0]).toContain("OK del abogado");

    // Turned off again, the annotations stay annotations.
    await fromMenu(app, "Aplanar…");
    await annots.uncheck();
    await d.getByRole("button", { name: "Guardar" }).click();
    expect((await annotsOf((await app.downloadAll()).bytes)).length).toBeGreaterThan(0);
  });
});

test.describe("Archivos adjuntos", () => {
  test("se ven, se guardan, se agregan y se quitan, y el PDF los lleva", async ({ app, page }) => {
    await app.open("adjuntos.pdf");
    await fromMenu(app, "Archivos adjuntos (1)…");
    const d = dialog(app, "Archivos adjuntos");
    const list = d.getByRole("list", { name: "Adjuntos del documento" });
    await expect(list.getByRole("listitem")).toHaveCount(1);
    await expect(list).toContainText("gastos-marzo.csv");
    await expect(d.getByLabel("Descripción de gastos-marzo.csv")).toHaveValue("Detalle de gastos");
    expect(await axe(page)).toEqual([]);

    // Saved as it came.
    const saved = await app.download(() => d.getByRole("button", { name: "Guardar gastos-marzo.csv" }).click());
    expect(saved.name).toBe("gastos-marzo.csv");
    const [original] = readAttachments(await pdfLib(fixtureBytes("adjuntos.pdf")));
    expect(Buffer.from(saved.bytes).equals(Buffer.from(original.bytes))).toBe(true);

    // A picture attached, described; the spreadsheet taken out (and back, and out again).
    await d.getByLabel("Elegir archivos para adjuntar").setInputFiles(fixturePath("logo.png"));
    await expect(list.getByRole("listitem")).toHaveCount(2);
    await d.getByLabel("Descripción de logo.png").fill("Logo del estudio");
    await d.getByLabel("Descripción de logo.png").blur();
    await d.getByRole("button", { name: "Quitar gastos-marzo.csv" }).click();
    await expect(list.getByRole("listitem")).toHaveCount(1);
    await expect(d.getByRole("status")).toHaveText(/Se quitó «gastos-marzo.csv»/);
    await d.getByRole("button", { name: "Deshacer" }).click();
    await expect(list.getByRole("listitem")).toHaveCount(2);
    await d.getByRole("button", { name: "Quitar gastos-marzo.csv" }).click();
    await expect(list.getByRole("listitem")).toHaveCount(1);
    await d.getByRole("button", { name: "Listo" }).click();
    await expect(docMenu(app)).toBeVisible();

    const { bytes } = await app.downloadAll();
    const files = readAttachments(await pdfLib(bytes));
    expect(files.map((f) => [f.name, f.description, f.mime])).toEqual([["logo.png", "Logo del estudio", "image/png"]]);
    expect(Buffer.from(files[0].bytes).equals(Buffer.from(fixtureBytes("logo.png")))).toBe(true);
  });
});

test.describe("PDF/A", () => {
  test("se descarga con perfil de color, metadatos y las fuentes dentro", async ({ app, page }) => {
    await app.open("fotos.pdf");
    await fromMenu(app, "Guardar como PDF/A…");
    const d = dialog(app, "Guardar como PDF/A");
    await expect(d.getByText("Se guarda como PDF/A-2b, la versión más aceptada.")).toBeVisible();
    expect(await axe(page)).toEqual([]);
    const notice = app.toast().filter({ hasText: "PDF/A-2b descargado" }).first().textContent();
    const { name, bytes } = await app.download(() => d.getByRole("button", { name: "Descargar como PDF/A" }).click());
    await expect(d).toBeHidden();
    expect(name).toBe("fotos (PDF-A).pdf");
    expect(await notice).toMatch(/Se incrustaron 2 fuentes/);

    const doc = await pdfLib(bytes);
    const intents = doc.catalog.lookup(PDFName.of("OutputIntents"), PDFArray);
    const intent = intents.lookup(0, PDFDict);
    expect(String(intent.lookup(PDFName.of("S")))).toBe("/GTS_PDFA1");
    const meta = doc.catalog.lookup(PDFName.of("Metadata"));
    const xml = new TextDecoder().decode(meta instanceof PDFRawStream ? decodePDFRawStream(meta).decode() : new Uint8Array());
    expect(xml).toContain("<pdfaid:part>2</pdfaid:part>");
    expect(xml).toContain("<pdfaid:conformance>B</pdfaid:conformance>");
    // Helvetica, which readers were meant to have, now travels inside the file.
    const fonts = doc.getPage(0).node.Resources()!.lookup(PDFName.of("Font"), PDFDict);
    for (const [, ref] of fonts.entries()) {
      const font = doc.context.lookup(ref) as PDFDict;
      expect(font.lookup(PDFName.of("FontDescriptor"), PDFDict).has(PDFName.of("FontFile2"))).toBe(true);
    }
    expect(await pdfTexts(bytes)).toEqual(await pdfTexts(fixtureBytes("fotos.pdf")));
  });

  test("con contraseña avisa, y se puede quitar desde el mismo aviso", async ({ app }) => {
    await app.open("carta.pdf");
    await fromMenu(app, "Proteger con contraseña…");
    const s = dialog(app, "Proteger con contraseña");
    await s.getByLabel("Contraseña para abrir", { exact: true }).fill("clave");
    await s.getByLabel("Repítela").first().fill("clave");
    await s.getByRole("button", { name: "Proteger el PDF" }).click();
    await expect(s).toBeHidden();

    await fromMenu(app, "Guardar como PDF/A…");
    const d = dialog(app, "Guardar como PDF/A");
    await expect(d.getByRole("alert")).toContainText("Tiene contraseña, y PDF/A no la permite");
    await expect(d.getByRole("button", { name: "Descargar como PDF/A" })).toBeDisabled();
    await d.getByRole("button", { name: "Quitar la contraseña" }).click();
    await expect(d.getByRole("alert")).toHaveCount(0);
    const { name } = await app.download(() => d.getByRole("button", { name: "Descargar como PDF/A" }).click());
    expect(name).toBe("carta (PDF-A).pdf");
  });
});

test.describe("Imprimir", () => {
  test("elige páginas y anotaciones, muestra la vista previa e imprime cada hoja con su orientación", async ({ app, page }) => {
    await app.open("comentado.pdf");
    await app.add("apaisado.pdf");
    await catchPrint(app);
    await page.keyboard.press("Control+p");
    const d = dialog(app, "Imprimir");
    await expect(d).toBeVisible();
    const preview = d.getByRole("region", { name: "Vista previa" });
    await expect(preview.getByRole("img")).toHaveCount(2);
    await expect(d.getByText("2 hojas")).toBeVisible();
    expect(await axe(page)).toEqual([]);

    // Only the second page, typed: one sheet, landscape.
    await d.getByRole("radio", { name: "Estas…" }).click();
    await d.getByLabel("Páginas que se imprimen").fill("5");
    await expect(d.getByText("«5»: el documento tiene 2 páginas.")).toBeVisible();
    await expect(d.getByRole("button", { name: "Imprimir", exact: true })).toBeDisabled();
    await d.getByLabel("Páginas que se imprimen").fill("2");
    await expect(preview.getByRole("img")).toHaveCount(1);
    await d.getByRole("radio", { name: "A4" }).click();
    await d.getByRole("button", { name: "Imprimir", exact: true }).click();
    await expect(d).toBeHidden();
    await expect(app.toast().filter({ hasText: "Se envió 1 hoja a imprimir." })).toBeVisible();
    let [job] = await printed(app);
    expect(job).toMatchObject({ sheets: 1, wide: 1, scale: "fit" });
    expect(job.style).toContain("@page wide { size: 297mm 210mm");
    // The pictures are cleared once printed.
    await expect(page.locator("#print-root")).toHaveCount(0);

    // Both, without the annotations, at their real size.
    await page.keyboard.press("Control+p");
    await d.getByRole("radio", { name: /Todas/ }).click();
    await d.getByRole("checkbox", { name: /Anotaciones y notas/ }).uncheck();
    await d.getByRole("radio", { name: "Tamaño real" }).click();
    await expect(preview.getByRole("img")).toHaveCount(2);
    await d.getByRole("button", { name: "Imprimir", exact: true }).click();
    await expect(d).toBeHidden();
    [, job] = await printed(app);
    expect(job).toMatchObject({ sheets: 2, wide: 1, scale: "actual" });
    // A4 was remembered.
    expect(job.sizes[0]).toBe("209.5mm × 296.5mm");
  });
});

test.describe("Comparar", () => {
  test("marca lo cambiado, lo quitado y lo agregado, y salta de un cambio a otro", async ({ app, page }) => {
    await app.open("contrato-v1.pdf");
    await page.getByLabel("PDF para comparar").setInputFiles(fixturePath("contrato-v2.pdf"));
    const d = page.getByRole("dialog", { name: "Comparar" });
    await expect(d).toBeVisible();
    await expect(d.getByText("3 cambios")).toBeVisible();
    await expect(d.getByText("1 cambiado, 1 agregado, 1 quitado")).toBeVisible();
    const items = d.locator(".cmp-item");
    await expect(items).toHaveCount(3);
    await expect(items.nth(0)).toContainText("doce");
    await expect(items.nth(0)).toContainText("seis");
    await expect(items.nth(1)).toContainText("Quitado");
    await expect(items.nth(2)).toContainText("Sexta. Se permiten mascotas");
    // Each side marks its own words: red on the first, green on the second.
    await expect(d.locator('.cmp-mark[data-tone="a"][data-change="0"]')).toHaveCount(1);
    await expect(d.locator('.cmp-mark[data-tone="b"][data-change="0"]')).toHaveCount(1);
    await expect(d.locator('.cmp-mark[data-tone="a"][data-change="2"]')).toHaveCount(0);
    await expect(d.locator('.cmp-mark[data-tone="b"][data-change="2"]')).toHaveCount(1);
    await expect(d.locator(".cmp-mark[data-current]")).toHaveCount(2);
    await expect(d.locator("canvas[data-ready=true]").first()).toBeVisible();
    expect(await axe(page)).toEqual([]);

    await d.getByRole("button", { name: "Cambio siguiente" }).click();
    await expect(items.nth(1)).toHaveAttribute("aria-current", "true");
    await expect(d.getByText("2 de 3")).toBeVisible();
    await expect(d.locator('.cmp-mark[data-current][data-change="1"]')).toHaveCount(1);
    await items.nth(2).click();
    await expect(d.getByText("3 de 3")).toBeVisible();
    await page.keyboard.press("ArrowDown");
    await expect(d.getByText("1 de 3")).toBeVisible();

    // Overlaid: the text page and the plan, whose door moved, both differ.
    await d.getByRole("radio", { name: "Superponer" }).click();
    await expect(d.getByText("2 páginas distintas")).toBeVisible({ timeout: 20_000 });
    await expect(d.locator("canvas[data-ready=true]").first()).toBeVisible();
    expect(await axe(page)).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(d).toHaveCount(0);
    await expect(docMenu(app)).toBeVisible();
  });

  test("un documento comparado consigo mismo no tiene cambios, y lo que no es PDF se explica", async ({ app, page }) => {
    await app.open("contrato-v1.pdf");
    await page.getByLabel("PDF para comparar").setInputFiles(fixturePath("contrato-v1.pdf"));
    const d = page.getByRole("dialog", { name: "Comparar" });
    await expect(d.getByText("Sin cambios en el texto")).toBeVisible();
    await expect(d.getByText("Los dos documentos dicen lo mismo, palabra por palabra.")).toBeVisible();
    await d.getByRole("button", { name: "Superponer las páginas" }).click();
    await expect(d.getByText("Las páginas se ven iguales")).toBeVisible({ timeout: 20_000 });
    await d.getByRole("button", { name: "Cerrar" }).click();
    await expect(d).toHaveCount(0);

    await page.getByLabel("PDF para comparar").setInputFiles(fixturePath("falso.pdf"));
    await expect(app.toast().filter({ hasText: "«falso.pdf» no es un PDF que se pueda leer." })).toBeVisible();
  });
});

test.describe("Entregar desde el móvil @mobile", () => {
  test("comparar, Bates e imprimir caben y se usan", async ({ app, page }) => {
    await app.open("contrato-v1.pdf");
    await page.getByLabel("PDF para comparar").setInputFiles(fixturePath("contrato-v2.pdf"));
    const d = page.getByRole("dialog", { name: "Comparar" });
    await expect(d.getByText("3 cambios")).toBeVisible();
    // On a phone the list gives way to the pages; the change being shown is written at the top.
    await expect(d.locator(".cmp-list")).toBeHidden();
    await expect(d.locator(".cmp-now")).toContainText("doce");
    await d.getByRole("button", { name: "Cambio siguiente" }).tap();
    await expect(d.locator(".cmp-now")).toContainText("Cuarta");
    await noHorizontalOverflow(page);
    await d.getByRole("button", { name: "Cerrar" }).tap();
    await expect(d).toHaveCount(0);

    await fromMenu(app, "Numeración Bates…");
    const b = dialog(app, "Numeración Bates");
    await b.getByLabel("Prefijo").fill("EXP-");
    await noHorizontalOverflow(page);
    await b.getByRole("button", { name: "Numerar todas las páginas" }).click();
    await expect(app.sheet(0).locator("text.decor-bates")).toHaveText("EXP-000001");

    await catchPrint(app);
    await fromMenu(app, "Imprimir…");
    const p = dialog(app, "Imprimir");
    await expect(p.getByRole("region", { name: "Vista previa" }).getByRole("img")).toHaveCount(2);
    await noHorizontalOverflow(page);
    await p.getByRole("button", { name: "Imprimir", exact: true }).tap();
    await expect(p).toBeHidden();
    expect((await printed(app))[0].sheets).toBe(2);
  });
});

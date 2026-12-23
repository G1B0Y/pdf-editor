import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRef, PDFString } from "pdf-lib";
import { axe, expect, noHorizontalOverflow, test, type App } from "./app";

const docMenu = (app: App) => app.page.getByRole("button", { name: "Documento", exact: true });

async function openCheck(app: App) {
  await docMenu(app).click();
  await app.page.getByRole("menuitem", { name: "Accesibilidad…" }).click();
  const d = app.page.getByRole("dialog", { name: "Accesibilidad" });
  await expect(d.getByRole("listitem").first()).toBeVisible();
  return d;
}

/** Tags of the downloaded structure, with the figures' descriptions. */
function structure(doc: PDFDocument) {
  const root = doc.catalog.lookup(PDFName.of("StructTreeRoot"), PDFDict);
  const kids = root.lookup(PDFName.of("K"), PDFDict).lookup(PDFName.of("K"), PDFArray);
  return kids.asArray().map((r) => {
    const e = doc.context.lookup(r as PDFRef) as PDFDict;
    const alt = e.lookup(PDFName.of("Alt"));
    const tag = (e.lookup(PDFName.of("S")) as PDFName).decodeText();
    return alt instanceof PDFHexString || alt instanceof PDFString ? `${tag}:${alt.decodeText()}` : tag;
  });
}

test.describe("Accesibilidad", () => {
  test("revisa, describe las imágenes y descarga el PDF etiquetado", async ({ app, page }) => {
    await app.open("fotos.pdf");
    const d = await openCheck(app);
    const checks = d.getByRole("list").first();
    await expect(checks).toContainText("Orden de lectura");
    await expect(checks).toContainText("1 imagen sin describir");
    await expect(d.getByLabel("Título")).toHaveValue("Informe con fotos");
    // The picture is shown next to its description (decorative there: the label says which it is).
    await expect(d.locator(".access-thumb img")).toHaveCount(1);
    expect(await axe(page)).toEqual([]);
    await d.getByLabel(/Imagen 1, página 1/).fill("Círculos de colores sobre fondo oscuro");
    await expect(checks).toContainText("La imagen tiene descripción o es decoración.");
    await expect(d.getByRole("status").first()).toHaveText("Al descargar, el PDF se podrá leer con un lector de pantalla.");
    await d.getByLabel("Idioma del texto").selectOption("es");
    await d.getByRole("button", { name: "Aplicar al descargar" }).click();
    await expect(d).toBeHidden();
    await expect(app.toast()).toContainText("preparado para lectores de pantalla");

    const { bytes } = await app.downloadAll();
    const doc = await PDFDocument.load(bytes);
    expect(structure(doc)).toEqual(["H1", "P", "Figure:Círculos de colores sobre fondo oscuro", "H1", "P", "Figure:Círculos de colores sobre fondo oscuro"]);
    expect(doc.getTitle()).toBe("Informe con fotos");

    // Undo takes it back; the check remembers what was written.
    await page.keyboard.press("Control+z");
    const again = await openCheck(app);
    await expect(again.getByRole("button", { name: "Descargar sin etiquetas" })).toHaveCount(0);
    await again.getByRole("button", { name: "Cancelar" }).click();
    await expect(again).toBeHidden();
    await page.keyboard.press("Control+y");
    const third = await openCheck(app);
    await expect(third.getByLabel(/Imagen 1, página 1/)).toHaveValue("Círculos de colores sobre fondo oscuro");
    await third.getByRole("button", { name: "Descargar sin etiquetas" }).click();
    const { bytes: plain } = await app.downloadAll();
    expect((await PDFDocument.load(plain)).catalog.has(PDFName.of("StructTreeRoot"))).toBe(false);
  });

  test("lo que falta se dice: título vacío, imágenes de texto, decoración", async ({ app, page }) => {
    await app.open("escaneado.pdf");
    const d = await openCheck(app);
    const checks = d.getByRole("list").first();
    await expect(checks).toContainText("Las páginas son imágenes de texto");
    await expect(d.getByRole("button", { name: "Reconocer el texto" })).toBeVisible();
    await d.getByLabel("Título").fill("");
    await expect(checks).toContainText("Escribe un título");
    await expect(d.getByRole("button", { name: "Aplicar al descargar" })).toBeDisabled();
    await d.getByLabel("Título").fill("Recibo escaneado");
    await d.getByLabel("Es decoración").check();
    await expect(d.getByLabel(/Imagen 1, página 1/)).toBeDisabled();
    await expect(checks).toContainText("La imagen tiene descripción o es decoración.");
    expect(await axe(page)).toEqual([]);
    await d.getByRole("button", { name: "Cancelar" }).click();
    await expect(page.locator(".docstate")).toContainText("sin cambios");
  });

  test("en el móvil la revisión cabe y se puede usar @mobile", async ({ app, page }) => {
    await app.open("fotos.pdf");
    const d = await openCheck(app);
    await noHorizontalOverflow(page);
    await d.getByLabel(/Imagen 1, página 1/).fill("Círculos de colores");
    await d.getByRole("button", { name: "Aplicar al descargar" }).click();
    await expect(d).toBeHidden();
    const { bytes } = await app.downloadAll();
    expect(structure(await PDFDocument.load(bytes))).toContain("Figure:Círculos de colores");
  });
});

import { unzipSync } from "fflate";
import { writeFileSync } from "node:fs";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { PDFName } from "pdf-lib";
import { axe, expect, fixturePath, noHorizontalOverflow, pdfLib, pdfTexts, test, type App } from "./app";

// anexo.pdf: three pages, each titled "Anexo de inventario" with "Pagina N de 3" under it.

const docMenu = (app: App) => app.page.getByRole("button", { name: "Documento", exact: true });

async function fromMenu(app: App, item: string) {
  await docMenu(app).click();
  await app.page.getByRole("menuitem", { name: item }).click();
}

const dialog = (app: App, name: string) => app.page.getByRole("dialog", { name });

/** The outline of a PDF as titles with their depth, and the page each points at (from 1). */
async function outline(bytes: Uint8Array) {
  const doc = await pdfjs.getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
  const out: string[] = [];
  type Node = { title: string; dest: unknown; items: Node[] };
  const walk = async (items: Node[], depth: number) => {
    for (const it of items) {
      const dest = Array.isArray(it.dest) ? it.dest : await doc.getDestination(String(it.dest));
      const page = (await doc.getPageIndex(dest![0] as never)) + 1;
      out.push(`${"  ".repeat(depth)}${it.title} → ${page}`);
      await walk(it.items, depth + 1);
    }
  };
  await walk(((await doc.getOutline()) ?? []) as Node[], 0);
  await doc.loadingTask.destroy();
  return out;
}

test.describe("Menú Documento", () => {
  test("se maneja con el teclado y no tiene errores de accesibilidad", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await docMenu(app).focus();
    await page.keyboard.press("Enter");
    const menu = page.getByRole("menu", { name: "Documento" });
    await expect(menu).toBeVisible();
    await expect(page.getByRole("menuitem").first()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("menuitem", { name: "Insertar otro PDF aquí" })).toBeFocused();
    await page.keyboard.press("End");
    await expect(page.getByRole("menuitem", { name: "Propiedades del documento…" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("menuitem").first()).toBeFocused();
    expect(await axe(page)).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(docMenu(app)).toBeFocused();
    await expect(docMenu(app)).toHaveAttribute("aria-expanded", "false");
    // A click outside closes it too.
    await docMenu(app).click();
    await expect(menu).toBeVisible();
    await page.locator(".desk").click({ position: { x: 5, y: 5 } });
    await expect(menu).toBeHidden();
  });

  test("dividir no se ofrece con una sola página", async ({ app, page }) => {
    await app.open("carta.pdf");
    await docMenu(app).click();
    await expect(page.getByRole("menuitem", { name: "Dividir en varios PDF…" })).toBeDisabled();
  });
});

test.describe("Insertar y duplicar páginas", () => {
  test("una página en blanco va después de la que se lee, del mismo tamaño, y se deshace", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await fromMenu(app, "Insertar página en blanco");
    await expect(page.locator(".docstate")).toHaveText("4 páginas, con cambios sin descargar");
    await expect(app.toast().filter({ hasText: "después de la página 1" })).toBeVisible();
    // A blank page is not a scan, and keeps the file's name.
    await expect(app.toast().filter({ hasText: "escaneado" })).toHaveCount(0);
    await expect(page.locator(".docname")).toHaveText("anexo.pdf");
    const { name, bytes } = await app.downloadAll();
    expect(name).toBe("anexo (editado).pdf");
    const texts = await pdfTexts(bytes);
    expect(texts[1]).toBe("");
    expect(texts[2]).toContain("Pagina 2 de 3");
    const out = await pdfLib(bytes);
    const [a, b] = out.getPages().map((p) => p.getSize());
    expect(b.width).toBeCloseTo(a.width, 1);
    expect(b.height).toBeCloseTo(a.height, 1);

    await fromMenu(app, "Insertar página en blanco");
    await expect(page.locator(".docstate")).toHaveText("5 páginas, con cambios sin descargar");
    await app.toast().getByRole("button", { name: "Deshacer" }).click();
    await expect(page.locator(".docstate")).toHaveText("4 páginas, sin cambios");
  });

  test("otro PDF se inserta en el punto elegido, no al final", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await page.locator(".thumb").nth(1).click();
    const chooser = page.waitForEvent("filechooser");
    await fromMenu(app, "Insertar otro PDF aquí");
    await (await chooser).setFiles(fixturePath("carta.pdf"));
    await expect(page.locator(".docstate")).toHaveText("4 páginas, con cambios sin descargar");
    await expect(app.toast().filter({ hasText: "después de la página 2" })).toBeVisible();
    const texts = await pdfTexts((await app.downloadAll()).bytes);
    expect(texts[0]).toContain("Pagina 1 de 3");
    expect(texts[1]).toContain("Pagina 2 de 3");
    expect(texts[2]).toContain("Estudio Contable Andino");
    expect(texts[3]).toContain("Pagina 3 de 3");
  });

  test("duplicar copia la página con sus anotaciones justo después", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await app.tool("Rectángulo").click();
    await app.drag([0.2, 0.3], [0.5, 0.4]);
    await page.keyboard.press("Escape");
    await page.locator(".thumb").first().click();
    await fromMenu(app, "Duplicar página");
    await expect(page.locator(".docstate")).toHaveText("4 páginas, con cambios sin descargar");
    await expect(page.locator(".desk .sheet-page").nth(1).locator(".ann-shape, .ann-hit").first()).toBeAttached();
    const texts = await pdfTexts((await app.downloadAll()).bytes);
    expect(texts.map((t) => t.match(/Pagina \d/)?.[0])).toEqual(["Pagina 1", "Pagina 1", "Pagina 2", "Pagina 3"]);

    // Several chosen pages are duplicated at once from the selection bar.
    await page.locator(".thumb").nth(2).click();
    await page.locator(".thumb").nth(3).click({ modifiers: ["Shift"] });
    await page.getByRole("toolbar", { name: /seleccionad/ }).getByRole("button", { name: "Duplicar" }).click();
    await expect(page.locator(".docstate")).toHaveText("6 páginas, con cambios sin descargar");
  });
});

test.describe("Recortar", () => {
  test("con márgenes recorta lo que se ve, en pantalla y en el PDF, y se quita", async ({ app, page }) => {
    await app.open("anexo.pdf");
    const before = (await app.sheet().locator(".paper-page").boundingBox())!;
    await fromMenu(app, "Recortar páginas…");
    const dlg = dialog(app, "Recortar páginas");
    await dlg.getByLabel("Arriba").fill("20");
    await dlg.getByLabel("Izquierda").fill("15");
    await dlg.getByLabel("Derecha").fill("15");
    await expect(dlg.locator(".crop-frame")).toBeVisible();
    expect(await axe(page)).toEqual([]);
    await dlg.getByLabel("Arriba").fill("200");
    await dlg.getByLabel("Abajo").fill("200");
    await expect(dlg.getByRole("alert")).toContainText("no queda nada");
    await expect(dlg.getByRole("button", { name: "Recortar", exact: true })).toBeDisabled();
    await dlg.getByLabel("Arriba").fill("20");
    await dlg.getByLabel("Abajo").fill("0");
    await dlg.getByRole("button", { name: "Recortar", exact: true }).click();
    await expect(dlg).toBeHidden();
    await expect(app.sheet().locator('.paper-page[data-cropped="true"]')).toBeVisible();
    await expect.poll(async () => (await app.sheet().locator(".paper-page").boundingBox())!.height).toBeLessThan(before.height);
    // Only the page being read.
    await expect(page.locator('.paper-page[data-cropped="true"]')).toHaveCount(1);

    const out = await pdfLib((await app.downloadAll()).bytes);
    const [p1, p2] = out.getPages();
    const media = p1.getMediaBox();
    const crop = p1.getCropBox();
    const mm = 72 / 25.4;
    expect(crop.x).toBeCloseTo(15 * mm, 0);
    expect(crop.width).toBeCloseTo(media.width - 30 * mm, 0);
    expect(crop.y).toBeCloseTo(0, 0);
    expect(crop.y + crop.height).toBeCloseTo(media.height - 20 * mm, 0);
    expect(p2.getCropBox()).toEqual(p2.getMediaBox());

    await fromMenu(app, "Recortar páginas…");
    await dlg.getByRole("button", { name: "Quitar recorte" }).click();
    await expect(page.locator('.paper-page[data-cropped="true"]')).toHaveCount(0);
  });

  test("ajustar al contenido recorta cada página a lo que tiene escrito", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await fromMenu(app, "Recortar páginas…");
    const dlg = dialog(app, "Recortar páginas");
    await dlg.getByRole("radio", { name: /Todas/ }).check();
    await dlg.getByRole("button", { name: "Ajustar al contenido" }).click();
    await expect(dlg.getByRole("button", { name: "Ajustar al contenido" })).toHaveAttribute("aria-pressed", "true");
    await expect.poll(async () => Number(await dlg.getByLabel("Arriba").inputValue())).toBeGreaterThan(5);
    await dlg.getByRole("button", { name: "Recortar", exact: true }).click();
    await expect(page.locator('.paper-page[data-cropped="true"]')).toHaveCount(3);
    const { bytes } = await app.downloadAll();
    const out = await pdfLib(bytes);
    for (const p of out.getPages()) {
      expect(p.getCropBox().width).toBeLessThan(p.getMediaBox().width - 20);
      expect(p.getCropBox().height).toBeLessThan(p.getMediaBox().height - 20);
    }
    // Nothing written is cut away.
    const texts = await pdfTexts(bytes);
    expect(texts[2]).toContain("Anexo de inventario");
    expect(texts[2]).toContain("Pagina 3 de 3");
  });
});

test.describe("Encabezado, pie y marca de agua", () => {
  test("numera las páginas al pie, en pantalla y en el PDF, con portada", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await fromMenu(app, "Encabezado, pie y números…");
    const dlg = dialog(app, "Encabezado, pie y números de página");
    await dlg.getByRole("button", { name: "Página 1 de 9" }).click();
    await expect(dlg.getByLabel("Pie al centro")).toHaveValue("Página {n} de {total}");
    await dlg.getByLabel("Encabezado a la derecha").fill("Confidencial ");
    await dlg.getByRole("button", { name: "Nombre del archivo" }).click();
    await expect(dlg.getByLabel("Encabezado a la derecha")).toHaveValue("Confidencial {archivo}");
    await expect(dlg.locator(".dlg-preview .decor-line")).toHaveCount(2);
    expect(await axe(page)).toEqual([]);
    await dlg.getByRole("button", { name: "Aplicar a todas las páginas" }).click();
    await expect(dlg).toBeHidden();
    await expect(app.sheet(0).locator('.decor-line[data-slot="bc"]')).toHaveText("Página 1 de 3");
    await expect(app.sheet(0).locator('.decor-line[data-slot="tr"]')).toHaveText("Confidencial anexo");

    let texts = await pdfTexts((await app.downloadAll()).bytes);
    expect(texts[0]).toContain("Página 1 de 3");
    expect(texts[2]).toContain("Página 3 de 3");
    expect(texts[1]).toContain("Confidencial anexo");

    await fromMenu(app, "Encabezado, pie y números…");
    await dlg.getByRole("checkbox", { name: /portada/ }).check();
    await dlg.getByRole("button", { name: "Aplicar a todas las páginas" }).click();
    await expect(app.sheet(0).locator(".decor-line")).toHaveCount(0);
    await expect(app.sheet(1).locator('.decor-line[data-slot="bc"]')).toHaveText("Página 1 de 2");
    texts = await pdfTexts((await app.downloadAll()).bytes);
    expect(texts[0]).not.toContain("Página");
    expect(texts[2]).toContain("Página 2 de 2");

    await fromMenu(app, "Encabezado, pie y números…");
    await dlg.getByRole("button", { name: "Quitar de todas las páginas" }).click();
    await expect(page.locator(".desk .decor-line")).toHaveCount(0);
  });

  test("la marca de agua sale en cada página, transparente, y se quita", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await fromMenu(app, "Marca de agua…");
    const dlg = dialog(app, "Marca de agua");
    await dlg.getByRole("button", { name: "CONFIDENCIAL" }).click();
    await expect(dlg.getByRole("textbox", { name: "Texto" })).toHaveValue("CONFIDENCIAL");
    await dlg.getByRole("radio", { name: "Horizontal" }).check();
    expect(await axe(page)).toEqual([]);
    await dlg.getByRole("button", { name: "Aplicar a todas las páginas" }).click();
    await expect(page.locator('.desk .decor-layer[data-decor="watermark"]')).toHaveCount(3);
    const texts = await pdfTexts((await app.downloadAll()).bytes);
    for (const t of texts) expect(t).toContain("CONFIDENCIAL");

    await fromMenu(app, "Marca de agua…");
    await dlg.getByRole("button", { name: "Quitar de todas las páginas" }).click();
    await expect(page.locator('.desk .decor-layer[data-decor="watermark"]')).toHaveCount(0);
  });
});

test.describe("Marcadores y propiedades", () => {
  test("los marcadores se crean, se ordenan y salen como índice del PDF, que se vuelve a leer", async ({ app, page }, info) => {
    await app.open("anexo.pdf");
    await fromMenu(app, "Marcadores");
    const panel = page.getByRole("complementary", { name: "Marcadores" });
    await expect(panel).toBeVisible();
    await panel.getByRole("button", { name: "Añadir marcador en la página 1" }).click();
    // Named after the page's title, and ready to rename.
    const first = panel.getByLabel("Nombre del marcador de la página 1");
    await expect(first).toBeFocused();
    await expect(first).toHaveValue("Anexo de inventario");
    await first.fill("Portada");
    await page.keyboard.press("Enter");

    await page.locator(".thumb").nth(2).click();
    await panel.getByRole("button", { name: "Añadir marcador en la página 3" }).click();
    await panel.getByLabel("Nombre del marcador de la página 3").fill("Detalle");
    await page.keyboard.press("Enter");
    await page.locator(".thumb").nth(1).click();
    await panel.getByRole("button", { name: "Añadir marcador en la página 2" }).click();
    await panel.getByLabel("Nombre del marcador de la página 2").fill("Resumen");
    await page.keyboard.press("Enter");
    await expect(panel.locator(".bm")).toHaveCount(3);
    await expect(panel.getByLabel(/Nombre del marcador/).nth(1)).toHaveValue("Resumen");
    await panel.getByRole("button", { name: "Meter «Detalle» dentro del anterior" }).click();
    await expect(panel.locator('.bm[data-level="1"]')).toHaveCount(1);
    expect(await axe(page)).toEqual([]);

    // Going to a bookmark's page.
    await panel.getByRole("button", { name: "Ir a la página 1 (Portada)" }).click();
    await expect(page.locator(".thumb").first()).toHaveAttribute("aria-current", /page|true/);

    const { bytes } = await app.downloadAll();
    expect(await outline(bytes)).toEqual(["Portada → 1", "Resumen → 2", "  Detalle → 3"]);
    const out = await pdfLib(bytes);
    expect(out.catalog.get(PDFName.of("PageMode"))).toEqual(PDFName.of("UseOutlines"));

    // Opening the file again brings its bookmarks back.
    const file = info.outputPath("con-marcadores.pdf");
    writeFileSync(file, bytes);
    await page.getByRole("button", { name: "Cerrar documento" }).click();
    await app.fileInput.setInputFiles(file);
    await app.waitForPages();
    await fromMenu(app, "Marcadores");
    await expect(panel.getByLabel(/Nombre del marcador/)).toHaveCount(3);
    await expect(panel.locator('.bm[data-level="1"]')).toHaveCount(1);
    await expect(page.locator(".docstate")).toHaveText("3 páginas, sin cambios");
  });

  test("borrar una página quita su marcador; borrar un marcador se deshace", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await fromMenu(app, "Marcadores");
    const panel = page.getByRole("complementary", { name: "Marcadores" });
    await panel.getByRole("button", { name: "Añadir marcador en la página 1" }).click();
    await page.keyboard.press("Enter");
    await page.locator(".thumb").nth(1).click();
    await panel.getByRole("button", { name: "Añadir marcador en la página 2" }).click();
    await page.keyboard.press("Enter");
    await expect(panel.locator(".bm")).toHaveCount(2);
    await panel.getByRole("button", { name: /Borrar el marcador/ }).first().click();
    await expect(panel.locator(".bm")).toHaveCount(1);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(panel.locator(".bm")).toHaveCount(2);
    await page.locator(".thumb").nth(1).click();
    await page.getByRole("toolbar", { name: /seleccionad/ }).getByRole("button", { name: "Eliminar" }).click();
    await expect(panel.locator(".bm")).toHaveCount(1);
    expect(await outline((await app.downloadAll()).bytes)).toEqual(["Anexo de inventario → 1"]);
  });

  test("las propiedades se guardan en el PDF y se leen al abrirlo", async ({ app, page }, info) => {
    await app.open("anexo.pdf");
    await fromMenu(app, "Propiedades del documento…");
    const dlg = dialog(app, "Propiedades del documento");
    await dlg.getByLabel("Título").fill("Anexo firmado");
    await dlg.getByLabel("Autor").fill("Ana Pérez");
    await dlg.getByLabel("Asunto").fill("Inventario");
    await dlg.getByLabel("Palabras clave").fill("anexo, inventario");
    expect(await axe(page)).toEqual([]);
    await dlg.getByRole("button", { name: "Guardar propiedades" }).click();
    await expect(page.locator(".docstate")).toContainText("con cambios");
    const { bytes } = await app.downloadAll();
    const out = await pdfLib(bytes);
    expect(out.getTitle()).toBe("Anexo firmado");
    expect(out.getAuthor()).toBe("Ana Pérez");
    expect(out.getSubject()).toBe("Inventario");
    expect(out.getKeywords()).toContain("inventario");

    const file = info.outputPath("con-propiedades.pdf");
    writeFileSync(file, bytes);
    await page.getByRole("button", { name: "Cerrar documento" }).click();
    await app.fileInput.setInputFiles(file);
    await app.waitForPages();
    await fromMenu(app, "Propiedades del documento…");
    await expect(dlg.getByLabel("Título")).toHaveValue("Anexo firmado");
    await expect(dlg.getByLabel("Autor")).toHaveValue("Ana Pérez");
  });
});

test.describe("Dividir", () => {
  test("cada N páginas, por rangos o una por archivo, en un ZIP", async ({ app, page }) => {
    await app.open("anexo.pdf", "carta.pdf");
    await fromMenu(app, "Dividir en varios PDF…");
    const dlg = dialog(app, "Dividir en varios PDF");
    await dlg.getByLabel("Páginas de cada parte").fill("3");
    await expect(dlg.getByRole("button", { name: "Descargar 2 PDF en un ZIP" })).toBeEnabled();
    expect(await axe(page)).toEqual([]);
    const zip = await app.download(() => dlg.getByRole("button", { name: "Descargar 2 PDF en un ZIP" }).click());
    expect(zip.name).toBe("anexo (dividido).zip");
    const files = unzipSync(zip.bytes);
    expect(Object.keys(files)).toEqual(["anexo (parte 1).pdf", "anexo (parte 2).pdf"]);
    expect(await pdfTexts(files["anexo (parte 1).pdf"])).toHaveLength(3);
    expect((await pdfTexts(files["anexo (parte 2).pdf"]))[0]).toContain("Estudio Contable Andino");
    // The open document is left as it was.
    await expect(page.locator(".docstate")).toHaveText("4 páginas, sin cambios");

    await fromMenu(app, "Dividir en varios PDF…");
    await dlg.getByLabel("Rangos de páginas").fill("1-2, 9");
    await expect(dlg.getByText("«9»: el documento tiene 4 páginas.")).toBeVisible();
    await expect(dlg.getByLabel("Rangos de páginas")).toHaveAttribute("aria-invalid", "true");
    await dlg.getByLabel("Rangos de páginas").fill("4, 1-2");
    const ranged = unzipSync((await app.download(() => dlg.getByRole("button", { name: "Descargar 2 PDF en un ZIP" }).click())).bytes);
    const [a, b] = Object.values(ranged);
    expect((await pdfTexts(a))[0]).toContain("Estudio Contable Andino");
    expect(await pdfTexts(b)).toHaveLength(2);

    await fromMenu(app, "Dividir en varios PDF…");
    await dlg.getByRole("radio", { name: "Una página por archivo" }).check();
    const single = unzipSync((await app.download(() => dlg.getByRole("button", { name: "Descargar 4 PDF en un ZIP" }).click())).bytes);
    expect(Object.keys(single)).toHaveLength(4);
  });

  test("por marcadores, cada parte con el nombre de su marcador y su encabezado", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await fromMenu(app, "Marcadores");
    const panel = page.getByRole("complementary", { name: "Marcadores" });
    await page.locator(".thumb").nth(1).click();
    await panel.getByRole("button", { name: "Añadir marcador en la página 2" }).click();
    await panel.getByLabel("Nombre del marcador de la página 2").fill("Segunda parte");
    await page.keyboard.press("Enter");
    await fromMenu(app, "Encabezado, pie y números…");
    await dialog(app, "Encabezado, pie y números de página").getByRole("button", { name: "Página 1 de 9" }).click();
    await page.getByRole("button", { name: "Aplicar a todas las páginas" }).click();

    await fromMenu(app, "Dividir en varios PDF…");
    const dlg = dialog(app, "Dividir en varios PDF");
    await expect(dlg.getByRole("radio", { name: "En cada marcador de primer nivel" })).toBeChecked();
    const files = unzipSync((await app.download(() => dlg.getByRole("button", { name: "Descargar 2 PDF en un ZIP" }).click())).bytes);
    expect(Object.keys(files)).toEqual(["anexo (parte 1).pdf", "2 Segunda parte.pdf"]);
    const second = await pdfTexts(files["2 Segunda parte.pdf"]);
    expect(second).toHaveLength(2);
    // Each file is numbered on its own.
    expect(second[0]).toContain("Página 1 de 2");
    expect(second[1]).toContain("Página 2 de 2");
  });
});

test.describe("Fase 7 en el móvil", () => {
  test("el menú y los diálogos caben y se pueden usar @mobile", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await docMenu(app).click();
    const menu = page.getByRole("menu", { name: "Documento" });
    await expect(menu).toBeVisible();
    const box = (await menu.boundingBox())!;
    const vp = page.viewportSize()!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(vp.width + 1);
    await page.getByRole("menuitem", { name: "Encabezado, pie y números…" }).click();
    const dlg = dialog(app, "Encabezado, pie y números de página");
    await expect(dlg).toBeVisible();
    await noHorizontalOverflow(page);
    await dlg.getByRole("button", { name: "Página 1 de 9" }).click();
    await dlg.getByRole("button", { name: "Aplicar a todas las páginas" }).click();
    await expect(app.sheet(0).locator('.decor-line[data-slot="bc"]')).toHaveText("Página 1 de 3");
    await fromMenu(app, "Recortar páginas…");
    await expect(dialog(app, "Recortar páginas")).toBeVisible();
    await noHorizontalOverflow(page);
    expect(await axe(page)).toEqual([]);
  });
});

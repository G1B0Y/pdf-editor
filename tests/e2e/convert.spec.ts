import { strFromU8, unzipSync } from "fflate";
import { axe, expect, fixtureBytes, fixturePath, noHorizontalOverflow, pdfLib, pdfTexts, test, type App } from "./app";

// fotos.pdf: two pages, each with a title, a line of text and a 2000×1400 photo (stored twice).
// factura-chrome.pdf: an invoice printed from Chrome, with coloured text and a two-column table.
// escaneado.pdf: a scanned page, pictures only. girada.jpg: 60×40, left half red, EXIF "turn 90°".

const docMenu = (app: App) => app.page.getByRole("button", { name: "Documento", exact: true });

async function fromMenu(app: App, item: string) {
  await docMenu(app).click();
  await app.page.getByRole("menuitem", { name: item }).click();
}

const dialog = (app: App, name: string) => app.page.getByRole("dialog", { name });

/** Chooses a format in «Exportar como» and downloads what it makes. */
async function exportAs(app: App, format: RegExp, setup?: (d: ReturnType<typeof dialog>) => Promise<void>) {
  await fromMenu(app, "Exportar como Word, Excel, imagen o texto…");
  const d = dialog(app, "Exportar como");
  await d.getByRole("radio", { name: format }).check();
  await setup?.(d);
  // Read while it shows: the notice goes away after a few seconds, and a busy machine can take that long.
  // A notice still showing from an export before is not this one.
  const before = (await app.toast().count()) ? await app.toast().first().textContent() : null;
  const fresh = app.toast().filter({ hasText: "Exportado:" });
  const notice = (before ? fresh.filter({ hasNotText: before }) : fresh).first().textContent({ timeout: 60_000 });
  const file = await app.download(() => d.getByRole("button", { name: "Exportar" }).click());
  await expect(d).toBeHidden();
  expect(await notice).toContain(`Exportado: ${file.name}`);
  return file;
}

const pngSize = (b: Uint8Array) => [(b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19], (b[20] << 24) | (b[21] << 16) | (b[22] << 8) | b[23]];

/** The colour at a point of a picture of the page (fractions of its size). */
async function colourAt(app: App, f: [number, number]) {
  const shot = (await app.sheet(0).locator(".page-canvas").screenshot()).toString("base64");
  return app.page.evaluate(
    async ([b64, fx, fy]) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const ctx = c.getContext("2d")!;
      ctx.drawImage(bmp, 0, 0);
      const [r, g, b] = ctx.getImageData(Math.floor(bmp.width * fx), Math.floor(bmp.height * fy), 1, 1).data;
      return r > 150 && b < 100 ? "red" : b > 150 && r < 100 ? "blue" : `rgb(${r},${g},${b})`;
    },
    [shot, f[0], f[1]] as const,
  );
}

test.describe("Reducir tamaño", () => {
  test("estima cada nivel, reduce al descargar y se puede quitar", async ({ app, page }) => {
    await app.open("fotos.pdf");
    const original = fixtureBytes("fotos.pdf").length;
    await fromMenu(app, "Reducir tamaño…");
    const d = dialog(app, "Reducir el tamaño del PDF");
    await expect(d.locator(".opt-size[data-busy]")).toHaveCount(0, { timeout: 30_000 });
    // Each level shows what the file would weigh, and stronger levels weigh less.
    const sizes = await d.locator(".opt-size").allTextContents();
    expect(sizes).toHaveLength(4);
    expect(sizes.slice(1).every((s) => /KB|MB/.test(s) && /menos/.test(s))).toBe(true);
    const kb = sizes.map((s) => {
      const m = s.match(/([\d,]+) (KB|MB)/)!;
      return parseFloat(m[1].replace(",", ".")) * (m[2] === "MB" ? 1024 : 1);
    });
    expect(kb[1]).toBeGreaterThan(kb[2]);
    expect(kb[2]).toBeGreaterThan(kb[3]);
    expect(await axe(page)).toEqual([]);

    await d.getByRole("radio", { name: /Máxima/ }).check();
    await d.getByRole("button", { name: "Reducir al descargar" }).click();
    await expect(d).toBeHidden();
    await expect(app.toast()).toContainText("reducción máxima");
    await expect(page.getByLabel("Se descarga con el tamaño reducido")).toBeVisible();

    const { bytes } = await app.downloadAll();
    expect(bytes.length).toBeLessThan(original / 5);
    await expect(app.toast()).toContainText("menos.");
    const texts = await pdfTexts(bytes);
    expect(texts[0]).toContain("Informe de obra");
    expect(texts[1]).toContain("Anexo: vista del terreno");
    expect((await pdfLib(bytes)).getPageCount()).toBe(2);

    await fromMenu(app, "Tamaño del PDF…");
    await d.getByRole("radio", { name: /Sin reducir/ }).check();
    await d.getByRole("button", { name: "No reducir" }).click();
    await expect(app.toast()).toContainText("se descarga sin reducir");
    await expect(page.getByLabel("Se descarga con el tamaño reducido")).toHaveCount(0);
    const plain = await app.downloadAll();
    expect(plain.bytes.length).toBeGreaterThan(original / 2);
  });
});

test.describe("Exportar como", () => {
  test("Word: el texto con su letra, color, párrafos, columnas y las fotos", async ({ app, page }) => {
    await app.open("factura-chrome.pdf");
    await app.add("fotos.pdf");
    await fromMenu(app, "Exportar como Word, Excel, imagen o texto…");
    const d = dialog(app, "Exportar como");
    await expect(d.getByRole("radio", { name: /Word/ })).toBeChecked();
    // Pictures only ask for a resolution.
    await expect(d.getByLabel("Resolución")).toHaveCount(0);
    expect(await axe(page)).toEqual([]);
    await d.getByRole("button", { name: "Cancelar" }).click();

    const { name, bytes } = await exportAs(app, /Word/);
    expect(name).toBe("factura-chrome.docx");
    const zip = unzipSync(bytes);
    const xml = strFromU8(zip["word/document.xml"]);
    expect(xml).toContain("Factura N.º 0042");
    expect(xml).toContain("Informe de obra");
    expect(xml).toContain("María José Núñez");
    // The red due date and the blue title keep their colours; the table's columns, a tab stop.
    expect(xml).toMatch(/<w:color w:val="[0-9A-F]{6}"\/>/);
    expect(xml).toContain('<w:tab w:val="left"');
    expect(xml.match(/<w:sectPr>/g)).toHaveLength(3);
    expect(Object.keys(zip).filter((k) => k.startsWith("word/media/"))).toHaveLength(2);
    expect(strFromU8(zip["docProps/core.xml"])).toContain("<dc:title>");
  });

  test("imágenes PNG de todas las páginas en un ZIP, y JPG de una sola", async ({ app }) => {
    await app.open("fotos.pdf");
    const zipped = await exportAs(app, /Imágenes PNG/, async (d) => {
      await d.getByLabel("Resolución").selectOption("72");
    });
    expect(zipped.name).toBe("fotos (imágenes).zip");
    const files = unzipSync(zipped.bytes);
    expect(Object.keys(files)).toEqual(["fotos 1.png", "fotos 2.png"]);
    const [w, h] = pngSize(files["fotos 1.png"]);
    expect(w).toBeGreaterThanOrEqual(595);
    expect(w).toBeLessThanOrEqual(596);
    expect(h).toBeGreaterThanOrEqual(842);
    expect(h).toBeLessThanOrEqual(843);

    const one = await exportAs(app, /Imágenes JPG/, async (d) => {
      await d.getByLabel("Resolución").selectOption("150");
      await d.getByRole("radio", { name: /Esta página/ }).check();
    });
    expect(one.name).toBe("fotos (página 1).jpg");
    expect([one.bytes[0], one.bytes[1]]).toEqual([0xff, 0xd8]);
  });

  test("texto con lo escrito en el formulario", async ({ app, page }) => {
    await app.open("formulario.pdf");
    await page.getByRole("textbox", { name: "nombre" }).fill("María Núñez Tapia");
    await page.getByRole("textbox", { name: "nombre" }).press("Tab");
    const { name, bytes } = await exportAs(app, /^Texto/);
    expect(name).toBe("formulario.txt");
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain("María Núñez Tapia");
    expect(text.endsWith("\n")).toBe(true);
  });

  test("un escaneo sin texto reconocido avisa en vez de dar un archivo vacío", async ({ app, page }) => {
    await app.open("escaneado.pdf");
    await fromMenu(app, "Exportar como Word, Excel, imagen o texto…");
    const d = dialog(app, "Exportar como");
    await d.getByRole("radio", { name: /^Texto/ }).check();
    let downloaded = false;
    page.on("download", () => (downloaded = true));
    await d.getByRole("button", { name: "Exportar" }).click();
    await expect(app.toast()).toContainText("Reconocer texto (OCR)");
    await expect(d).toBeVisible();
    expect(downloaded).toBe(false);
  });
});

test.describe("Fotos como páginas", () => {
  test("una foto girada del móvil se abre derecha, y se pueden añadir más", async ({ app, page }) => {
    await app.fileInput.setInputFiles(fixturePath("girada.jpg"));
    await app.waitForPages();
    await expect(page.locator(".docname")).toHaveText("girada.pdf");
    const box = (await app.sheet(0).boundingBox())!;
    expect(box.height).toBeGreaterThan(box.width);
    // Upright: the left (red) half of the stored picture is now on top.
    expect(await colourAt(app, [0.5, 0.25])).toBe("red");
    expect(await colourAt(app, [0.5, 0.75])).toBe("blue");

    // A picture of a document is offered text recognition, like any scan.
    await expect(app.toast()).toContainText("«girada.pdf» parece escaneado");
    await app.add("logo.png");
    await expect(page.locator(".desk .sheet-page")).toHaveCount(2);
    const { bytes } = await app.downloadAll();
    const doc = await pdfLib(bytes);
    expect(doc.getPageCount()).toBe(2);
    const { width, height } = doc.getPage(0).getSize();
    expect(Math.round(height)).toBe(842);
    expect(Math.round(width)).toBe(561);
  });
});

test.describe("Fase 10 en el móvil", () => {
  test("los diálogos de tamaño y exportar caben y funcionan @mobile", async ({ app, page }) => {
    await app.open("fotos.pdf");
    await fromMenu(app, "Reducir tamaño…");
    const opt = dialog(app, "Reducir el tamaño del PDF");
    await expect(opt.locator(".opt-size[data-busy]")).toHaveCount(0, { timeout: 30_000 });
    await noHorizontalOverflow(page);
    await opt.getByRole("button", { name: "Cancelar" }).click();
    await fromMenu(app, "Exportar como Word, Excel, imagen o texto…");
    const d = dialog(app, "Exportar como");
    await d.getByRole("radio", { name: /Imágenes PNG/ }).check();
    await noHorizontalOverflow(page);
    const box = (await d.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
    const { name } = await app.download(() => d.getByRole("button", { name: "Exportar" }).click());
    expect(name).toBe("fotos (imágenes).zip");
  });
});

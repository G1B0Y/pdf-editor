import { PDFDocument } from "pdf-lib";
import { axe, expect, fixtureBytes, fixturePath, noHorizontalOverflow, pdfTexts, test, type App } from "./app";
import { pageImages } from "../../src/imageedit/content";
import { readLinks } from "../../src/links/links";

// fotos.pdf: two A4 pages, each with a title, a line of text and the same 2000×1400 JPEG photo.
// enlaces.pdf: page 1 links to a web page, to page 3 and (by a name) to page 2, and has an e-mail and a
// "www." address written without links; page 3 links back to page 1. girada.jpg: 60×40, EXIF "turn 90°".

/** The pictures of a page of a PDF, with where they are (points, from the top left). */
async function imagesIn(bytes: Uint8Array, n = 0) {
  const doc = await PDFDocument.load(bytes);
  return pageImages(doc.getPage(n), 0);
}

async function linksIn(bytes: Uint8Array, n = 0) {
  const doc = await PDFDocument.load(bytes);
  return readLinks(doc, n, 0).map((l) => ({ to: l.url ?? `p${(l.page ?? -1) + 1}`, box: l.box }));
}

const imageTarget = (app: App) => app.sheet(0).locator(".ann-image-target");
const pictureOf = (app: App) => app.sheet(0).locator("img.ann-img");

/** Takes up the photo of page 1 with «Editar texto e imágenes». */
async function liftPhoto(app: App) {
  await app.tool("Editar texto e imágenes").click();
  await imageTarget(app).first().click();
  await expect(pictureOf(app)).toBeVisible();
  await expect(app.page.getByRole("button", { name: "Guardar imagen" })).toBeVisible();
}

test.describe("Imágenes del PDF", () => {
  test("se mueven sin perder calidad y el archivo conserva la foto original", async ({ app, page }) => {
    await app.open("fotos.pdf");
    const [before] = await imagesIn(fixtureBytes("fotos.pdf"));
    await liftPhoto(app);
    // Where it was, the paper shows: what is under the picture, drawn without it.
    await expect(app.sheet(0).locator("img.ann-cover")).toBeVisible();
    const s = (await app.sheet(0).boundingBox())!;
    const k = s.width / 595.28;
    const pic = (await pictureOf(app).boundingBox())!;
    await page.mouse.move(pic.x + pic.width / 2, pic.y + pic.height / 2);
    await page.mouse.down();
    await page.mouse.move(pic.x + pic.width / 2 + 40 * k, pic.y + pic.height / 2 + 100 * k, { steps: 8 });
    await page.mouse.up();
    const { bytes } = await app.downloadAll();
    const [after] = await imagesIn(bytes);
    expect(after.box.x - before.box.x).toBeCloseTo(40, -0.5);
    expect(after.box.y - before.box.y).toBeCloseTo(100, -0.5);
    expect(after.box.w).toBeCloseTo(before.box.w, 0);
    // The same photo, not a copy made smaller: 2000×1400, and the second page untouched.
    expect([after.width, after.height]).toEqual([2000, 1400]);
    expect((await imagesIn(bytes, 1))[0].box).toEqual((await imagesIn(fixtureBytes("fotos.pdf"), 1))[0].box);
    await axe(page);
  });

  test("se borra, se deshace y se vuelve a como estaba", async ({ app, page }) => {
    await app.open("fotos.pdf");
    await liftPhoto(app);
    await page.keyboard.press("Delete");
    await expect(pictureOf(app)).toHaveCount(0);
    // The photo is gone from the screen too: the paper under it shows.
    await expect(app.sheet(0).locator("img.ann-cover")).toBeVisible();
    let { bytes } = await app.downloadAll();
    expect(await imagesIn(bytes)).toHaveLength(0);
    expect(await imagesIn(bytes, 1)).toHaveLength(1);

    await page.keyboard.press("Control+z");
    await expect(pictureOf(app)).toHaveCount(1);
    // Moved, then put back as it was: the file keeps the photo where it was.
    await app.sheet(0).locator('.ann-hit[data-kind="image"]').click();
    await page.keyboard.press("ArrowDown");
    await page.getByRole("button", { name: "Volver a como estaba" }).click();
    await expect(pictureOf(app)).toHaveCount(0);
    await expect(imageTarget(app)).toHaveCount(1);
    ({ bytes } = await app.downloadAll());
    expect((await imagesIn(bytes))[0].box).toEqual((await imagesIn(fixtureBytes("fotos.pdf")))[0].box);
  });

  test("se reemplaza por otra, dentro del mismo recuadro", async ({ app, page }) => {
    await app.open("fotos.pdf");
    const [old] = await imagesIn(fixtureBytes("fotos.pdf"));
    await liftPhoto(app);
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Reemplazar…" }).click();
    await (await chooser).setFiles(fixturePath("girada.jpg"));
    await expect(app.toast()).toContainText("Imagen reemplazada.");
    const { bytes } = await app.downloadAll();
    const list = await imagesIn(bytes);
    expect(list).toHaveLength(1);
    const now = list[0];
    // The new picture is not the photo, and fits inside the photo's box, centred.
    expect([now.width, now.height]).not.toEqual([2000, 1400]);
    expect(now.box.x).toBeGreaterThanOrEqual(old.box.x - 0.5);
    expect(now.box.x + now.box.w).toBeLessThanOrEqual(old.box.x + old.box.w + 0.5);
    expect(now.box.y).toBeGreaterThanOrEqual(old.box.y - 0.5);
    expect(now.box.y + now.box.h).toBeLessThanOrEqual(old.box.y + old.box.h + 0.5);
    expect(now.box.h).toBeCloseTo(old.box.h, 0);
  });

  test("se guarda como archivo, tal cual está en el PDF", async ({ app, page }) => {
    await app.open("fotos.pdf");
    await liftPhoto(app);
    const file = await app.download(() => page.getByRole("button", { name: "Guardar imagen" }).click());
    expect(file.name).toBe("fotos (imagen 1).jpg");
    expect([file.bytes[0], file.bytes[1]]).toEqual([0xff, 0xd8]);
    // Its size, read from the JPEG's frame header.
    const sof = file.bytes.findIndex((b, i) => b === 0xff && (file.bytes[i + 1] === 0xc0 || file.bytes[i + 1] === 0xc2));
    const h = (file.bytes[sof + 5] << 8) | file.bytes[sof + 6];
    const w = (file.bytes[sof + 7] << 8) | file.bytes[sof + 8];
    expect([w, h]).toEqual([2000, 1400]);
  });
});

test.describe("Enlaces", () => {
  test("los del archivo se siguen: a una página o a la web", async ({ app, page }) => {
    await app.open("enlaces.pdf");
    const links = app.sheet(0).locator(".ann-link");
    await expect(links).toHaveCount(3);
    const web = app.sheet(0).getByRole("link", { name: "https://pliego.example.org/guia" });
    await expect(web).toHaveAttribute("href", "https://pliego.example.org/guia");
    await expect(web).toHaveAttribute("target", "_blank");
    await expect(web).toHaveAttribute("rel", /noopener/);
    // The named destination leads to page 2, the other one to page 3.
    await expect(app.sheet(0).getByRole("link", { name: "Ir a la página 2" })).toHaveCount(1);
    await app.sheet(0).getByRole("link", { name: "Ir a la página 3" }).click();
    await expect(page.locator(".thumb[aria-current=true], [aria-current=page]").first()).toContainText("3");
    await axe(page);
  });

  test("se crean, se cambian, se borran y se escriben en el archivo", async ({ app, page }) => {
    await app.open("enlaces.pdf");
    await page.keyboard.press("k");
    await expect(app.tool("Enlace")).toHaveAttribute("aria-pressed", "true");
    // The file's links show, to be picked.
    await expect(app.sheet(0).locator(".ann-link-target")).toHaveCount(3);
    const s = (await app.sheet(0).boundingBox())!;
    const k = s.width / 595;

    // A click on a word links it: the title, to page 2.
    await page.mouse.click(s.x + 80 * k, s.y + 66 * k);
    const d = page.getByRole("dialog", { name: "Nuevo enlace" });
    await d.getByRole("radio", { name: "Una página de este documento" }).check();
    await d.getByLabel(/Página/).fill("9");
    await d.getByRole("button", { name: "Guardar enlace" }).click();
    await expect(d.getByRole("alert")).toHaveText("Elige una página del 1 al 3.");
    await d.getByLabel(/Página/).fill("2");
    await d.getByRole("button", { name: "Guardar enlace" }).click();
    await expect(page.locator("dialog")).toHaveCount(0);

    // A box drawn on empty paper, to a web address written the way people write it.
    await app.drag([0.1, 0.5], [0.4, 0.53]);
    const d2 = page.getByRole("dialog", { name: "Nuevo enlace" });
    await d2.getByLabel("Dirección web").fill("javascript:alert(1)");
    await d2.getByRole("button", { name: "Guardar enlace" }).click();
    await expect(d2.getByRole("alert")).toContainText("no es válida");
    await d2.getByLabel("Dirección web").fill("www.ejemplo.pe/ayuda");
    await d2.getByRole("button", { name: "Guardar enlace" }).click();
    await expect(d2).toBeHidden();

    // The file's web link now leads elsewhere; its link to page 3 is taken out.
    await app.sheet(0).locator(".ann-link-target").first().click();
    await expect(page.getByText("Lleva a https://pliego.example.org/guia")).toBeVisible();
    await page.getByRole("button", { name: "Editar enlace…" }).click();
    const d3 = page.getByRole("dialog", { name: "Editar enlace" });
    await expect(d3.getByLabel("Dirección web")).toHaveValue("https://pliego.example.org/guia");
    await d3.getByLabel("Dirección web").fill("https://otro.example.com/");
    await d3.getByRole("button", { name: "Guardar enlace" }).click();
    await app.sheet(0).locator(".ann-link-target").first().click();
    await expect(page.getByText("Lleva a la página 3")).toBeVisible();
    await page.getByRole("button", { name: "Eliminar enlace" }).click();

    const { bytes } = await app.downloadAll();
    const links = await linksIn(bytes);
    expect(links.map((l) => l.to).sort()).toEqual(["https://otro.example.com/", "https://www.ejemplo.pe/ayuda", "p2", "p2"]);
    const title = links.filter((l) => l.to === "p2").find((l) => l.box.y < 100)!;
    // Just the word «Guía»: from the left margin, about as wide as the word.
    expect(title.box.x).toBeCloseTo(60, -1);
    expect(title.box.w).toBeLessThan(80);
    expect((await linksIn(bytes, 2)).map((l) => l.to)).toEqual(["p1"]);
  });

  test("las direcciones escritas se convierten en enlaces de una vez", async ({ app, page }) => {
    await app.open("enlaces.pdf");
    await app.tool("Enlace").click();
    await page.getByRole("button", { name: "Enlazar direcciones escritas" }).click();
    await expect(app.toast()).toContainText("Se enlazaron 2 direcciones.");
    // A second time finds nothing new: the address already linked by the file is not linked twice.
    await page.getByRole("button", { name: "Enlazar direcciones escritas" }).click();
    await expect(app.toast().last()).toContainText("No hay direcciones web ni correos sin enlace");
    const { bytes } = await app.downloadAll();
    const to = (await linksIn(bytes)).map((l) => l.to);
    expect(to).toEqual(expect.arrayContaining(["mailto:contacto@pliego.pe", "https://www.ejemplo.pe"]));
    expect(to).toHaveLength(5);
    // With the selection tool they are followed.
    await page.keyboard.press("v");
    await expect(app.sheet(0).getByRole("link", { name: "contacto@pliego.pe" })).toHaveAttribute("href", "mailto:contacto@pliego.pe");
  });

  test("al cambiar el orden de las páginas, los enlaces siguen llevando a su página", async ({ app, page }) => {
    await app.open("enlaces.pdf");
    // Page 3 moved to the front, with the keyboard in the sorter.
    await page.getByRole("radio", { name: "Ordenar" }).click();
    const thumbs = page.locator(".desk-grid").getByRole("option");
    const third = await thumbs.nth(2).getAttribute("data-id");
    await thumbs.nth(2).click();
    await page.keyboard.press("Alt+ArrowLeft");
    await page.keyboard.press("Alt+ArrowLeft");
    await expect(thumbs.first()).toHaveAttribute("data-id", third!);
    const { bytes } = await app.downloadAll();
    expect((await pdfTexts(bytes))[0]).toContain("Capítulo 2");
    // Page 1 is now the second: its links lead to pages 1 (the old 3) and 3 (the old 2).
    expect((await linksIn(bytes, 1)).map((l) => l.to)).toEqual(["https://pliego.example.org/guia", "p1", "p3"]);
    expect((await linksIn(bytes, 0)).map((l) => l.to)).toEqual(["p2"]);
  });
});

test.describe("Imágenes y enlaces en el móvil @mobile", () => {
  test("la herramienta de enlaces cabe y su diálogo se usa con el dedo", async ({ app, page }) => {
    await app.open("enlaces.pdf");
    await app.tool("Enlace").tap();
    await noHorizontalOverflow(page);
    await app.sheet(0).locator(".ann-link-target").first().tap();
    await page.getByRole("button", { name: "Editar enlace…" }).tap();
    const d = page.getByRole("dialog", { name: "Editar enlace" });
    await expect(d).toBeVisible();
    await noHorizontalOverflow(page);
    await d.getByRole("button", { name: "Cancelar" }).tap();
    await expect(d).toBeHidden();
  });
});

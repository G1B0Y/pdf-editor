import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { axe, expect, noHorizontalOverflow, pdfTexts, test, type App } from "./app";

// carta.pdf: a paragraph of four lines from 10.7 % of the page down ("Por medio de la presente…"),
// then "Segundo párrafo, que ocupa una sola línea." at 18.5 %, "una" at 30 % across.

const hits = (app: App) => app.page.locator(".desk .ann-hit");
const textBar = (app: App) => app.page.getByRole("toolbar", { name: "Texto seleccionado" });
const comments = (app: App) => app.page.getByRole("complementary", { name: "Comentarios" });

/** Drags across the page's text with the selection tool, as a reader would. */
async function chooseText(app: App, from: [number, number], to: [number, number]) {
  const box = (await app.sheet().boundingBox())!;
  const p = (f: [number, number]) => [box.x + box.width * f[0], box.y + box.height * f[1]] as const;
  // The page's text is read once the pointer comes by: wait until a press there will choose it.
  await app.page.mouse.move(...p(from));
  await expect(app.page.locator('.desk .ann-overlay[data-over-text="true"]')).toHaveCount(1);
  await app.page.mouse.down();
  await app.page.mouse.move(...p(to), { steps: 8 });
  await app.page.mouse.up();
}

/** The PDF comments (/Text annotations) on each page of a file. */
async function pdfNotes(bytes: Uint8Array) {
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const out: Array<{ page: number; text: string; author: string; subject: string }> = [];
  for (let i = 1; i <= doc.numPages; i++) {
    for (const a of await (await doc.getPage(i)).getAnnotations()) {
      if (a.subtype === "Text") out.push({ page: i, text: a.contentsObj.str, author: a.titleObj.str, subject: a.subject?.str ?? "" });
    }
  }
  await doc.loadingTask.destroy();
  return out;
}

test.describe("Texto de la página", () => {
  test.use({ permissions: ["clipboard-read", "clipboard-write"] });

  test("con la flecha se elige texto, se copia y se marca de tres maneras", async ({ app, page }) => {
    await app.open("carta.pdf");
    await chooseText(app, [0.125, 0.107], [0.19, 0.1415]);
    await expect(page.locator(".ann-sel-text")).toHaveCount(3);
    await expect(textBar(app)).toBeVisible();

    await page.keyboard.press("ControlOrMeta+c");
    await expect(app.toast()).toContainText("Texto copiado");
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toMatch(/^medio de la presente comunicamos .* Le pedim$/);

    await textBar(app).getByRole("button", { name: "Subrayar" }).click();
    await expect(textBar(app)).toBeHidden();
    await expect(page.locator(".ann-sel-text")).toHaveCount(0);
    await expect(hits(app)).toHaveCount(3); // one per line

    // A double click chooses a word.
    const box = (await app.sheet().boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.185);
    await page.mouse.dblclick(box.x + box.width * 0.3, box.y + box.height * 0.185);
    await expect(page.locator(".ann-sel-text")).toHaveCount(1);
    await textBar(app).getByRole("button", { name: "Tachar" }).click();
    await expect(hits(app)).toHaveCount(4);
    await expect(hits(app).last()).toHaveAttribute("title", "una");

    // Escape lets go of chosen text before anything else.
    await chooseText(app, [0.13, 0.185], [0.2, 0.185]);
    await expect(textBar(app)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(textBar(app)).toBeHidden();

    const { bytes } = await app.downloadAll();
    // Marks go over the text: it is all still there to read.
    expect((await pdfTexts(bytes))[0]).toContain("Segundo párrafo, que ocupa una sola línea.");
  });

  test("un clic en un campo de formulario sigue escribiendo en el campo", async ({ app, page }) => {
    await app.open("formulario.pdf");
    const field = page.locator(".form-layer input[type=text]").first();
    await field.click();
    await page.keyboard.type("Ana");
    await expect(field).toHaveValue("Ana");
    await expect(textBar(app)).toBeHidden();
  });

  test("subrayar y tachar como herramientas, con su color", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.keyboard.press("s");
    await expect(app.tool("Subrayar")).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("radio", { name: "Azul" }).click();
    await app.page.mouse.move(0, 0);
    await app.drag([0.125, 0.107], [0.3, 0.107]);
    await page.keyboard.press("x");
    await expect(app.tool("Tachar")).toHaveAttribute("aria-pressed", "true");
    await app.clickAt([0.3, 0.185]);
    const lines = page.locator(".desk .ann-svg line");
    await expect(lines).toHaveCount(2);
    // The underline runs along the dragged words, the strike-through across one word.
    const [u, st] = await lines.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()));
    expect(u.width).toBeGreaterThan(st.width);
    await expect(page.locator(".desk .ann-svg g[stroke]").first()).toHaveAttribute("stroke", "#1d4ed8");
    // They show in the thumbnail too.
    await expect(page.locator(".rail .ann-svg line")).toHaveCount(2);
    await page.keyboard.press("v");
    await expect(hits(app)).toHaveCount(2);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(hits(app)).toHaveCount(1);
  });
});

test.describe("Buscar", () => {
  const bar = (app: App) => app.page.getByRole("search");
  const status = (app: App) => app.page.locator(".search-status");

  test("Ctrl F busca sin importar tildes, va de un resultado a otro y cierra con Esc", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.keyboard.press("ControlOrMeta+f");
    const field = page.getByRole("searchbox", { name: "Buscar en el documento" });
    await expect(field).toBeFocused();
    await field.fill("PARRAFO");
    await expect(status(app)).toHaveText("1 de 1");
    await expect(page.locator(".search-hit")).toHaveCount(1);
    await expect(page.locator('.search-hit[data-current="true"]')).toHaveCount(1);

    await field.fill("de");
    await expect(status(app)).toHaveText(/^1 de ([2-9]|\d\d+)$/);
    const total = Number((await status(app).textContent())!.split(" de ")[1]);
    expect(total).toBeGreaterThan(3);
    await page.keyboard.press("Enter");
    await expect(status(app)).toHaveText(`2 de ${total}`);
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.press("Shift+Enter");
    await expect(status(app)).toHaveText(`${total} de ${total}`); // goes round
    await bar(app).getByRole("button", { name: "Siguiente resultado" }).click();
    await expect(status(app)).toHaveText(`1 de ${total}`);

    await field.fill("zzzz");
    await expect(status(app)).toHaveText("Sin resultados");
    await expect(page.locator(".search-hit")).toHaveCount(0);

    // Ctrl F again picks up what was typed.
    await page.keyboard.press("ControlOrMeta+f");
    await expect(field).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(bar(app)).toBeHidden();
    await expect(page.locator(".search-hit")).toHaveCount(0);
  });

  test("encuentra en todas las páginas y lleva a la que toca", async ({ app, page }) => {
    await app.open("contrato-alquiler.pdf");
    await page.getByRole("button", { name: "Buscar" }).click();
    const field = page.getByRole("searchbox", { name: "Buscar en el documento" });
    await field.fill("pagina 7 de 8");
    await expect(status(app)).toHaveText("1 de 1");
    // The page with the result comes into view, the word in the middle.
    await expect(app.sheet(6).locator('.search-hit[data-current="true"]')).toBeInViewport();

    await field.fill("pagina");
    await expect(status(app)).toHaveText("1 de 8");
  });

  test("Resaltar todos marca cada resultado, y un Deshacer los quita a la vez", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await page.keyboard.press("ControlOrMeta+f");
    await page.getByRole("searchbox", { name: "Buscar en el documento" }).fill("pagina");
    await expect(status(app)).toHaveText("1 de 3");
    await page.getByRole("button", { name: "Resaltar todos" }).click();
    await expect(app.toast()).toContainText("Se resaltaron 3 resultados");
    await expect(page.getByRole("button", { name: "Comentarios (3)" })).toBeVisible();
    const { bytes } = await app.downloadAll();
    expect((await pdfTexts(bytes))[2]).toContain("Pagina 3 de 3");
    await page.keyboard.press("Escape");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.getByRole("button", { name: "Comentarios", exact: true })).toBeVisible();
  });

  test("busca en una página escaneada una vez reconocido su texto", async ({ app, page }) => {
    await app.open("escaneado.pdf");
    await page.keyboard.press("ControlOrMeta+f");
    await page.getByRole("searchbox", { name: "Buscar en el documento" }).fill("factura");
    await expect(status(app)).toHaveText("Sin resultados");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Reconocer texto" }).first().click();
    await expect(app.toast()).toContainText("Texto reconocido", { timeout: 60_000 });
    await page.keyboard.press("ControlOrMeta+f");
    await page.getByRole("searchbox", { name: "Buscar en el documento" }).fill("factura");
    await expect(status(app)).toHaveText(/^1 de \d+$/);
  });
});

test.describe("Notas y comentarios", () => {
  test("una nota se escribe en el panel y sale como comentario del PDF, con su autor", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.getByRole("button", { name: "Comentarios" }).click();
    await comments(app).getByLabel("Tu nombre en las notas").fill("Ana Pérez");
    await page.keyboard.press("Escape");
    await page.locator(".desk").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("n");
    await expect(app.tool("Nota")).toHaveAttribute("aria-pressed", "true");
    await app.clickAt([0.8, 0.3]);
    const text = comments(app).getByRole("textbox", { name: "Texto de la nota de la página 1" });
    await expect(text).toBeFocused();
    await page.keyboard.type("Revisar la fecha límite");
    await text.blur();
    await expect(page.locator(".desk .ann-note")).toHaveAttribute("title", "Ana Pérez: Revisar la fecha límite");
    await expect(comments(app).locator(".comment-meta")).toContainText("Ana Pérez");
    await expect(page.getByRole("button", { name: "Comentarios (1)" })).toBeVisible();

    // Its colour can change.
    await page.getByRole("radio", { name: "Azul" }).click();
    await expect(page.locator(".desk .ann-note")).toHaveCSS("color", "rgb(47, 128, 237)");

    const { bytes } = await app.downloadAll();
    expect(await pdfNotes(bytes)).toEqual([{ page: 1, text: "Revisar la fecha límite", author: "Ana Pérez", subject: "" }]);

    // The name is kept for next time.
    await page.reload();
    await app.open("carta.pdf");
    await page.getByRole("button", { name: "Comentarios" }).click();
    await expect(comments(app).getByLabel("Tu nombre en las notas")).toHaveValue("Ana Pérez");
  });

  test("Comentar el texto elegido lo resalta y deja una nota que lo cita", async ({ app, page }) => {
    await app.open("carta.pdf");
    await chooseText(app, [0.125, 0.107], [0.3, 0.107]);
    await textBar(app).getByRole("button", { name: "Comentar" }).click();
    await expect(comments(app)).toBeVisible();
    const text = comments(app).getByRole("textbox", { name: "Texto de la nota de la página 1" });
    await expect(text).toBeFocused();
    await expect(comments(app).locator("blockquote").first()).toContainText("medio de la presente");
    await expect(page.locator(".desk .ann-marker .ann-hl")).toHaveCount(1);
    // The note sits in the margin, not over the text.
    const note = (await page.locator(".desk .ann-note").boundingBox())!;
    const sheet = (await app.sheet().boundingBox())!;
    expect(note.x).toBeGreaterThan(sheet.x + sheet.width * 0.9);
    // One undo takes back both (a note left empty adds no step of its own).
    await text.blur();
    await page.locator(".desk").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.locator(".desk .ann-note")).toHaveCount(0);
    await expect(page.locator(".desk .ann-marker .ann-hl")).toHaveCount(0);
  });

  test("el panel lleva a cada comentario y los borra", async ({ app, page }) => {
    await app.open("contrato-alquiler.pdf");
    await page.keyboard.press("ControlOrMeta+f");
    await page.getByRole("searchbox", { name: "Buscar en el documento" }).fill("pagina 8 de 8");
    await page.getByRole("button", { name: "Resaltar todos" }).click();
    await page.keyboard.press("Escape");
    await page.locator(".desk").evaluate((d) => d.scrollTo(0, 0));
    await page.getByRole("button", { name: "Comentarios (1)" }).click();
    await comments(app).getByRole("button", { name: "Resaltado, página 8: ir a la página" }).click();
    await expect(app.sheet(7).locator(".ann-sel")).toBeInViewport();
    await comments(app).getByRole("button", { name: "Borrar resaltado de la página 8" }).click();
    await expect(comments(app)).toContainText("Aún no hay comentarios");
    await page.getByRole("button", { name: "Cerrar comentarios" }).click();
    await expect(comments(app)).toBeHidden();
  });

  test("un doble clic en la nota la abre en el panel", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.keyboard.press("n");
    await app.clickAt([0.7, 0.5]);
    await page.keyboard.type("hola");
    await page.getByRole("button", { name: "Cerrar comentarios" }).click();
    const box = (await page.locator(".desk .ann-note").boundingBox())!;
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
    await expect(comments(app).getByRole("textbox", { name: "Texto de la nota de la página 1" })).toBeFocused();
    await expect(comments(app).getByRole("textbox", { name: "Texto de la nota de la página 1" })).toHaveValue("hola");
  });
});

test.describe("Sellos", () => {
  test("se pone un sello con fecha, se cambia su texto y sale en el PDF", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.keyboard.press("l");
    await expect(app.tool("Sello")).toHaveAttribute("aria-pressed", "true");
    const props = page.getByRole("toolbar", { name: "Propiedades" });
    await props.getByRole("combobox", { name: "Sello" }).selectOption("Pagado");
    await expect(props.getByRole("button", { name: "Con fecha" })).toHaveAttribute("aria-pressed", "true");
    await app.clickAt([0.5, 0.5]);
    const stamp = page.locator(".desk .ann-stamp");
    await expect(stamp).toContainText("PAGADO");
    await expect(stamp.locator("text")).toHaveCount(2);
    await expect(stamp).toHaveAttribute("fill", "#2e7d32");
    await expect(app.tool("Seleccionar")).toHaveAttribute("aria-pressed", "true");

    // Selected: another word, a custom one, without the date.
    const before = (await stamp.boundingBox())!;
    await props.getByRole("combobox", { name: "Sello" }).selectOption("Rechazado");
    await expect(stamp).toContainText("RECHAZADO");
    await expect(stamp).toHaveAttribute("fill", "#c62828");
    const wider = (await stamp.boundingBox())!;
    expect(wider.width).toBeGreaterThan(before.width);
    expect(wider.x + wider.width / 2).toBeCloseTo(before.x + before.width / 2, 0); // grows from its centre
    await props.getByRole("combobox", { name: "Sello" }).selectOption("Otro texto…");
    const custom = props.getByRole("textbox", { name: "Texto del sello" });
    await expect(custom).toBeFocused();
    await custom.fill("Visto bueno ñ");
    await props.getByRole("button", { name: "Con fecha" }).click();
    await expect(stamp).toContainText("VISTO BUENO Ñ");
    await expect(stamp.locator("text")).toHaveCount(1);

    const { bytes } = await app.downloadAll();
    const text = (await pdfTexts(bytes))[0];
    expect(text).toContain("VISTO BUENO Ñ");
    expect(text).toContain("Por medio de la presente");
  });

  test("un sello mantiene su forma al cambiar de tamaño", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.keyboard.press("l");
    await app.clickAt([0.5, 0.5]);
    const stamp = page.locator(".desk .ann-stamp");
    const a = (await stamp.boundingBox())!;
    const handle = page.locator('.desk .ann-handle[data-handle="se"]');
    const h = (await handle.boundingBox())!;
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(h.x + 120, h.y + 10, { steps: 6 });
    await page.mouse.up();
    const b = (await stamp.boundingBox())!;
    expect(b.width).toBeGreaterThan(a.width * 1.3);
    expect(b.width / b.height).toBeCloseTo(a.width / a.height, 1);
  });
});

test.describe("Fase 6 en pantalla", () => {
  test("la búsqueda, el panel y el texto elegido son accesibles y no se pisan", async ({ app, page }) => {
    await app.open("carta.pdf");
    await chooseText(app, [0.125, 0.107], [0.3, 0.107]);
    await page.keyboard.press("ControlOrMeta+f");
    await page.getByRole("searchbox", { name: "Buscar en el documento" }).fill("presente");
    await page.getByRole("button", { name: "Comentarios" }).click();
    await page.locator(".desk").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("l");
    const props = (await page.getByRole("toolbar", { name: "Propiedades" }).boundingBox())!;
    const search = (await page.getByRole("search").boundingBox())!;
    expect(props.y).toBeGreaterThanOrEqual(search.y + search.height); // stacked, not overlapping
    expect(await axe(page)).toEqual([]);
  });

  test("en el móvil la búsqueda y los comentarios caben @mobile", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.getByRole("button", { name: "Buscar" }).click();
    await page.getByRole("searchbox", { name: "Buscar en el documento" }).fill("párrafo");
    await expect(page.locator(".search-status")).toHaveText("1 de 1");
    await noHorizontalOverflow(page);
    await page.getByRole("button", { name: "Cerrar la búsqueda" }).click();
    await page.getByRole("button", { name: "Comentarios" }).click();
    await expect(comments(app)).toBeVisible();
    await noHorizontalOverflow(page);
    const panel = (await comments(app).boundingBox())!;
    const vp = page.viewportSize()!;
    expect(panel.x).toBeGreaterThanOrEqual(0);
    expect(panel.x + panel.width).toBeLessThanOrEqual(vp.width + 1);
    expect(await axe(page)).toEqual([]);
  });
});

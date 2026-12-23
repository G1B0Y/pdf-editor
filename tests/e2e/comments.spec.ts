import { writeFileSync } from "node:fs";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { axe, expect, noHorizontalOverflow, pdfTexts, test, type App } from "./app";

// revision.pdf: a review as other readers leave it. Page 1: a note by Marta Ruiz ("¿El 12 %…"), answered by
// Jorge Salas and accepted by him, with no look of its own; a highlight by Marta ("Citar la fuente de este dato.").
// Page 2: a red rectangle by Luis Paz ("Faltan las cifras del oeste.").

const panel = (app: App) => app.page.getByRole("complementary", { name: "Comentarios" });
const rows = (app: App) => panel(app).locator(".comments-list > .comment");

async function openPanel(app: App, name = "Ana Pérez") {
  await app.page.getByRole("button", { name: /^Comentarios/ }).click();
  await panel(app).getByLabel("Tu nombre en las notas").fill(name);
}

/** Every annotation of a PDF, with what tells answers and status marks apart. */
async function annotsOf(bytes: Uint8Array) {
  const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
  const out: Array<{ page: number; id: string; subtype: string; text: string; author: string; inReplyTo?: string }> = [];
  for (let i = 1; i <= doc.numPages; i++)
    for (const a of await (await doc.getPage(i)).getAnnotations())
      out.push({ page: i, id: a.id, subtype: a.subtype, text: a.contentsObj?.str ?? "", author: a.titleObj?.str ?? "", inReplyTo: a.inReplyTo });
  await doc.loadingTask.destroy();
  return out;
}

async function tools(app: App, item: string) {
  await panel(app).getByRole("button", { name: "Más acciones de comentarios" }).click();
  return app.page.getByRole("menu", { name: "Más acciones de comentarios" }).getByRole("menuitem", { name: item });
}

test.describe("Conversaciones", () => {
  test("los comentarios del archivo se listan, se responden y cambian de estado; el PDF lo guarda", async ({ app, page }) => {
    await app.open("revision.pdf");
    await expect(page.getByRole("button", { name: "Comentarios (3)" })).toBeVisible();
    // The file's note with no look of its own is drawn, like Pliego's.
    await expect(page.locator(".desk .ann-note").first()).toHaveAttribute("title", /^Marta Ruiz: ¿El 12 %/);
    await openPanel(app);
    await expect(rows(app)).toHaveCount(3);
    const note = rows(app).nth(0);
    await expect(note).toContainText("¿El 12 % es sobre el mismo trimestre o sobre el anterior?");
    await expect(note.locator(".comment-status")).toHaveText("Aceptado por Jorge Salas");
    await expect(note.getByRole("list", { name: "Respuestas a nota de la página 1" })).toContainText("Sobre el trimestre anterior.");
    // The file's own answers cannot be deleted here.
    await expect(note.getByRole("button", { name: /^Borrar/ })).toHaveCount(0);

    // An answer: Ctrl+Enter sends it.
    await panel(app).getByRole("button", { name: "Responder a resaltado de la página 1" }).click();
    const answer = panel(app).getByRole("textbox", { name: "Respuesta a resaltado de la página 1" });
    await expect(answer).toBeFocused();
    await page.keyboard.type("Fuente: cuadro 4 del informe.");
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(answer).toBeHidden();
    const hl = rows(app).nth(1);
    await expect(hl.getByRole("list", { name: "Respuestas a resaltado de la página 1" })).toContainText("Fuente: cuadro 4 del informe.");
    await expect(hl.getByRole("list", { name: "Respuestas a resaltado de la página 1" })).toContainText("Ana Pérez");
    // A second one, cancelled with Esc.
    await panel(app).getByRole("button", { name: "Responder a resaltado de la página 1" }).click();
    await page.keyboard.type("no");
    await page.keyboard.press("Escape");
    await expect(hl.getByRole("listitem")).toHaveCount(1);

    await panel(app).getByLabel("Estado de resaltado de la página 1").selectOption("completed");
    await expect(hl.locator(".comment-status")).toHaveText("Completado por Ana Pérez");
    await panel(app).getByLabel("Marcar rectángulo de la página 2").check();

    // The filter shows only what is so.
    await panel(app).getByLabel("Mostrar").selectOption("completed");
    await expect(rows(app)).toHaveCount(1);
    await expect(panel(app).locator(".comments-shown")).toHaveText("1 de 3");
    await panel(app).getByLabel("Mostrar").selectOption("rejected");
    await expect(panel(app)).toContainText("Ningún comentario está así.");
    await panel(app).getByRole("button", { name: "Mostrar todos" }).click();
    await expect(rows(app)).toHaveCount(3);
    expect(await axe(page)).toEqual([]);

    // Going to one of the file's comments shows where it is.
    await panel(app).getByRole("button", { name: "Rectángulo, página 2: ir a la página" }).click();
    await expect(page.locator('.desk .search-hit[data-tone="comment"]')).toBeInViewport();

    // One undo takes back the check mark only.
    await page.locator(".desk").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("ControlOrMeta+z");
    await expect(panel(app).getByLabel("Marcar rectángulo de la página 2")).not.toBeChecked();
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect(panel(app).getByLabel("Marcar rectángulo de la página 2")).toBeChecked();

    const { bytes } = await app.downloadAll();
    const all = await annotsOf(bytes);
    const parent = all.find((a) => a.subtype === "Highlight")!;
    const under = all.filter((a) => a.inReplyTo === parent.id);
    expect(under.map((a) => [a.author, a.text])).toEqual([
      ["Ana Pérez", "Fuente: cuadro 4 del informe."],
      ["Ana Pérez", "Completado por Ana Pérez"],
    ]);
    const square = all.find((a) => a.subtype === "Square")!;
    expect(all.filter((a) => a.inReplyTo === square.id).map((a) => a.text)).toEqual(["Marcado"]);

    // Opened again, it reads the same.
    await page.reload();
    writeFileSync(test.info().outputPath("revisado.pdf"), bytes);
    await app.fileInput.setInputFiles(test.info().outputPath("revisado.pdf"));
    await app.waitForPages();
    await openPanel(app);
    await expect(rows(app)).toHaveCount(3);
    await expect(rows(app).nth(1).locator(".comment-status")).toHaveText("Completado por Ana Pérez");
    await expect(rows(app).nth(1)).toContainText("Fuente: cuadro 4 del informe.");
    await expect(panel(app).getByLabel("Marcar rectángulo de la página 2")).toBeChecked();
  });

  test("las respuestas a una nota propia se borran, y sin respuesta no se manda nada", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.keyboard.press("n");
    await app.clickAt([0.7, 0.5]);
    await page.keyboard.type("¿Fecha?");
    await panel(app).getByLabel("Tu nombre en las notas").fill("Ana");
    await panel(app).getByRole("button", { name: "Responder a nota de la página 1" }).click();
    await expect(panel(app).getByRole("button", { name: "Responder", exact: true })).toBeDisabled();
    await page.keyboard.type("El 30 de junio.");
    await panel(app).getByRole("button", { name: "Responder", exact: true }).click();
    await panel(app).getByRole("button", { name: "Borrar la respuesta de Ana" }).click();
    await expect(panel(app).getByRole("list", { name: /^Respuestas/ })).toHaveCount(0);
  });
});

test.describe("Comentarios en XFDF", () => {
  test("se exportan y se traen a otra copia sin repetir lo que ya está; un Deshacer lo quita", async ({ app, page }) => {
    await app.open("revision.pdf");
    await page.keyboard.press("n");
    await app.clickAt([0.6, 0.6]);
    await page.keyboard.type("Agregar el gráfico");
    await panel(app).getByLabel("Tu nombre en las notas").fill("Ana");
    await panel(app).getByRole("button", { name: "Responder a rectángulo de la página 2" }).click();
    await page.keyboard.type("Pedido a Luis.");
    await page.keyboard.press("ControlOrMeta+Enter");

    const xfdf = await app.download(async () => (await tools(app, "Exportar comentarios (XFDF)")).click());
    expect(xfdf.name).toBe("revision (comentarios).xfdf");
    const text = new TextDecoder().decode(xfdf.bytes);
    expect(text).toContain('<xfdf xmlns="http://ns.adobe.com/xfdf/"');
    expect(text).toContain("Agregar el gráfico");
    expect(text).toContain('name="nota-marta"');
    expect(text).toContain("Pedido a Luis.");
    await expect(app.toast()).toContainText("4 comentarios descargados");

    // A clean copy of the same file.
    await page.reload();
    await app.open("revision.pdf");
    await openPanel(app);
    await expect(rows(app)).toHaveCount(3);
    const chooser = page.waitForEvent("filechooser");
    await (await tools(app, "Importar comentarios…")).click();
    await (await chooser).setFiles({ name: "revision (comentarios).xfdf", mimeType: "application/vnd.adobe.xfdf", buffer: Buffer.from(xfdf.bytes) });
    await expect(app.toast()).toContainText("Se agregaron 1 comentario nuevo y respuestas o estado para 1 que ya estaba.");
    await expect(rows(app)).toHaveCount(4);
    await expect(panel(app).getByRole("textbox", { name: "Texto de la nota de la página 1" })).toHaveValue("Agregar el gráfico");
    await expect(rows(app).nth(3)).toContainText("Pedido a Luis.");

    // Brought in twice: nothing new.
    const again = page.waitForEvent("filechooser");
    await (await tools(app, "Importar comentarios…")).click();
    await (await again).setFiles({ name: "c.xfdf", mimeType: "application/vnd.adobe.xfdf", buffer: Buffer.from(xfdf.bytes) });
    await expect(app.toast()).toContainText("Esos comentarios ya están en el documento.");
    await expect(rows(app)).toHaveCount(4);

    await page.locator(".desk").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("ControlOrMeta+z");
    await expect(rows(app)).toHaveCount(3);
    await expect(rows(app).nth(2)).not.toContainText("Pedido a Luis.");
  });

  test("un archivo que no es XFDF se explica", async ({ app, page }) => {
    await app.open("carta.pdf");
    await openPanel(app);
    const chooser = page.waitForEvent("filechooser");
    await (await tools(app, "Importar comentarios…")).click();
    await (await chooser).setFiles({ name: "notas.xml", mimeType: "text/xml", buffer: Buffer.from("<html><body>hola</body></html>") });
    await expect(app.toast()).toContainText("Ese archivo no es un XFDF de comentarios.");
    // With nothing to export, the menu says so.
    await panel(app).getByRole("button", { name: "Más acciones de comentarios" }).click();
    await expect(page.getByRole("menuitem", { name: "Exportar comentarios (XFDF)" })).toBeDisabled();
    await expect(page.getByRole("menuitem", { name: "Resumir comentarios…" })).toBeDisabled();
  });
});

test.describe("Resumen de comentarios", () => {
  test("un PDF aparte con cada página y sus comentarios, o solo la lista", async ({ app, page }) => {
    await app.open("revision.pdf");
    await openPanel(app);
    await panel(app).getByLabel("Estado de rectángulo de la página 2").selectOption("rejected");
    await (await tools(app, "Resumir comentarios…")).click();
    const d = page.getByRole("dialog", { name: "Resumir comentarios" });
    await expect(d).toContainText("3 comentarios");
    expect(await axe(page)).toEqual([]);
    const sum = await app.download(() => d.getByRole("button", { name: "Descargar resumen" }).click());
    expect(sum.name).toBe("revision (resumen de comentarios).pdf");
    await expect(d).toBeHidden();
    const texts = await pdfTexts(sum.bytes);
    expect(texts).toHaveLength(2);
    expect(texts[0]).toContain("Comentarios de revision");
    expect(texts[0]).toContain("Informe trimestral de ventas");
    expect(texts[0]).toContain("Aceptado por Jorge Salas");
    expect(texts[1]).toContain("Rechazado por Ana Pérez");

    await (await tools(app, "Resumir comentarios…")).click();
    await d.getByRole("radio", { name: /Solo los comentarios/ }).check();
    const list = await app.download(() => d.getByRole("button", { name: "Descargar resumen" }).click());
    const lt = await pdfTexts(list.bytes);
    expect(lt).toHaveLength(1);
    expect(lt[0]).toContain("Página 1");
    expect(lt[0]).toContain("Página 2");
    expect(lt[0]).not.toContain("Informe trimestral de ventas");
    // The document itself did not change.
    await expect(page.locator(".docstate")).toContainText("con cambios");
    const { bytes } = await app.downloadAll();
    expect((await pdfTexts(bytes))[0]).not.toContain("Comentarios de revision");
  });

  test("en el móvil el panel, su menú y el resumen caben @mobile", async ({ app, page }) => {
    await app.open("revision.pdf");
    await page.getByRole("button", { name: /^Comentarios/ }).click();
    await expect(rows(app)).toHaveCount(3);
    await panel(app).getByRole("button", { name: "Responder a nota de la página 1" }).click();
    await page.keyboard.type("Visto");
    await panel(app).getByRole("button", { name: "Responder", exact: true }).click();
    await expect(rows(app).nth(0)).toContainText("Visto");
    await noHorizontalOverflow(page);
    await (await tools(app, "Resumir comentarios…")).click();
    const d = page.getByRole("dialog", { name: "Resumir comentarios" });
    await expect(d.getByRole("button", { name: "Descargar resumen" })).toBeInViewport();
    await noHorizontalOverflow(page);
    const sum = await app.download(() => d.getByRole("button", { name: "Descargar resumen" }).click());
    expect((await pdfTexts(sum.bytes))[0]).toContain("Visto");
  });
});

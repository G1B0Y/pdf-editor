import { expect, fixturePath, pdfTexts, test, type App } from "./app";

const anns = (app: App) => app.page.locator(".desk .ann-hit");

/** The page's content as text, to look for drawing operators and colours. */
async function contentOf(bytes: Uint8Array) {
  const { PDFDocument, decodePDFRawStream, PDFRawStream, PDFArray } = await import("pdf-lib");
  const pdf = await PDFDocument.load(bytes);
  const contents = pdf.getPage(0).node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray().map((r) => pdf.context.lookup(r)) : [contents];
  return streams
    .map((s) => (s instanceof PDFRawStream ? new TextDecoder("latin1").decode(decodePDFRawStream(s).decode()) : ""))
    .join("\n");
}

test.describe("Anotar", () => {
  test("escribe un texto, lo vuelve a editar y aparece en el PDF", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.keyboard.press("t");
    await expect(app.tool("Texto")).toHaveAttribute("aria-pressed", "true");
    await app.clickAt([0.3, 0.6]);
    const editor = page.getByRole("textbox", { name: "Texto" });
    await expect(editor).toBeFocused();
    await page.keyboard.type("Revisado por María Ñúñez");
    await page.keyboard.press("Escape");
    await expect(editor).toBeHidden();
    await expect(anns(app)).toHaveCount(1);
    // The tool goes back to selecting, with the new text selected.
    await expect(app.tool("Seleccionar")).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Enter");
    await expect(editor).toBeFocused();
    await page.keyboard.press("End");
    await page.keyboard.type(" (OK)");
    await page.keyboard.press("Escape");
    const { bytes } = await app.downloadAll();
    expect((await pdfTexts(bytes))[0]).toContain("Revisado por María Ñúñez (OK)");
  });

  test("un texto vacío no deja nada en la página", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.keyboard.press("t");
    await app.clickAt([0.3, 0.6]);
    await page.keyboard.type("   ");
    await page.keyboard.press("Escape");
    await expect(anns(app)).toHaveCount(0);
    await expect(page.locator(".docstate")).toContainText("sin cambios");
  });

  test("las letras de las herramientas no se activan mientras se escribe", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.keyboard.press("t");
    await app.clickAt([0.3, 0.6]);
    await page.keyboard.type("tahoe dvi");
    await page.keyboard.press("Escape");
    const { bytes } = await app.downloadAll();
    expect((await pdfTexts(bytes))[0]).toContain("tahoe dvi");
  });

  test("dibuja cada forma con su herramienta", async ({ app, page }) => {
    await app.open("carta.pdf");
    const shapes: Array<[string, [number, number], [number, number]]> = [
      // Away from the text, the highlighter draws a free box.
      ["Resaltar", [0.65, 0.3], [0.9, 0.33]],
      ["Rectángulo", [0.1, 0.3], [0.3, 0.4]],
      ["Elipse", [0.4, 0.3], [0.6, 0.4]],
      ["Flecha", [0.1, 0.5], [0.4, 0.6]],
      ["Dibujar", [0.6, 0.5], [0.8, 0.7]],
    ];
    for (const [tool, from, to] of shapes) {
      await app.tool(tool).click();
      await app.drag(from, to);
    }
    // Highlighter and pen stay on for the next stroke; Escape goes back to selecting.
    await page.keyboard.press("Escape");
    await expect(anns(app)).toHaveCount(5);
    await expect(page.locator(".desk .ann-hl")).toHaveCount(1);
    const { bytes } = await app.downloadAll();
    const content = await contentOf(bytes);
    expect(content).toMatch(/\bm\b[^]*\bl\b[^]*\bh\b/); // rectangles and the highlight: closed paths
    expect(content).toMatch(/\bc\b/); // curves of the ellipse and the stroke
    expect(content).toMatch(/\/\S+ gs\b/); // the highlight's multiply blend
  });

  test("un clic sin arrastrar coloca una forma de tamaño razonable", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.keyboard.press("u");
    await app.clickAt([0.5, 0.5]);
    await expect(anns(app)).toHaveCount(1);
    const box = (await anns(app).first().boundingBox())!;
    expect(box.width).toBeGreaterThan(40);
    expect(box.height).toBeGreaterThan(25);
  });

  test("selecciona, mueve con el ratón y las flechas, duplica y borra", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.keyboard.press("u");
    await app.drag([0.2, 0.2], [0.4, 0.3]);
    const hit = anns(app).first();
    const before = (await hit.boundingBox())!;
    await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2);
    await page.mouse.down();
    await page.mouse.move(before.x + before.width / 2 + 60, before.y + before.height / 2 + 30, { steps: 6 });
    await page.mouse.up();
    const after = (await hit.boundingBox())!;
    expect(after.x - before.x).toBeGreaterThan(50);
    expect(after.y - before.y).toBeGreaterThan(20);
    await page.keyboard.press("Shift+ArrowLeft");
    const nudged = (await hit.boundingBox())!;
    expect(after.x - nudged.x).toBeGreaterThan(5);
    await page.keyboard.press("ControlOrMeta+d");
    await expect(anns(app)).toHaveCount(2);
    await page.getByRole("toolbar", { name: "Propiedades" }).getByRole("button", { name: "Eliminar" }).click();
    await expect(anns(app)).toHaveCount(1);
    await anns(app).first().click();
    await page.keyboard.press("Delete");
    await expect(anns(app)).toHaveCount(0);
    // Deleting an annotation never takes a page with it.
    await expect(page.locator(".docstate")).toContainText("1 página");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(anns(app)).toHaveCount(1);
  });

  test("cambia color y grosor de lo seleccionado y llega al PDF", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.keyboard.press("u");
    await app.drag([0.2, 0.2], [0.4, 0.3]);
    await anns(app).first().click();
    const bar = page.getByRole("toolbar", { name: "Propiedades" });
    await bar.getByRole("radio", { name: "Rojo" }).click();
    await bar.getByRole("radio", { name: "Grueso" }).click();
    await expect(bar.getByRole("radio", { name: "Rojo" })).toHaveAttribute("aria-checked", "true");
    const { bytes } = await app.downloadAll();
    const content = await contentOf(bytes);
    expect(content).toMatch(/0\.77\d* 0\.15\d* 0\.15\d* RG/);
    expect(content).toMatch(/\b4 w\b/);
  });

  test("redimensiona desde una esquina", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.keyboard.press("o");
    await app.drag([0.2, 0.2], [0.4, 0.3]);
    await anns(app).first().click();
    const handle = page.locator('.desk [data-handle="se"]');
    const h = (await handle.boundingBox())!;
    const before = (await anns(app).first().boundingBox())!;
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(h.x + 80, h.y + 40, { steps: 6 });
    await page.mouse.up();
    const after = (await anns(app).first().boundingBox())!;
    expect(after.width - before.width).toBeGreaterThan(60);
  });

  test("pone una imagen centrada y que cabe en la página", async ({ app, page }) => {
    await app.open("carta.pdf");
    const chooser = page.waitForEvent("filechooser");
    await page.keyboard.press("i");
    await (await chooser).setFiles(fixturePath("logo.png"));
    await expect(page.locator(".desk .ann-img")).toHaveCount(1);
    const img = (await page.locator(".desk .ann-img").boundingBox())!;
    const sheet = (await app.sheet().boundingBox())!;
    expect(img.x).toBeGreaterThan(sheet.x);
    expect(img.x + img.width).toBeLessThan(sheet.x + sheet.width);
    const { bytes } = await app.downloadAll();
    expect(await contentOf(bytes)).toMatch(/\/\S+ Do\b/);
  });

  test("una imagen muy alta se reduce para caber en la página", async ({ app, page }) => {
    await app.open("carta.pdf");
    const tall = await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 100;
      c.height = 4000;
      const g = c.getContext("2d")!;
      g.fillStyle = "#0b7a96";
      g.fillRect(0, 0, 100, 4000);
      return c.toDataURL("image/png").split(",")[1];
    });
    const chooser = page.waitForEvent("filechooser");
    await page.keyboard.press("i");
    await (await chooser).setFiles({ name: "alta.png", mimeType: "image/png", buffer: Buffer.from(tall, "base64") });
    const img = (await page.locator(".desk .ann-img").boundingBox())!;
    const sheet = (await app.sheet().boundingBox())!;
    expect(img.height).toBeLessThan(sheet.height);
    expect(img.y).toBeGreaterThanOrEqual(sheet.y);
  });

  test("una imagen que no se puede leer avisa sin romper nada", async ({ app, page }) => {
    await app.open("carta.pdf");
    const chooser = page.waitForEvent("filechooser");
    await page.keyboard.press("i");
    await (await chooser).setFiles({ name: "rota.png", mimeType: "image/png", buffer: Buffer.from("no es una imagen") });
    await expect(app.toast()).toContainText("No se pudo leer «rota.png»");
    await expect(page.locator(".desk .ann-img")).toHaveCount(0);
  });

  test("dibuja una firma, la guarda y la reutiliza", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.keyboard.press("f");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const pad = (await page.locator(".sig-pad").boundingBox())!;
    await page.mouse.move(pad.x + 40, pad.y + pad.height / 2);
    await page.mouse.down();
    for (let i = 0; i < 30; i++) await page.mouse.move(pad.x + 40 + i * 10, pad.y + pad.height / 2 + Math.sin(i / 3) * 25);
    await page.mouse.up();
    await dialog.getByRole("button", { name: "Guardar y colocar" }).click();
    await expect(dialog).toBeHidden();
    await expect(anns(app)).toHaveCount(1);
    // The saved signature is offered next time.
    await page.keyboard.press("Escape");
    await page.keyboard.press("f");
    await page.getByRole("button", { name: "Colocar esta firma" }).first().click();
    await expect(anns(app)).toHaveCount(2);
    // And survives a reload.
    page.on("dialog", (d) => void d.accept());
    await page.reload();
    await app.open("carta.pdf");
    await page.keyboard.press("f");
    await expect(page.getByRole("button", { name: "Colocar esta firma" })).toHaveCount(1);
    await page.getByRole("button", { name: "Borrar esta firma guardada" }).click();
    await expect(page.getByRole("button", { name: "Colocar esta firma" })).toHaveCount(0);
  });

  test("las anotaciones siguen a la página al girarla y al cambiar el zoom", async ({ app, page }) => {
    await app.open("rotado.pdf");
    await page.keyboard.press("u");
    await app.drag([0.1, 0.1], [0.3, 0.2]);
    // The centre of the grab area: its padding is a fixed number of screen pixels at any zoom.
    const rel = async () => {
      const a = (await anns(app).first().boundingBox())!;
      const s = (await app.sheet().boundingBox())!;
      return [(a.x + a.width / 2 - s.x) / s.width, (a.y + a.height / 2 - s.y) / s.height];
    };
    const start = await rel();
    expect(start[0]).toBeCloseTo(0.2, 2);
    expect(start[1]).toBeCloseTo(0.15, 2);
    await page.getByRole("button", { name: "Acercar" }).click();
    await page.getByRole("button", { name: "Acercar" }).click();
    await expect.poll(async () => (await rel()).map((v, i) => Math.abs(v - start[i]) < 0.003)).toEqual([true, true]);
    await page.keyboard.press("Escape");
    await page.keyboard.press("r");
    const turned = await rel();
    // Turned right: the top-left corner goes to the top-right.
    expect(turned[0]).toBeGreaterThan(0.6);
    const { bytes } = await app.downloadAll();
    expect(await contentOf(bytes)).toMatch(/\bm\b[^]*\bl\b[^]*\bS\b/);
  });

  test("las anotaciones de una página borrada vuelven al deshacer", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await page.keyboard.press("u");
    await app.drag([0.2, 0.2], [0.4, 0.3]);
    await page.getByRole("listbox", { name: "Páginas del documento" }).getByRole("option").first().click();
    await page.keyboard.press("Delete");
    await expect(anns(app)).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(anns(app)).toHaveCount(1);
  });

  test("las miniaturas muestran las anotaciones", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.keyboard.press("u");
    await app.drag([0.2, 0.2], [0.6, 0.5]);
    await expect(page.locator(".rail .ann-svg rect, .rail .ann-svg ellipse, .rail .ann-svg path").first()).toBeAttached();
  });

  test.describe("resaltar el texto", () => {
    // carta.pdf: a paragraph of four lines from 10.7 % of the page down, then "Segundo párrafo, que ocupa una sola línea."
    const marks = (app: App) => app.page.locator(".desk .ann-marker .ann-hl");

    test("arrastrar sobre el texto lo resalta línea por línea, y así sale en el PDF", async ({ app, page }) => {
      await app.open("carta.pdf");
      await page.keyboard.press("h");
      const sheet = (await app.sheet().boundingBox())!;
      await page.mouse.move(sheet.x + sheet.width * 0.125, sheet.y + sheet.height * 0.107);
      await expect(page.locator(".desk .ann-overlay[data-over-text=true]")).toHaveCount(1);
      await app.drag([0.125, 0.107], [0.19, 0.1415]);
      await expect(marks(app)).toHaveCount(3);
      // Each box sits on its line: as tall as the type, one under the other, inside the paragraph.
      const boxes = await marks(app).evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()));
      for (const b of boxes) {
        expect(b.height).toBeGreaterThan(10);
        expect(b.height).toBeLessThan(24);
      }
      expect(boxes[1].top).toBeGreaterThan(boxes[0].top + 10);
      expect(boxes[2].top).toBeGreaterThan(boxes[1].top + 10);
      expect(boxes[0].left).toBeGreaterThan(sheet.x + sheet.width * 0.1); // starts at "medio", not at the margin
      expect(boxes[2].right).toBeLessThan(sheet.x + sheet.width * 0.25); // ends in "pedimos"
      // The tool stays on; the selection tool shows what was marked.
      await page.keyboard.press("v");
      await expect(anns(app)).toHaveCount(3);
      await expect(anns(app).first()).toHaveAttribute("title", /^medio de la presente .* Le pedim/);
      const { bytes } = await app.downloadAll();
      const content = await contentOf(bytes);
      expect(content.match(/\/\S+ gs\b/g)?.length).toBeGreaterThanOrEqual(3);
      // The text is still the text: highlighting covers nothing.
      expect((await pdfTexts(bytes))[0]).toContain("Por medio de la presente");
    });

    test("un clic en una palabra la resalta entera; lejos del texto, queda un recuadro libre", async ({ app, page }) => {
      await app.open("carta.pdf");
      await page.keyboard.press("h");
      await app.clickAt([0.3, 0.185]);
      await expect(marks(app)).toHaveCount(1);
      await page.keyboard.press("v");
      await expect(anns(app)).toHaveAttribute("title", "una");
      await page.keyboard.press("h");
      await app.clickAt([0.7, 0.5]);
      await expect(marks(app)).toHaveCount(2);
      await page.keyboard.press("v");
      await expect(page.locator(".desk .ann-hit:not([data-kind])")).toHaveCount(1);
    });

    test("el texto resaltado se elige, cambia de color y se borra, pero no se mueve ni se estira", async ({ app, page }) => {
      await app.open("carta.pdf");
      await page.keyboard.press("h");
      await app.clickAt([0.3, 0.185]);
      await page.keyboard.press("v");
      const hit = anns(app).first();
      const before = (await marks(app).first().boundingBox())!;
      const box = (await hit.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + 200, box.y + 120, { steps: 6 });
      await page.mouse.up();
      expect((await marks(app).first().boundingBox())!.x).toBeCloseTo(before.x, 0);
      await expect(page.locator(".desk .ann-handle")).toHaveCount(0);
      const bar = page.getByRole("toolbar", { name: "Propiedades" });
      await expect(bar.getByRole("button", { name: "Duplicar" })).toHaveCount(0);
      await bar.getByRole("radio", { name: "Verde" }).click();
      await expect(marks(app).first()).toHaveCSS("background-color", "rgb(166, 239, 143)");
      await page.keyboard.press("Delete");
      await expect(marks(app)).toHaveCount(0);
      await page.keyboard.press("Control+z");
      await expect(marks(app)).toHaveCount(1);
    });

    test("en una página escaneada se resalta el texto después de reconocerlo", async ({ app, page }) => {
      await app.open("escaneado.pdf");
      await page.keyboard.press("h");
      const bar = page.getByRole("toolbar", { name: "Propiedades" });
      await expect(bar).toContainText("primero reconócelo");
      await bar.getByRole("button", { name: "Reconocer texto" }).click();
      await expect(app.toast()).toContainText("Texto reconocido", { timeout: 60_000 });
      await expect(bar).toContainText("Arrastra sobre el texto");
      // Aim at the middle of a line the OCR found.
      const line = page.locator(".desk .ann-overlay[data-tool]").first();
      await expect(line).toBeAttached();
      const sheet = (await app.sheet().boundingBox())!;
      let marked = false;
      for (let fy = 0.08; fy < 0.6 && !marked; fy += 0.01) {
        await page.mouse.move(sheet.x + sheet.width * 0.3, sheet.y + sheet.height * fy);
        if ((await page.locator(".desk .ann-overlay[data-over-text=true]").count()) > 0) {
          await page.mouse.click(sheet.x + sheet.width * 0.3, sheet.y + sheet.height * fy);
          marked = true;
        }
      }
      expect(marked).toBe(true);
      await expect(marks(app)).toHaveCount(1);
      await page.keyboard.press("v");
      await expect(anns(app).first()).toHaveAttribute("title", /[\p{L}\p{N}]{2,}/u);
    });

    test("resalta texto que corre de lado, y el resaltado gira con la página", async ({ app, page }) => {
      // rotado.pdf: one line running down the right edge of the page.
      await app.open("rotado.pdf");
      await page.keyboard.press("h");
      await app.drag([0.935, 0.12], [0.935, 0.3]);
      await expect(marks(app)).toHaveCount(1);
      let b = (await marks(app).boundingBox())!;
      expect(b.height).toBeGreaterThan(b.width * 2);
      await page.keyboard.press("Escape");
      await page.keyboard.press("r");
      await expect.poll(async () => ((b = (await marks(app).boundingBox())!), b.width > b.height * 2)).toBe(true);
      await page.keyboard.press("v");
      await expect(anns(app).first()).toHaveAttribute("title", /gina con/);
    });

    test("un trazo plano lejos del texto marca la altura de una línea", async ({ app, page }) => {
      await app.open("carta.pdf");
      await page.keyboard.press("h");
      await app.drag([0.6, 0.5], [0.9, 0.5]);
      const b = (await marks(app).boundingBox())!;
      expect(b.height).toBeGreaterThan(10);
    });

    test("las miniaturas muestran el texto resaltado", async ({ app, page }) => {
      await app.open("carta.pdf");
      await page.keyboard.press("h");
      await app.drag([0.125, 0.107], [0.19, 0.1415]);
      await expect(page.locator(".rail .ann-hl")).toHaveCount(3);
    });
  });
});

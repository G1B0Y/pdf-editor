import { PDFArray, PDFDict, PDFName, PDFString } from "pdf-lib";
import type { Locator } from "@playwright/test";
import { axe, expect, noHorizontalOverflow, pdfLib, pdfTexts, test, type App } from "./app";

// anexo.pdf: three pages of text. contrato-v1.pdf: a contract and a plan. capas.pdf: a plan with two
// layers, "Cotas" (shown) and "Mobiliario" (hidden as it opens).

const viewMenu = (app: App) => app.page.getByRole("button", { name: "Ver", exact: true });
async function fromView(app: App, role: "menuitem" | "menuitemradio" | "menuitemcheckbox", name: string | RegExp) {
  await viewMenu(app).click();
  await app.page.getByRole(role, { name }).click();
}

/**
 * A voice for the browser that speaks nothing: it keeps what it was asked to say. Sentences end only
 * once the test lets them (`flowing`), so nothing runs ahead of what the test checks.
 */
async function fakeSpeech(app: App) {
  await app.page.addInitScript(() => {
    const said: string[] = [];
    const w = window as unknown as { said: string[]; flowing: boolean };
    w.said = said;
    w.flowing = false;
    let current: SpeechSynthesisUtterance | null = null;
    let timer = 0;
    const synth = {
      getVoices: () => [
        { name: "Paulina", lang: "es-MX", voiceURI: "paulina" },
        { name: "Zira", lang: "en-US", voiceURI: "zira" },
      ],
      addEventListener() {},
      removeEventListener() {},
      speak(u: SpeechSynthesisUtterance) {
        current = u;
        said.push(u.text);
        clearTimeout(timer);
        const end = () => {
          if (current !== u) return;
          if (!w.flowing) return void (timer = window.setTimeout(end, 50));
          current = null;
          u.onend?.(new Event("end") as SpeechSynthesisEvent);
        };
        timer = window.setTimeout(end, 50);
      },
      cancel() {
        const u = current;
        current = null;
        clearTimeout(timer);
        u?.onerror?.({ error: "canceled" } as SpeechSynthesisErrorEvent);
      },
      pause() {},
      resume() {},
    };
    Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true });
  });
  // The page is already open: it takes the fake voice once loaded again.
  await app.page.reload();
}
/** Two things on screen do not cover each other. */
async function apart(a: Locator, b: Locator) {
  const x = (await a.boundingBox())!;
  const y = (await b.boundingBox())!;
  const overlap = x.x < y.x + y.width && y.x < x.x + x.width && x.y < y.y + y.height && y.y < x.y + x.height;
  expect(overlap, "one covers the other").toBe(false);
}

const said = (app: App) => app.page.evaluate(() => (window as unknown as { said: string[] }).said);
const letFlow = (app: App) => app.page.evaluate(() => void ((window as unknown as { flowing: boolean }).flowing = true));

test.describe("Vistas de lectura", () => {
  test("dos páginas con portada y modo noche, recordados en la próxima visita", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await fromView(app, "menuitemradio", "Dos páginas, con portada");
    const sides = page.locator(".desk .sheet-page");
    await expect(sides.nth(0)).toHaveAttribute("data-side", "right");
    await expect(sides.nth(1)).toHaveAttribute("data-side", "left");
    await expect(sides.nth(2)).toHaveAttribute("data-side", "right");
    // Pages 2 and 3 side by side: same row, page 2 on the left.
    const b1 = (await sides.nth(1).boundingBox())!;
    const b2 = (await sides.nth(2).boundingBox())!;
    expect(Math.abs(b1.y - b2.y)).toBeLessThan(2);
    expect(b1.x + b1.width).toBeLessThan(b2.x + 1);
    await fromView(app, "menuitemcheckbox", "Modo noche");
    await expect(page.locator(".desk")).toHaveAttribute("data-night", "true");
    await viewMenu(app).click();
    await expect(page.getByRole("menuitemcheckbox", { name: "Modo noche" })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("menuitemradio", { name: "Dos páginas, con portada" })).toHaveAttribute("aria-checked", "true");
    expect(await axe(page)).toEqual([]);
    await page.keyboard.press("Escape");
    await page.reload();
    await app.open("anexo.pdf");
    await expect(page.locator(".desk")).toHaveAttribute("data-night", "true");
    await expect(page.locator(".desk .sheet-page").first()).toHaveAttribute("data-side", "right");
    await fromView(app, "menuitemradio", "Una página");
    await expect(page.locator(".desk .sheet-page").first()).not.toHaveAttribute("data-side");
  });

  test("presentación: F5, las flechas pasan de página y Escape vuelve a esa página", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await page.keyboard.press("F5");
    const show = page.getByRole("dialog", { name: "Presentación" });
    await expect(show).toBeVisible();
    await expect(show.getByRole("img", { name: "Página 1 de 3" })).toBeVisible();
    await expect(show.locator(".present-count")).toHaveText("1 / 3");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press(" ");
    await expect(show.getByRole("img", { name: "Página 3 de 3" })).toBeVisible();
    // At the end it stays there.
    await page.keyboard.press("ArrowRight");
    await expect(show.locator(".present-count")).toHaveText("3 / 3");
    await page.keyboard.press("ArrowLeft");
    await expect(show.locator(".present-count")).toHaveText("2 / 3");
    // A click on the right part of the screen goes on.
    const vp = page.viewportSize()!;
    await page.mouse.click(vp.width * 0.8, vp.height / 2);
    await expect(show.locator(".present-count")).toHaveText("3 / 3");
    await page.keyboard.press("Escape");
    await expect(show).toBeHidden();
    // Back on the page it was showing.
    await expect(page.getByRole("option", { name: "Página 3" })).toHaveAttribute("aria-current", "page");
  });
});

test.describe("Leer en voz alta", () => {
  test("lee frase a frase, marca lo que lee, se pausa y avisa al terminar", async ({ app, page }) => {
    await fakeSpeech(app);
    await app.open("contrato-v1.pdf");
    await fromView(app, "menuitem", "Leer en voz alta");
    const bar = page.getByRole("region", { name: "Lectura en voz alta" });
    await expect(bar).toBeVisible();
    await expect(page.locator(".desk .search-hit[data-tone=read]").first()).toBeVisible();
    expect(await axe(page)).toEqual([]);
    await bar.getByRole("button", { name: "Pausar" }).click();
    await expect(bar).toContainText("En pausa, página 1");
    const n = (await said(app)).length;
    await page.waitForTimeout(300);
    expect((await said(app)).length).toBe(n);
    await bar.getByRole("button", { name: "Seguir leyendo" }).click();
    await expect(bar).toContainText("Leyendo, página 1");
    await letFlow(app);
    await expect(page.locator(".toast")).toContainText("Se terminó de leer el documento.", { timeout: 15_000 });
    await expect(bar).toBeHidden();
    await expect(page.locator(".desk .search-hit[data-tone=read]")).toHaveCount(0);
    const all = await said(app);
    expect(all[0]).toBe("Contrato de arrendamiento");
    expect(all.some((t) => t.includes("El plazo es de doce meses desde la firma."))).toBe(true);
    // The plan's title, on the second page, is read too.
    expect(all.some((t) => t.includes("Plano del departamento"))).toBe(true);
  });

  test("empieza en la página actual, salta frases y recuerda la velocidad", async ({ app, page }) => {
    await fakeSpeech(app);
    await app.open("anexo.pdf");
    await page.locator(".thumb").nth(2).click();
    // Reading starts on the page shown, once the desk has come to it.
    await expect(page.getByRole("option", { name: "Página 3" })).toHaveAttribute("aria-current", "page");
    await fromView(app, "menuitem", "Leer en voz alta");
    const bar = page.getByRole("region", { name: "Lectura en voz alta" });
    await expect(bar).toContainText("página 3");
    // The page chosen in the thumbnails has its bar at the bottom: the reading controls go above it.
    await expect(page.locator(".selbar[data-state=open]")).toBeVisible();
    await expect.poll(async () => (await bar.boundingBox())!.y).toBeLessThan((await page.locator(".selbar").boundingBox())!.y - 4);
    await apart(bar, page.locator(".selbar"));
    await bar.getByRole("button", { name: "Pausar" }).click();
    await bar.getByLabel("Velocidad").selectOption("1.5");
    await bar.getByRole("button", { name: "Frase siguiente" }).click();
    await bar.getByRole("button", { name: "Dejar de leer" }).click();
    await expect(bar).toBeHidden();
    expect(await page.evaluate(() => localStorage.getItem("pliego.rate"))).toBe("1.5");
  });

  test("sin voz en el navegador, lo dice", async ({ app, page }) => {
    await page.addInitScript(() => {
      delete (window as unknown as { speechSynthesis?: unknown }).speechSynthesis;
      Object.defineProperty(window, "speechSynthesis", { value: undefined, configurable: true });
      delete (window as unknown as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance;
    });
    await page.reload();
    await app.open("anexo.pdf");
    await fromView(app, "menuitem", "Leer en voz alta");
    await expect(page.locator(".toast")).toContainText("Este navegador no puede leer en voz alta");
  });
});

test.describe("Formas y medidas", () => {
  test("polígono, nube y llamada: punto a punto, Enter o doble clic, y el texto llega al PDF", async ({ app, page }) => {
    await app.open("carta.pdf");
    await app.pickTool("Polígono");
    for (const f of [[0.1, 0.4], [0.3, 0.38], [0.28, 0.5]] as Array<[number, number]>) await app.clickAt(f);
    await page.keyboard.press("Enter");
    await expect(page.locator(".desk .ann-hit")).toHaveCount(1);
    // Escape drops a shape half drawn.
    await app.pickTool("Polígono");
    await app.clickAt([0.5, 0.6]);
    await app.clickAt([0.6, 0.6]);
    await page.keyboard.press("Escape");
    // While a drawing tool is on, shapes cannot be picked: back to selecting to count them.
    await page.keyboard.press("v");
    await expect(page.locator(".desk .ann-hit")).toHaveCount(1);
    await app.pickTool("Nube");
    for (const f of [[0.55, 0.4], [0.85, 0.4], [0.85, 0.5]] as Array<[number, number]>) await app.clickAt(f);
    const box = (await app.sheet().boundingBox())!;
    await page.mouse.dblclick(box.x + box.width * 0.55, box.y + box.height * 0.5);
    await page.keyboard.press("v");
    await expect(page.locator(".desk .ann-hit")).toHaveCount(2);
    // The cloud, chosen: its corners can be moved one by one.
    await page.locator(".desk .ann-hit").nth(1).click();
    await expect(page.locator(".desk .ann-vertex")).toHaveCount(4);
    await app.pickTool("Llamada");
    await app.drag([0.2, 0.62], [0.45, 0.58]);
    await page.keyboard.type("Revisar este plazo");
    await page.keyboard.press("Escape");
    await expect(page.locator(".desk .ann-callout")).toHaveCount(1);
    await page.keyboard.press("v");
    await expect(page.locator(".desk .ann-hit")).toHaveCount(3);
    const { bytes } = await app.downloadAll();
    expect((await pdfTexts(bytes))[0]).toContain("Revisar este plazo");
  });

  test("medir: distancia calibrada, área, y la escala nueva para todas", async ({ app, page }) => {
    await app.open("contrato-v1.pdf");
    await app.pickTool("Distancia");
    await expect(page.getByRole("toolbar", { name: "Propiedades" })).toContainText("Escala 1 cm = 1 cm");
    await app.drag([0.1, 0.45], [0.5, 0.45]);
    const label = page.locator(".desk .ann-measure text").first();
    await expect(label).toHaveText(/cm$/);
    await page.getByRole("button", { name: "Calibrar…" }).click();
    const d = page.getByRole("dialog", { name: "Calibrar con esta medida" });
    await d.getByLabel("Mide en realidad").fill("12");
    await d.getByLabel("Unidad", { exact: true }).selectOption("m");
    expect(await axe(page)).toEqual([]);
    await d.getByRole("button", { name: "Usar esta escala" }).click();
    await expect(label).toHaveText("12 m");
    // The area takes the same scale.
    await app.pickTool("Área");
    for (const f of [[0.6, 0.45], [0.9, 0.45], [0.9, 0.6]] as Array<[number, number]>) await app.clickAt(f);
    await page.keyboard.press("Enter");
    const area = page.locator(".desk .ann-measure text").nth(1);
    await expect(area).toHaveText(/m²$/);
    // A plan's own scale, for every measurement: 1 cm = 50 cm.
    await page.getByRole("button", { name: /^Escala / }).click();
    const s = page.getByRole("dialog", { name: "Escala de las medidas" });
    await s.getByLabel("En el papel").fill("1");
    await s.getByLabel("Unidad del papel").selectOption("cm");
    await s.getByLabel("Equivale a").fill("0,5");
    await s.getByLabel("Unidad real").selectOption("m");
    await expect(s.getByLabel("Usarla también en la otra medida del documento")).toBeChecked();
    await s.getByRole("button", { name: "Usar esta escala" }).click();
    await expect(page.locator(".toast")).toContainText("Escala 1 cm = 0,5 m. Se actualizaron 2 medidas.");
    const text = await label.textContent();
    expect(Number(text!.replace(" m", "").replace(",", "."))).toBeGreaterThan(0);
    const { bytes } = await app.downloadAll();
    const page1 = (await pdfTexts(bytes))[0];
    expect(page1).toContain(text!);
    expect(page1).toMatch(/m²/);
    // Undo takes the scale back from both at once.
    await page.keyboard.press("Control+z");
    await expect(label).toHaveText("12 m");
  });
});

test.describe("Capas", () => {
  test("muestra y oculta capas, y el PDF descargado se abre igual", async ({ app, page }) => {
    await app.open("capas.pdf");
    await fromView(app, "menuitemcheckbox", "Capas (2)");
    const panel = page.getByRole("complementary", { name: "Capas" });
    await expect(panel.getByLabel("Cotas")).toBeChecked();
    await expect(panel.getByLabel("Mobiliario")).not.toBeChecked();
    expect(await axe(page)).toEqual([]);
    const canvas = page.locator(".desk .page-canvas").first();
    const before = await canvas.screenshot();
    await panel.getByLabel("Mobiliario").check();
    await panel.getByLabel("Cotas").uncheck();
    await expect.poll(async () => Buffer.compare(await canvas.screenshot(), before)).not.toBe(0);
    const { bytes } = await app.downloadAll();
    const doc = await pdfLib(bytes);
    const D = doc.catalog.lookup(PDFName.of("OCProperties"), PDFDict).lookup(PDFName.of("D"), PDFDict);
    const names = (key: string) =>
      D.lookup(PDFName.of(key), PDFArray)
        .asArray()
        .map((r) => (doc.context.lookup(r) as PDFDict).lookup(PDFName.of("Name"), PDFString).decodeText());
    expect(names("ON")).toEqual(["Mobiliario"]);
    expect(names("OFF")).toEqual(["Cotas"]);
    // Back as it came.
    await panel.getByRole("button", { name: "Volver a como venía" }).click();
    await expect(panel.getByLabel("Cotas")).toBeChecked();
  });

  test("un PDF sin capas no ofrece el panel", async ({ app, page }) => {
    await app.open("carta.pdf");
    await viewMenu(app).click();
    await expect(page.getByRole("menuitemcheckbox", { name: "Capas" })).toBeDisabled();
  });
});

test.describe("En el móvil @mobile", () => {
  test("leer en voz alta sin tapar las herramientas ni el panel de capas", async ({ app, page }) => {
    await fakeSpeech(app);
    await app.open("capas.pdf");
    await fromView(app, "menuitem", "Leer en voz alta");
    const reading = page.getByRole("region", { name: "Lectura en voz alta" });
    await expect(reading).toBeVisible();
    await page.waitForTimeout(250); // its entrance
    await apart(reading, page.getByRole("toolbar", { name: "Herramientas" }));
    await noHorizontalOverflow(page);
    await fromView(app, "menuitemcheckbox", "Capas (2)");
    const panel = page.getByRole("complementary", { name: "Capas" });
    await expect(panel).toBeVisible();
    await page.waitForTimeout(250);
    await apart(reading, panel);
    await panel.getByLabel("Mobiliario").tap();
    await expect(panel.getByLabel("Mobiliario")).toBeChecked();
    await reading.getByRole("button", { name: "Dejar de leer" }).tap();
    await expect(reading).toBeHidden();
  });

  test("medir con el dedo, la lista de formas y la presentación con toques", async ({ app, page }) => {
    await app.open("anexo.pdf");
    const bar = page.getByRole("toolbar", { name: "Herramientas" });
    await bar.getByRole("button", { name: /^Formas: / }).tap();
    await bar.getByRole("button", { name: /^Formas: / }).tap();
    const list = page.getByRole("menu", { name: "Formas" });
    await expect(list).toBeVisible();
    await noHorizontalOverflow(page);
    await list.getByRole("menuitemradio", { name: "Elipse" }).tap();
    await expect(bar.getByRole("button", { name: "Formas: Elipse" })).toHaveAttribute("aria-pressed", "true");
    await bar.getByRole("button", { name: /^Medir: / }).tap();
    const s = (await app.sheet().boundingBox())!;
    await page.touchscreen.tap(s.x + s.width / 2, s.y + s.height / 3);
    await expect(page.locator(".desk .ann-measure")).toHaveCount(1);
    await fromView(app, "menuitem", "Presentación");
    const show = page.getByRole("dialog", { name: "Presentación" });
    await expect(show.locator(".present-count")).toHaveText("1 / 3");
    const vp = page.viewportSize()!;
    await page.touchscreen.tap(vp.width * 0.8, vp.height / 2);
    await expect(show.locator(".present-count")).toHaveText("2 / 3");
    await page.touchscreen.tap(vp.width * 0.1, vp.height / 2);
    await expect(show.locator(".present-count")).toHaveText("1 / 3");
    await show.getByRole("button", { name: /Salir/ }).tap();
    await expect(show).toBeHidden();
  });
});

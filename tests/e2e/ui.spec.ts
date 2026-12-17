import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type App } from "./app";

const zoom = (app: App) => app.page.locator(".zoom-value");

async function axe(page: import("@playwright/test").Page) {
  // Contrast is measured on the final colours, not halfway through a fade.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => undefined)),
    ),
  );
  const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  return r.violations.map((v) => `${v.id}: ${v.nodes.length} × ${v.nodes[0]?.target.join(" ")} (${v.help})`);
}

async function noHorizontalOverflow(page: import("@playwright/test").Page) {
  const [scroll, client] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  expect(scroll).toBeLessThanOrEqual(client);
}

test.describe("Interfaz", () => {
  test("los atajos de teclado se abren con ? y se cierran con Escape", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.keyboard.press("?");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Descargar el PDF");
    // Shortcuts do nothing while a dialog is open.
    await page.keyboard.press("r");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(page.locator(".docstate")).toContainText("sin cambios");
  });

  test("el zoom sube, baja y vuelve a ajustarse al ancho", async ({ app, page }) => {
    await app.open("carta.pdf");
    const fit = await zoom(app).textContent();
    await page.keyboard.press("ControlOrMeta+=");
    await expect(zoom(app)).not.toHaveText(fit!);
    await page.getByRole("button", { name: "Acercar" }).click();
    const big = (await app.sheet().boundingBox())!.width;
    await page.keyboard.press("ControlOrMeta+-");
    await page.keyboard.press("ControlOrMeta+-");
    await page.keyboard.press("ControlOrMeta+-");
    expect((await app.sheet().boundingBox())!.width).toBeLessThan(big);
    await page.keyboard.press("ControlOrMeta+0");
    await expect(zoom(app)).toHaveText(fit!);
    for (let i = 0; i < 15; i++) await page.getByRole("button", { name: "Alejar" }).click();
    await expect(zoom(app)).toHaveText("25 %");
    for (let i = 0; i < 15; i++) await page.getByRole("button", { name: "Acercar" }).click();
    await expect(zoom(app)).toHaveText("400 %");
    await zoom(app).click();
    await expect(zoom(app)).toHaveText(fit!);
  });

  test("Ctrl + rueda hace zoom en la página, no en toda la interfaz", async ({ app, page }) => {
    await app.open("carta.pdf");
    const fit = await zoom(app).textContent();
    const s = (await app.sheet().boundingBox())!;
    await page.mouse.move(s.x + s.width / 2, s.y + 200);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -200);
    await page.keyboard.up("Control");
    await expect(zoom(app)).not.toHaveText(fit!);
  });

  test("la página actual se marca en las miniaturas al desplazarse", async ({ app, page }) => {
    await app.open("anexo.pdf");
    const options = page.getByRole("listbox", { name: "Páginas del documento" }).getByRole("option");
    await expect(options.nth(0)).toHaveAttribute("aria-current", "page");
    await options.nth(2).click();
    await expect(options.nth(2)).toHaveAttribute("aria-current", "page");
  });

  test("sin errores de accesibilidad en la portada", async ({ app, page }) => {
    expect(await axe(page)).toEqual([]);
    void app;
  });

  test("sin errores de accesibilidad con un documento, un formulario y los diálogos", async ({ app, page }) => {
    await app.open("formulario.pdf");
    expect(await axe(page)).toEqual([]);
    await page.keyboard.press("t");
    expect(await axe(page)).toEqual([]);
    await page.keyboard.press("Escape");
    await page.keyboard.press("?");
    await expect(page.getByRole("dialog")).toBeVisible();
    expect(await axe(page)).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog")).toHaveCount(0);
    await page.keyboard.press("f");
    await expect(page.getByRole("dialog")).toBeVisible();
    expect(await axe(page)).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog")).toHaveCount(0);
    await page.keyboard.press("g");
    expect(await axe(page)).toEqual([]);
  });

  test("todo se maneja con teclado: el foco se ve y vuelve al cerrar un diálogo", async ({ app, page }) => {
    await app.open("carta.pdf");
    const keys = page.getByRole("button", { name: "Atajos de teclado" });
    await keys.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(keys).toBeFocused();
    const outline = await keys.evaluate((el) => getComputedStyle(el).outlineStyle);
    expect(outline).not.toBe("none");
  });

  test("con movimiento reducido no hay animaciones largas", async ({ app, page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await app.open("carta.pdf");
    const long = await page.evaluate(() =>
      document.getAnimations().filter((a) => {
        const t = a.effect?.getTiming();
        return typeof t?.duration === "number" && t.duration > 200 && t.iterations !== Infinity;
      }).length,
    );
    expect(long).toBe(0);
  });

  for (const width of [1280, 1024, 820]) {
    test(`a ${width}px de ancho no hay desbordes y se puede descargar`, async ({ app, page }) => {
      await page.setViewportSize({ width, height: 800 });
      await app.open("formulario.pdf");
      await noHorizontalOverflow(page);
      await expect(page.getByRole("button", { name: "Descargar PDF" })).toBeVisible();
      await expect(page.getByRole("toolbar", { name: "Herramientas" })).toBeVisible();
    });
  }
});

test.describe("En el móvil @mobile", () => {
  test("la portada cabe y se abre un PDF", async ({ app, page }) => {
    await noHorizontalOverflow(page);
    await expect(page.getByRole("button", { name: "Elegir PDF" })).toBeVisible();
    await app.open("carta.pdf");
    await noHorizontalOverflow(page);
    const sheet = (await app.sheet().boundingBox())!;
    const vw = page.viewportSize()!.width;
    expect(sheet.width).toBeLessThanOrEqual(vw);
    expect(sheet.width).toBeGreaterThan(vw * 0.75);
    await expect(page.getByRole("button", { name: "Descargar PDF" })).toBeVisible();
  });

  test("se anota con el dedo y se descarga", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.getByRole("toolbar", { name: "Herramientas" }).getByRole("button", { name: "Rectángulo", exact: true }).tap();
    const s = (await app.sheet().boundingBox())!;
    await page.touchscreen.tap(s.x + s.width / 2, s.y + s.height / 3);
    await expect(page.locator(".desk .ann-hit")).toHaveCount(1);
    const { bytes } = await app.downloadAll();
    expect(bytes.length).toBeGreaterThan(1000);
  });

  test("con el resaltador, tocar una palabra la resalta y nada se desborda", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.getByRole("toolbar", { name: "Herramientas" }).getByRole("button", { name: "Resaltar", exact: true }).tap();
    await noHorizontalOverflow(page);
    const s = (await app.sheet().boundingBox())!;
    // "una" in "Segundo párrafo, que ocupa una sola línea."
    await page.touchscreen.tap(s.x + s.width * 0.3, s.y + s.height * 0.185);
    await expect(page.locator(".desk .ann-marker .ann-hl")).toHaveCount(1);
    const hl = (await page.locator(".desk .ann-marker .ann-hl").boundingBox())!;
    expect(hl.width).toBeLessThan(s.width * 0.1);
  });

  test("los botones se pueden tocar: miden al menos 24 px", async ({ app, page }) => {
    await app.open("formulario.pdf");
    const small = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("button, [role=radio], select, input:not([type=hidden])")]
        .filter((el) => el.offsetParent && !el.closest(".fm"))
        .map((el) => ({ el, r: el.getBoundingClientRect() }))
        .filter(({ r }) => r.width > 0 && (r.width < 24 || r.height < 24))
        .map(({ el, r }) => `${el.getAttribute("aria-label") ?? el.textContent?.trim()} ${Math.round(r.width)}×${Math.round(r.height)}`),
    );
    expect(small).toEqual([]);
  });

  test("ordenar páginas en el móvil", async ({ app, page }) => {
    await app.open("anexo.pdf");
    await page.getByRole("radio", { name: "Ordenar" }).tap();
    const thumbs = page.locator(".desk-grid").getByRole("option");
    await expect(thumbs).toHaveCount(3);
    await noHorizontalOverflow(page);
    await thumbs.nth(0).tap();
    await expect(page.getByRole("toolbar", { name: "Acciones de las páginas seleccionadas" })).toBeVisible();
    await noHorizontalOverflow(page);
    await page.getByRole("button", { name: "Eliminar" }).tap();
    await expect(thumbs).toHaveCount(2);
  });
});

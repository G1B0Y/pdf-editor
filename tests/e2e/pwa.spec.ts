import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, fixturePath, test } from "./app";

test.use({ serviceWorkers: "allow" });
// One build is served to every test: the tests that publish a "new version" of it take turns.
test.describe.configure({ mode: "serial" });

const SW = fileURLToPath(new URL("../../dist/sw.js", import.meta.url));

/** Publishes a changed service worker, as a new release would, for the length of `body`. */
async function withNewVersion(body: () => Promise<void>) {
  const original = readFileSync(SW, "utf8");
  writeFileSync(SW, `${original}\n// versión ${Date.now()}\n`);
  try {
    await body();
  } finally {
    writeFileSync(SW, original);
  }
}

async function controlled(page: import("@playwright/test").Page) {
  await page.waitForFunction(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    return !!reg?.active;
  });
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
}

test.describe("App instalable y sin conexión", () => {
  test("el manifiesto y los iconos están bien", async ({ app, page, request }) => {
    const href = await page.locator('link[rel="manifest"]').getAttribute("href");
    const res = await request.get(new URL(href!, page.url()).href);
    expect(res.ok()).toBe(true);
    const m = await res.json();
    expect(m).toMatchObject({ short_name: "Pliego", display: "standalone", lang: "es", start_url: "./" });
    expect(m.file_handlers[0].accept["application/pdf"]).toContain(".pdf");
    for (const icon of m.icons) {
      const r = await request.get(new URL(icon.src, page.url()).href);
      expect(r.ok(), icon.src).toBe(true);
      expect(r.headers()["content-type"]).toContain("image/png");
    }
    expect(m.icons.some((i: { purpose?: string }) => i.purpose === "maskable")).toBe(true);
    await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
    await expect(page.locator('meta[name="theme-color"]')).toHaveCount(1);
    void app;
  });

  test("funciona sin conexión: abre, edita, descarga y reconoce texto", async ({ app, page, context }) => {
    test.slow();
    await controlled(page);
    // OCR files are kept after their first use.
    await app.open("escaneado.pdf");
    await app.toast().getByRole("button", { name: "Reconocer texto" }).click();
    await expect(app.toast()).toContainText("Texto reconocido", { timeout: 60_000 });

    await context.setOffline(true);
    page.on("dialog", (d) => void d.accept());
    await page.reload();
    await expect(page.getByRole("button", { name: "Elegir PDF" })).toBeVisible();
    await app.open("carta.pdf");
    await page.keyboard.press("t");
    await app.clickAt([0.3, 0.7]);
    await page.keyboard.type("Escrito sin conexión");
    await page.keyboard.press("Escape");
    const { bytes } = await app.downloadAll();
    expect(bytes.length).toBeGreaterThan(1000);

    await app.add("escaneado.pdf");
    await page.locator(".desk .sheet-page").last().scrollIntoViewIfNeeded();
    await page.keyboard.press("e");
    await page.getByRole("toolbar", { name: "Propiedades" }).getByRole("button", { name: "Reconocer texto" }).click();
    await expect(app.toast()).toContainText("Texto reconocido", { timeout: 60_000 });
    await context.setOffline(false);
  });

  test("avisa de una versión nueva y se actualiza al aceptarlo", async ({ app, page, context }) => {
    await controlled(page);
    await withNewVersion(async () => {
      await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())!.update());
      const toast = app.toast();
      await expect(toast).toContainText("Hay una versión nueva de Pliego.");
      await expect(toast).not.toContainText("descarga antes");
      const reloaded = page.waitForEvent("load");
      await toast.getByRole("button", { name: "Actualizar" }).click();
      await reloaded;
      await expect(page.getByRole("button", { name: "Elegir PDF" })).toBeVisible();
    });
    void context;
  });

  test("con cambios sin descargar, el aviso de versión nueva lo recuerda", async ({ app, page, context }) => {
    await controlled(page);
    await app.fileInput.setInputFiles(fixturePath("carta.pdf"));
    await app.waitForPages();
    await page.keyboard.press("r");
    await withNewVersion(async () => {
      await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())!.update());
      await expect(app.toast()).toContainText("descarga antes tus cambios");
    });
    void context;
  });
});

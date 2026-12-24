import { AxeBuilder } from "@axe-core/playwright";
import { test as base, expect, type Locator, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PDFDocument } from "pdf-lib";
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";

export { expect };

export const fixturePath = (name: string) => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));
export const fixtureBytes = (name: string) => new Uint8Array(readFileSync(fixturePath(name)));

/** Text of every page, as a PDF reader extracts it. */
export async function pdfTexts(bytes: Uint8Array, password?: string) {
  const doc = await pdfjs.getDocument({ data: bytes.slice(), verbosity: 0, password }).promise;
  const out: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const tc = await (await doc.getPage(i)).getTextContent();
    out.push(
      tc.items
        .map((it) => ("str" in it ? it.str : ""))
        .join(" ")
        .replace(/\s+/g, " ")
        .trim(),
    );
  }
  await doc.loadingTask.destroy();
  return out;
}

export const pdfLib = (bytes: Uint8Array) => PDFDocument.load(bytes);

/** The page numbers a reader shows (i, ii, 1, 2…), or null when the file has none of its own. */
export async function pdfLabels(bytes: Uint8Array) {
  const doc = await pdfjs.getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
  const labels = await doc.getPageLabels();
  await doc.loadingTask.destroy();
  return labels;
}

export class App {
  /** Console errors that a test expects (a damaged file makes pdf.js complain, for instance). */
  allowed: RegExp[] = [];

  constructor(
    public page: Page,
    public errors: string[],
  ) {}

  get fileInput() {
    return this.page.locator('input[type="file"][accept^="application/pdf"]');
  }

  /** Opens fixtures through the file picker and waits for the desk. */
  async open(...names: string[]) {
    await this.fileInput.setInputFiles(names.map(fixturePath));
    await expect(this.page.locator(".topbar")).toBeVisible();
    await this.waitForPages();
  }

  /** Adds files to an open document. */
  async add(...names: string[]) {
    const before = await this.pageCountLabel();
    await this.fileInput.setInputFiles(names.map(fixturePath));
    await expect.poll(() => this.pageCountLabel()).not.toBe(before);
    await this.waitForPages();
  }

  async pageCountLabel() {
    return (await this.page.locator(".docstate").textContent()) ?? "";
  }

  async waitForPages() {
    await expect(this.page.locator(".desk .page-canvas[data-ready=true], .desk-grid .page-canvas[data-ready=true]").first()).toBeVisible();
  }

  toast() {
    return this.page.locator(".toast");
  }

  tool(name: string) {
    return this.page.getByRole("toolbar", { name: "Herramientas" }).getByRole("button", { name, exact: true });
  }

  /** Chooses a tool, also one inside a group (Formas, Medir): the group's button, then its list. */
  async pickTool(name: string) {
    const bar = this.page.getByRole("toolbar", { name: "Herramientas" });
    const direct = bar.getByRole("button", { name, exact: true });
    if (await direct.count()) return direct.click();
    const group = ["Distancia", "Perímetro", "Área"].includes(name) ? "Medir" : "Formas";
    const btn = bar.getByRole("button", { name: new RegExp(`^${group}: `) });
    if ((await btn.getAttribute("aria-pressed")) !== "true") await btn.click();
    if ((await btn.getAttribute("aria-label")) === `${group}: ${name}`) return;
    await btn.click();
    await this.page.getByRole("menu", { name: group }).getByRole("menuitemradio", { name, exact: true }).click();
  }

  sheet(n = 0): Locator {
    return this.page.locator(".desk .sheet-page").nth(n);
  }

  /** Drags across a page, in fractions of its width and height. */
  async drag(from: [number, number], to: [number, number], n = 0) {
    const box = (await this.sheet(n).boundingBox())!;
    const p = (f: [number, number]) => [box.x + box.width * f[0], box.y + box.height * f[1]] as const;
    await this.page.mouse.move(...p(from));
    await this.page.mouse.down();
    await this.page.mouse.move(...p(to), { steps: 8 });
    await this.page.mouse.up();
  }

  /**
   * After a page is dropped, the drag library swallows clicks for 50 ms (so the drop is not a click).
   * A page timer set now and running longer always fires after that one: then clicks work again.
   */
  async afterDrop() {
    await this.page.evaluate(() => new Promise((r) => setTimeout(r, 60)));
  }

  async clickAt(f: [number, number], n = 0) {
    const box = (await this.sheet(n).boundingBox())!;
    await this.page.mouse.click(box.x + box.width * f[0], box.y + box.height * f[1]);
  }

  /** Clicks a button that downloads, and returns the file. */
  async download(trigger: () => Promise<unknown>) {
    const [dl] = await Promise.all([this.page.waitForEvent("download"), trigger()]);
    const path = await dl.path();
    return { name: dl.suggestedFilename(), bytes: new Uint8Array(readFileSync(path)) };
  }

  downloadAll() {
    return this.download(() => this.page.getByRole("button", { name: "Descargar PDF" }).click());
  }
}

export const test = base.extend<{ app: App }>({
  app: async ({ page }, use, testInfo) => {
    const errors: string[] = [];
    const log: string[] = [];
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
      if (m.type() === "error" || m.type() === "warning") log.push(`${m.type()}: ${m.text()}`);
    });
    // File choosers are only caught once Playwright starts listening, which takes a moment:
    // listening from the start avoids missing the first one.
    page.on("filechooser", () => undefined);
    await page.goto("/");
    const app = new App(page, errors);
    await use(app);
    // When a test fails, the browser's warnings and errors show what went wrong (also in CI logs).
    if (testInfo.status !== testInfo.expectedStatus && log.length) console.log(`Browser console:\n${log.join("\n")}`);
    const unexpected = errors.filter((e) => !app.allowed.some((r) => r.test(e)));
    expect(unexpected, "errors in the browser console").toEqual([]);
  },
});

/** Accessibility problems on the page as it is now (WCAG 2.1 AA). */
export async function axe(page: Page) {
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

export async function noHorizontalOverflow(page: Page) {
  const [scroll, client] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  expect(scroll).toBeLessThanOrEqual(client);
}

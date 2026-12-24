import { strFromU8, unzipSync } from "fflate";
import { expect, test, type App } from "./app";

// tablas.pdf: one page with a ruled table (header, amounts, per cents, dates), two columns of
// running text, and a table without lines whose first cell runs onto a second line.

const textBar = (app: App) => app.page.getByRole("toolbar", { name: "Texto seleccionado" });

async function chooseText(app: App, from: [number, number], to: [number, number]) {
  const box = (await app.sheet().boundingBox())!;
  const p = (f: [number, number]) => [box.x + box.width * f[0], box.y + box.height * f[1]] as const;
  await app.page.mouse.move(...p(from));
  await expect(app.page.locator('.desk .ann-overlay[data-over-text="true"]')).toHaveCount(1);
  await app.page.mouse.down();
  await app.page.mouse.move(...p(to), { steps: 8 });
  await app.page.mouse.up();
}

async function exportTables(app: App) {
  await app.page.getByRole("button", { name: "Documento", exact: true }).click();
  await app.page.getByRole("menuitem", { name: "Exportar como Word, Excel, imagen o texto…" }).click();
  const d = app.page.getByRole("dialog", { name: "Exportar como" });
  await d.getByRole("radio", { name: /Tablas a Excel/ }).check();
  return d;
}

test.describe("Tablas", () => {
  test.use({ permissions: ["clipboard-read", "clipboard-write"] });

  test("las tablas del PDF salen a Excel, cada una en su hoja, con números de verdad", async ({ app, page }) => {
    await app.open("tablas.pdf");
    const d = await exportTables(app);
    const file = await app.download(() => d.getByRole("button", { name: "Exportar" }).click());
    expect(file.name).toBe("tablas (tablas).xlsx");
    await expect(app.toast()).toContainText("con 2 tablas");
    const xl = unzipSync(file.bytes);
    const book = strFromU8(xl["xl/workbook.xml"]);
    expect(book).toContain('name="Página 1 (1)"');
    expect(book).toContain('name="Página 1 (2)"');
    const s1 = strFromU8(xl["xl/worksheets/sheet1.xml"]);
    expect(s1).toContain(">Región<");
    expect(s1).toContain("<v>1234567.5</v>");
    expect(s1).toContain("<v>-0.032</v>");
    expect(s1).not.toContain("presente comunicamos");
    const s2 = strFromU8(xl["xl/worksheets/sheet2.xml"]);
    expect(s2).toContain(">Mantenimiento del local<");
    expect(s2).toContain("<v>1900.4</v>");
    // Running text in two columns is not a table.
    expect(s1 + s2).not.toContain("región norte creció");
    await expect(page.getByRole("dialog", { name: "Exportar como" })).toBeHidden();
  });

  test("sin tablas lo dice y no descarga nada", async ({ app, page }) => {
    await app.open("carta.pdf");
    const d = await exportTables(app);
    await d.getByRole("button", { name: "Exportar" }).click();
    await expect(app.toast()).toContainText("No se encontraron tablas en estas páginas");
    await expect(page.getByRole("dialog", { name: "Exportar como" })).toBeVisible();
  });

  test("el texto elegido se copia como tabla: para pegar en Excel o en Word", async ({ app, page }) => {
    await app.open("tablas.pdf");
    await chooseText(app, [0.108, 0.14], [0.887, 0.2375]);
    await textBar(app).getByRole("button", { name: "Copiar tabla" }).click();
    await expect(app.toast()).toContainText("Tabla copiada: 5 filas y 4 columnas");
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied.split("\n")).toEqual([
      "Región\tVentas (S/)\tVariación\tCierre",
      "Norte\t1 234 567,50\t12,5 %\t31/12/2026",
      "Sur\t860 000,00\t-3,2 %\t30/11/2026",
      "Centro\t990 450,75\t0,8 %\t15/12/2026",
      "Oriente\t45 300,00\t(1,5 %)\t01/12/2026",
    ]);
    const html = await page.evaluate(async () => {
      const [item] = await navigator.clipboard.read();
      return (await item.getType("text/html")).text();
    });
    expect(html).toContain("<td>Región</td><td>Ventas (S/)</td>");
  });
});

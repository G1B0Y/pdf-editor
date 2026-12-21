import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { PDFDocument, PDFName, PDFStream } from "pdf-lib";
import { axe, expect, fixturePath, noHorizontalOverflow, pdfTexts, test, type App } from "./app";
import { checkSignatures } from "../../src/security/signature";

// datos-personales.pdf: a client's card with a DNI, an e-mail, a phone, a RUC, a card number and a picture.
// oculto.pdf: a report hiding properties, a comment, an attached file, scripts, invisible text and private data.
// firmado-rsa.pdf: carta.pdf signed by another program.

const docMenu = (app: App) => app.page.getByRole("button", { name: "Documento", exact: true });

async function fromMenu(app: App, item: string) {
  await docMenu(app).click();
  await app.page.getByRole("menuitem", { name: item }).click();
}

const dialog = (app: App, name: string) => app.page.getByRole("dialog", { name });

async function annotations(bytes: Uint8Array, password?: string) {
  const doc = await pdfjs.getDocument({ data: bytes.slice(), verbosity: 0, password }).promise;
  const list = await (await doc.getPage(1)).getAnnotations();
  await doc.loadingTask.destroy();
  return list as Array<{ subtype: string; fieldType?: string }>;
}

const PERSONAL = ["45678912", "rosa.quispe@correo.pe", "987 654 321", "20100070970", "4111 1111 1111 1111"];

test.describe("Contraseña", () => {
  test("protege el PDF: pide la contraseña al abrirlo y limita lo que se puede hacer", async ({ app, page }) => {
    await app.open("carta.pdf");
    await fromMenu(app, "Proteger con contraseña…");
    const d = dialog(app, "Proteger con contraseña");
    // Nothing typed: the reason shows on trying.
    await d.getByRole("button", { name: "Proteger el PDF" }).click();
    await expect(d.getByRole("alert")).toHaveText("Escribe la contraseña para abrir el PDF.");
    await d.getByLabel("Contraseña para abrir", { exact: true }).fill("abrir ñ");
    await d.getByLabel("Repítela").first().fill("otra");
    await expect(d.getByRole("alert")).toHaveText("Las dos contraseñas para abrir no coinciden.");
    await d.getByLabel("Repítela").first().fill("abrir ñ");
    await expect(d.getByRole("alert")).toHaveCount(0);
    await d.getByRole("checkbox", { name: "Limitar lo que se puede hacer con el PDF" }).check();
    await d.getByRole("radio", { name: "No", exact: true }).check();
    await d.getByRole("checkbox", { name: "Copiar texto e imágenes" }).uncheck();
    await d.getByLabel("Contraseña para quitar los límites", { exact: true }).fill("dueño");
    await d.getByLabel("Repítela").nth(1).fill("dueño");
    expect(await axe(page)).toEqual([]);
    await d.getByRole("button", { name: "Proteger el PDF" }).click();
    await expect(d).toBeHidden();
    await expect(app.toast()).toContainText("pedirá la contraseña");
    await expect(page.getByLabel("Se descarga con contraseña")).toBeVisible();

    const { bytes } = await app.downloadAll();
    await expect(pdfTexts(bytes)).rejects.toThrow(/password/i);
    expect((await pdfTexts(bytes, "abrir ñ"))[0]).toContain("Estudio Contable Andino");
    const doc = await pdfjs.getDocument({ data: bytes.slice(), verbosity: 0, password: "abrir ñ" }).promise;
    const granted = await doc.getPermissions();
    expect(granted).not.toContain(pdfjs.PermissionFlag.COPY);
    expect(granted).not.toContain(pdfjs.PermissionFlag.PRINT);
    await doc.loadingTask.destroy();

    // Taken off again, the file downloads open.
    await fromMenu(app, "Cambiar la contraseña…");
    await d.getByRole("button", { name: "Quitar la protección" }).click();
    await expect(page.getByLabel("Se descarga con contraseña")).toHaveCount(0);
    const open = await app.downloadAll();
    expect((await pdfTexts(open.bytes))[0]).toContain("Estudio Contable Andino");
  });
});

test.describe("Censurar", () => {
  test("la herramienta borra del archivo lo que hay bajo el recuadro", async ({ app, page }) => {
    await app.open("carta.pdf");
    await page.keyboard.press("b");
    await expect(app.tool("Censurar")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".propsbar")).toContainText("se borra del archivo para siempre");
    // Over the title band at the top of the letter.
    await app.drag([0.05, 0.03], [0.6, 0.08]);
    await expect(page.locator(".desk .ann-redact")).toHaveCount(1);
    const { bytes } = await app.downloadAll();
    await expect(app.toast()).toContainText("Lo censurado se borró del archivo en 1 página");
    const [text] = await pdfTexts(bytes);
    expect(text).not.toContain("Estudio Contable");
    expect(text).toContain("Por medio de la presente");
  });

  test("busca los datos personales y los censura todos", async ({ app, page }) => {
    await app.open("datos-personales.pdf");
    await page.keyboard.press("Control+f");
    await page.getByLabel("Qué buscar").selectOption("personal");
    await expect(page.locator(".search-status")).toHaveText("1 de 5");
    await expect(page.getByLabel("Buscar en el documento")).toBeHidden();
    // One kind at a time too.
    await page.getByLabel("Qué buscar").selectOption("email");
    await expect(page.locator(".search-status")).toHaveText("1 de 1");
    await page.getByLabel("Qué buscar").selectOption("personal");
    await expect(page.locator(".search-status")).toHaveText("1 de 5");
    expect(await axe(page)).toEqual([]);
    await page.getByRole("button", { name: "Censurar todos" }).click();
    await expect(app.toast()).toContainText("Se censuraron 5 resultados");
    await expect(page.locator(".desk .ann-redact")).toHaveCount(5);
    const { bytes } = await app.downloadAll();
    const [text] = await pdfTexts(bytes);
    for (const v of PERSONAL) expect(text).not.toContain(v);
    expect(text).toContain("Nombre: Rosa Elena Quispe Mamani");
    expect(text).toContain("Saldo pendiente: S/ 2 340,00");
  });

  test("sobre una imagen, la página se redibuja como imagen y sigue con su texto", async ({ app }) => {
    await app.open("datos-personales.pdf");
    await app.tool("Censurar").click();
    // The picture under "Firma registrada", in the left half of the page.
    await app.drag([0.09, 0.33], [0.25, 0.38]);
    const { bytes } = await app.downloadAll();
    await expect(app.toast()).toContainText("Lo censurado se borró");
    const out = await PDFDocument.load(bytes);
    const images = [...out.context.enumerateIndirectObjects()].filter(
      ([, o]) => o instanceof PDFStream && o.dict.get(PDFName.of("Subtype")) === PDFName.of("Image"),
    );
    // The page itself is the only picture left: the logo it had is gone from the file.
    expect(images).toHaveLength(1);
    const [, img] = images[0] as [unknown, PDFStream];
    expect(Number(img.dict.get(PDFName.of("Width"))?.toString())).toBeGreaterThan(1000);
    const [text] = await pdfTexts(bytes);
    expect(text).toContain("Ficha del cliente");
    expect(text).toContain("Firma registrada");
  });
});

test.describe("Datos ocultos", () => {
  test("muestra lo que el PDF esconde y lo quita al descargar", async ({ app, page }) => {
    await app.open("oculto.pdf");
    await fromMenu(app, "Quitar datos ocultos…");
    const d = dialog(app, "Datos ocultos");
    await expect(d.getByRole("button", { name: "Quitar al descargar" })).toBeVisible();
    await expect(d).toContainText("Título, autor, asunto y palabras clave");
    await expect(d).toContainText("1 comentario");
    await expect(d).toContainText("1 archivo");
    await expect(d).toContainText("2 scripts o acciones");
    await expect(d).toContainText("20 caracteres");
    await expect(d).toContainText("2 datos");
    // Invisible text stays unless asked: it is what makes a scan searchable.
    await expect(d.getByRole("checkbox", { name: /Texto invisible/ })).not.toBeChecked();
    await expect(d.getByRole("checkbox", { name: /Comentarios/ })).toBeChecked();
    expect(await axe(page)).toEqual([]);
    await d.getByRole("button", { name: "Quitar al descargar" }).click();
    await expect(app.toast()).toContainText("se quitan al descargar");

    const { bytes } = await app.downloadAll();
    expect((await annotations(bytes)).map((a) => a.subtype)).toEqual(["Link"]);
    const out = await PDFDocument.load(bytes, { updateMetadata: false });
    expect(out.getTitle()).toBeUndefined();
    expect(out.getAuthor()).toBeUndefined();
    expect((await pdfTexts(bytes))[0]).toContain("nota interna secreta");

    // Chosen again, everything stays.
    await fromMenu(app, "Quitar datos ocultos…");
    await d.getByRole("button", { name: "No quitar nada" }).click();
    await expect(app.toast()).toContainText("No se quitará nada");
  });

  test("un PDF limpio lo dice", async ({ app }) => {
    await app.open("anexo.pdf");
    await fromMenu(app, "Quitar datos ocultos…");
    const d = dialog(app, "Datos ocultos");
    await expect(d).toContainText("no guarda datos ocultos");
    await d.getByRole("button", { name: "Cerrar" }).click();
    await expect(d).toBeHidden();
  });
});

test.describe("Firma digital", () => {
  test("al abrir un PDF firmado, comprueba la firma", async ({ app, page }) => {
    await app.open("firmado-rsa.pdf");
    await expect(app.toast()).toContainText("una firma digital válida");
    await app.toast().getByRole("button", { name: "Ver firmas" }).click();
    const d = dialog(app, "Firma del documento");
    await expect(d).toContainText("Firmante RSA");
    await expect(d).toContainText("Válida: el documento no cambió");
    await expect(d).toContainText("Motivo");
    await expect(d).toContainText("ninguna autoridad respalda");
    expect(await axe(page)).toEqual([]);
    await d.getByRole("button", { name: "Cerrar" }).click();
    // The menu keeps it at hand, and the download leaves the old signature out.
    await fromMenu(app, "Ver la firma del documento…");
    await expect(d).toBeVisible();
    await d.getByRole("button", { name: "Cerrar" }).click();
    const { bytes } = await app.downloadAll();
    expect(await checkSignatures(bytes)).toEqual([]);
  });

  test("firma con un certificado nuevo, que se puede guardar", async ({ app, page }) => {
    await app.open("formulario.pdf");
    await fromMenu(app, "Firmar digitalmente…");
    const d = dialog(app, "Firmar digitalmente");
    await d.getByRole("radio", { name: "Crear uno nuevo" }).check();
    await d.getByRole("button", { name: "Firmar y descargar" }).click();
    await expect(d.getByRole("alert").first()).toHaveText("Escribe tu nombre: es lo que dirá la firma.");
    await d.getByLabel("Tu nombre").fill("Rosa Quispe");
    await d.getByLabel("Organización (opcional)").fill("Estudio Andino");
    await d.getByLabel("Contraseña para guardar el certificado", { exact: true }).fill("secreta");
    await d.getByLabel("Repítela").fill("secreta");
    await d.getByLabel("Motivo (opcional)").fill("Conforme");
    await d.getByLabel("Lugar (opcional)").fill("Cusco");
    expect(await axe(page)).toEqual([]);
    const { name, bytes } = await app.download(() => d.getByRole("button", { name: "Firmar y descargar" }).click());
    expect(name).toBe("formulario (firmado).pdf");
    await expect(d).toBeHidden();
    const [sig] = await checkSignatures(bytes);
    expect(sig).toMatchObject({ name: "Rosa Quispe", org: "Estudio Andino", status: "valid", reason: "Conforme", location: "Cusco", selfSigned: true });
    expect((await pdfTexts(bytes))[0]).toContain("Firmado digitalmente por Rosa Quispe");
    expect((await annotations(bytes)).some((a) => a.fieldType === "Sig")).toBe(true);

    const p12 = await app.download(() => app.toast().getByRole("button", { name: "Guardar el certificado" }).click());
    expect(p12.name).toBe("Rosa Quispe.p12");
    expect(p12.bytes.length).toBeGreaterThan(1000);

    // The same certificate is offered again in this session; an invisible signature leaves no box.
    await fromMenu(app, "Firmar digitalmente…");
    await expect(d.getByRole("radio", { name: "El de Rosa Quispe, que ya usaste" })).toBeChecked();
    await d.getByRole("checkbox", { name: /Mostrar la firma en la página/ }).uncheck();
    const again = await app.download(() => d.getByRole("button", { name: "Firmar y descargar" }).click());
    expect((await checkSignatures(again.bytes))[0]).toMatchObject({ name: "Rosa Quispe", status: "valid" });
    expect((await pdfTexts(again.bytes))[0]).not.toContain("Firmado digitalmente");
  });

  test("firma con un archivo .p12 y avisa si la contraseña no es la correcta", async ({ app }) => {
    await app.open("carta.pdf");
    await fromMenu(app, "Firmar digitalmente…");
    const d = dialog(app, "Firmar digitalmente");
    await d.getByRole("button", { name: "Firmar y descargar" }).click();
    await expect(d.getByRole("alert")).toHaveText("Elige el archivo del certificado.");
    await d.getByLabel("Archivo del certificado").setInputFiles(fixturePath("certificado.p12"));
    await d.getByLabel("Contraseña del certificado").fill("mala");
    await d.getByRole("button", { name: "Firmar y descargar" }).click();
    await expect(d.getByRole("alert")).toHaveText("La contraseña del certificado no es correcta. Escríbela de nuevo.");
    await d.getByLabel("Contraseña del certificado").fill("clave");
    const { bytes } = await app.download(() => d.getByRole("button", { name: "Firmar y descargar" }).click());
    expect((await checkSignatures(bytes))[0]).toMatchObject({ name: "Firmante RSA", status: "valid", selfSigned: true });
  });
});

test.describe("Seguridad en el móvil @mobile", () => {
  test("la búsqueda de datos personales cabe y censura", async ({ app, page }) => {
    await app.open("datos-personales.pdf");
    await page.getByRole("button", { name: "Buscar", exact: true }).click();
    await page.getByLabel("Qué buscar").selectOption("personal");
    await expect(page.locator(".search-status")).toHaveText("1 de 5");
    await noHorizontalOverflow(page);
    const bar = (await page.locator(".searchbar").boundingBox())!;
    expect(bar.height).toBeLessThan(60);
    await page.getByRole("button", { name: "Censurar todos" }).click();
    await expect(page.locator(".desk .ann-redact")).toHaveCount(5);
  });

  test("el diálogo de firma se usa sin desbordarse", async ({ app, page }) => {
    await app.open("carta.pdf");
    await fromMenu(app, "Firmar digitalmente…");
    const d = dialog(app, "Firmar digitalmente");
    await d.getByRole("radio", { name: "Crear uno nuevo" }).check();
    await noHorizontalOverflow(page);
    const box = (await d.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  });
});

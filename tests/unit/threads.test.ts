import { describe, expect, it } from "vitest";
import * as pdfjs from "pdfjs-dist";
import { buildPdf } from "../../src/lib/export";
import { joinThreads, parsePdfDate, readComments, reviewText } from "../../src/review/threads";
import { PDFDocument } from "pdf-lib";
import { commentItems, passes, summaryEntry, threadOf } from "../../src/components/CommentsPanel";
import { buildSummary } from "../../src/review/summary";
import { importXfdf, pageSpaces, readXfdf, writeXfdf } from "../../src/review/xfdf";
import type { Ann, MarkerAnn, NoteAnn } from "../../src/annotations/types";
import { EMPTY_SETTINGS } from "../../src/pages/types";
import type { PageRef, SourceDoc } from "../../src/store";
import { fixture, loadDoc, pageTexts as pageTextsOf } from "./helpers";

const refs = (doc: SourceDoc): PageRef[] => doc.sizes.map((_, index) => ({ id: `${doc.id}-p${index}`, docId: doc.id, index, rotation: 0 }));

async function commentsOf(bytes: Uint8Array) {
  const doc = await loadDoc(bytes, "x.pdf");
  const lib = await doc.lib;
  return doc.sizes.flatMap((s, i) => readComments(lib, doc.id, i, s.rotate));
}

describe("fechas de los PDF", () => {
  it("lee las fechas con su zona horaria", () => {
    expect(parsePdfDate("D:20261210093000-05'00'")).toBe("2026-12-10T14:30:00.000Z");
    expect(parsePdfDate("D:20261210093000Z")).toBe("2026-12-10T09:30:00.000Z");
    expect(parsePdfDate("D:20261210")).toBe("2026-12-10T00:00:00.000Z");
    expect(parsePdfDate("20261210093000+01'30")).toBe("2026-12-10T08:00:00.000Z");
    expect(parsePdfDate("ayer")).toBe("");
  });
});

describe("comentarios del archivo", () => {
  it("cada comentario con sus respuestas y su estado; las respuestas no son comentarios aparte", async () => {
    const list = await commentsOf(fixture("revision.pdf"));
    expect(list.map((c) => [c.subtype, c.author, c.index])).toEqual([
      ["Text", "Marta Ruiz", 0],
      ["Highlight", "Marta Ruiz", 0],
      ["Square", "Luis Paz", 1],
    ]);
    const note = list[0];
    expect(note.text).toContain("12 %");
    expect(note.drawn).toBe(false);
    expect(note.thread.replies).toEqual([
      { id: `${note.key}>${note.thread.replies![0].id.split(">")[1]}`, author: "Jorge Salas", date: "2026-12-11T15:00:00.000Z", text: "Sobre el trimestre anterior. Lo aclaro en el texto." },
    ]);
    expect(note.thread.review).toEqual({ state: "accepted", author: "Jorge Salas", date: "2026-12-11T15:05:00.000Z" });
    expect(reviewText(note.thread.review!)).toBe("Aceptado por Jorge Salas");
    // In page space: the note sits near the top right of page 1.
    expect(note.box.x).toBeCloseTo(420);
    expect(note.box.y).toBeCloseTo(842 - 760);
    expect(list[2].color).toBe("#d91a1a");
  });

  it("lo agregado aquí se suma a lo del archivo", () => {
    const file = { replies: [{ id: "a", author: "X", date: "1", text: "uno" }], review: { state: "accepted" as const, author: "X", date: "1" } };
    const t = joinThreads(file, { replies: [{ id: "b", author: "Y", date: "2", text: "dos" }], checked: true });
    expect(t.replies!.map((r) => r.text)).toEqual(["uno", "dos"]);
    expect(t.review!.state).toBe("accepted");
    expect(t.checked).toBe(true);
    expect(passes(t, "accepted")).toBe(true);
    expect(passes(t, "open")).toBe(false);
    expect(passes(t, "checked")).toBe(true);
  });

  it("la lista va en el orden de las páginas, también tras reordenarlas", async () => {
    const doc = await loadDoc(fixture("revision.pdf"), "revision.pdf");
    const lib = await doc.lib;
    const file = doc.sizes.flatMap((s, i) => readComments(lib, doc.id, i, s.rotate));
    const pages = refs(doc).reverse();
    const note: NoteAnn = { id: "n1", pageId: pages[1].id, kind: "note", x: 10, y: 10, text: "mía", color: "#f5c542", author: "Ana", date: "2026-12-20T10:00:00Z" };
    const items = commentItems([note], pages, file);
    expect(items.map((i) => (i.from === "own" ? "mía" : i.comment.subtype))).toEqual(["Square", "mía", "Text", "Highlight"]);
    expect(threadOf(items[2], { [file[0].key]: { checked: true } }).checked).toBe(true);
  });
});

describe("respuestas y estados en el PDF descargado", () => {
  it("lo respondido a los comentarios del archivo, y a las notas y resaltados de Pliego, se lee igual al volver a abrirlo", async () => {
    const doc = await loadDoc(fixture("revision.pdf"), "revision.pdf");
    const lib = await doc.lib;
    const file = doc.sizes.flatMap((s, i) => readComments(lib, doc.id, i, s.rotate));
    const pages = refs(doc);
    const note: NoteAnn = {
      id: "n1",
      pageId: pages[0].id,
      kind: "note",
      x: 100,
      y: 300,
      text: "¿Y el oeste?",
      color: "#f5c542",
      author: "Ana Pérez",
      date: "2026-12-20T10:00:00.000Z",
      replies: [{ id: "r1", author: "Luis Paz", date: "2026-12-21T10:00:00.000Z", text: "Lo agrego mañana." }],
      review: { state: "rejected", author: "Ana Pérez", date: "2026-12-21T11:00:00.000Z" },
    };
    const mark: MarkerAnn = {
      id: "m1",
      pageId: pages[0].id,
      kind: "highlight",
      x: 60,
      y: 120,
      w: 200,
      h: 14,
      rects: [{ x: 60, y: 120, w: 200, h: 14 }],
      text: "El margen bruto",
      color: "#ffe14d",
      replies: [{ id: "r2", author: "Ana Pérez", date: "2026-12-21T12:00:00.000Z", text: "Revisar con contabilidad." }],
      checked: true,
    };
    const threads = {
      [file[0].key]: { replies: [{ id: "r3", author: "Ana Pérez", date: "2026-12-22T09:00:00.000Z", text: "Gracias, ya está." }], review: { state: "completed" as const, author: "Ana Pérez", date: "2026-12-22T09:01:00.000Z" } },
      [file[2].key]: { checked: true },
    };
    const anns: Ann[] = [note, mark];
    const { bytes } = await buildPdf(pages, { [doc.id]: doc }, anns, { fields: {}, flatten: false }, { settings: { ...EMPTY_SETTINGS, threads }, author: "Ana Pérez" });
    const back = await commentsOf(bytes);
    const by = (t: string) => back.find((c) => c.text === t)!;
    // The file's note: its old answer and the new one, and the newest status.
    const old = back.find((c) => c.subtype === "Text" && c.author === "Marta Ruiz")!;
    expect(old.thread.replies!.map((r) => r.text)).toEqual(["Sobre el trimestre anterior. Lo aclaro en el texto.", "Gracias, ya está."]);
    expect(old.thread.review).toMatchObject({ state: "completed", author: "Ana Pérez" });
    expect(back.find((c) => c.subtype === "Square")!.thread.checked).toBe(true);
    // Pliego's note.
    const mine = by("¿Y el oeste?");
    expect(mine.author).toBe("Ana Pérez");
    expect(mine.thread.replies!.map((r) => [r.author, r.text])).toEqual([["Luis Paz", "Lo agrego mañana."]]);
    expect(mine.thread.review!.state).toBe("rejected");
    // Pliego's highlight: a comment of its own now, over the same words, with its answer and check mark.
    const hl = by("El margen bruto");
    expect(hl.subtype).toBe("Highlight");
    expect(hl.box.x).toBeCloseTo(60);
    expect(hl.box.y).toBeCloseTo(120);
    expect(hl.thread.replies![0].text).toBe("Revisar con contabilidad.");
    expect(hl.thread.checked).toBe(true);
    // No more comments than before: answers and status marks hang under theirs.
    expect(back).toHaveLength(5);
    // Pdf.js reads every one; the answers point at their comment.
    const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
    const annots = await (await pdf.getPage(1)).getAnnotations();
    const replies = annots.filter((a) => a.inReplyTo);
    expect(replies.length).toBeGreaterThanOrEqual(6);
    for (const r of replies) expect(annots.some((a) => a.id === r.inReplyTo)).toBe(true);
    await pdf.loadingTask.destroy();
  });

  it("al aplanar no quedan respuestas sueltas", async () => {
    const doc = await loadDoc(fixture("revision.pdf"), "revision.pdf");
    const lib = await doc.lib;
    const file = doc.sizes.flatMap((s, i) => readComments(lib, doc.id, i, s.rotate));
    const threads = { [file[0].key]: { replies: [{ id: "r3", author: "A", date: "2026-12-22T09:00:00.000Z", text: "ok" }] } };
    const { bytes } = await buildPdf(refs(doc), { [doc.id]: doc }, [], { fields: {}, flatten: false }, { settings: { ...EMPTY_SETTINGS, threads, flattenAnnots: true } });
    expect(await commentsOf(bytes)).toEqual([]);
  });
});

describe("comentarios en XFDF", () => {
  const anns = (pageId: string): Ann[] => [
    { id: "n1", pageId, kind: "note", x: 100, y: 120, text: "Revisar cifra", color: "#f5c400", author: "Ana", date: "2026-12-20T10:00:00.000Z", replies: [{ id: "r1", author: "Luis", date: "2026-12-20T11:00:00.000Z", text: "Hecho" }], review: { state: "accepted", author: "Ana", date: "2026-12-20T12:00:00.000Z" } },
    { id: "h1", pageId, kind: "highlight", x: 60, y: 200, w: 180, h: 14, rects: [{ x: 60, y: 200, w: 180, h: 14 }], text: "margen bruto", color: "#ffe14d", checked: true },
    { id: "s1", pageId, kind: "strike", x: 60, y: 230, w: 90, h: 12, rects: [{ x: 60, y: 230, w: 90, h: 12 }], color: "#c62828" },
    { id: "q1", pageId, kind: "rect", x: 50, y: 300, w: 120, h: 60, color: "#1d4ed8", width: 2, fill: false },
    { id: "e1", pageId, kind: "ellipse", x: 200, y: 300, w: 80, h: 40, color: "#2e7d32", width: 0, fill: true },
    { id: "a1", pageId, kind: "arrow", x1: 300, y1: 400, x2: 380, y2: 460, color: "#c62828", width: 2 },
    { id: "i1", pageId, kind: "ink", paths: [[[50, 500], [60, 510], [75, 505]]], color: "#1f1f1f", width: 1.5 },
    { id: "p1", pageId, kind: "cloud", points: [[300, 520], [380, 520], [360, 580]], color: "#c62828", width: 1.5, fill: false },
    { id: "l1", pageId, kind: "polyline", points: [[50, 600], [100, 640], [150, 610]], color: "#1d4ed8", width: 1, fill: false },
    { id: "t1", pageId, kind: "text", x: 300, y: 650, w: 160, text: "Ver anexo", font: "sans", size: 12, bold: true, italic: false, color: "#1d4ed8" },
    { id: "c1", pageId, kind: "callout", x: 380, y: 700, w: 120, h: 30, tip: [300, 760], text: "Falta firma", size: 11, color: "#c62828" },
    { id: "st", pageId, kind: "stamp", x: 400, y: 60, w: 140, h: 44, label: "Aprobado", color: "#2e7d32", date: "20/12/2026" },
  ];

  for (const file of ["revision.pdf", "rotado.pdf"]) {
    it(`cada comentario de Pliego sale y vuelve igual (${file})`, async () => {
      const doc = await loadDoc(fixture(file), file);
      const pages = refs(doc);
      const mine = anns(pages[0].id);
      const out = await writeXfdf({ file, pages, docs: { [doc.id]: doc }, anns: mine, fileComments: [], author: "Ana" });
      expect(out.count).toBe(mine.length);
      // Into a fresh copy of the same pages: all of it comes back, in the same place.
      const fresh = await loadDoc(fixture(file), file);
      const fp = refs(fresh);
      let n = 0;
      const got = importXfdf(readXfdf(out.text), await pageSpaces(fp, { [fresh.id]: fresh }), { anns: [], fileComments: [], docName: () => file }, (p) => `${p}${++n}`);
      expect(got.skipped).toBe(0);
      expect(got.anns.map((a) => a.kind)).toEqual(mine.map((a) => a.kind));
      for (const [i, b] of got.anns.entries()) {
        const a = mine[i];
        expect(b.pageId).toBe(fp[0].id);
        expect(b.id).toBe(a.id);
        const near = (x: number, y: number) => expect(Math.abs(x - y), `${a.kind} ${x} ${y}`).toBeLessThan(0.02);
        if ("x" in a && "x" in b && a.kind !== "text") {
          near(b.x, a.x);
          near(b.y, a.y);
        }
        if ("w" in a && "w" in b && a.kind !== "text" && a.kind !== "stamp") near(b.w as number, a.w as number);
        const pairs: Array<[number, number]> = [];
        if (a.kind === "arrow" && b.kind === "arrow") pairs.push([b.x1, a.x1], [b.y1, a.y1], [b.x2, a.x2], [b.y2, a.y2]);
        if (a.kind === "ink" && b.kind === "ink") a.paths[0].forEach((p, j) => pairs.push([b.paths[0][j][0], p[0]], [b.paths[0][j][1], p[1]]));
        if ("points" in a && "points" in b) a.points.forEach((p, j) => pairs.push([b.points[j][0], p[0]], [b.points[j][1], p[1]]));
        if (a.kind === "callout" && b.kind === "callout") {
          pairs.push([b.tip[0], a.tip[0]], [b.tip[1], a.tip[1]], [b.w, a.w]);
          expect([b.text, b.size]).toEqual([a.text, a.size]);
        }
        for (const [x, y] of pairs) near(x, y);
        if ("color" in a && "color" in b) expect(b.color).toBe(a.color);
      }
      const [note, hl, , , ell, , , cloud, , txt, , stamp] = got.anns;
      expect(note).toMatchObject({ text: "Revisar cifra", author: "Ana", date: "2026-12-20T10:00:00.000Z", review: { state: "accepted", author: "Ana" } });
      expect(note.replies!.map((r) => [r.author, r.text])).toEqual([["Luis", "Hecho"]]);
      expect(hl).toMatchObject({ comment: { text: "margen bruto" }, checked: true });
      expect(ell).toMatchObject({ fill: true });
      expect(cloud.kind).toBe("cloud");
      expect(txt).toMatchObject({ text: "Ver anexo", size: 12, bold: true, color: "#1d4ed8" });
      expect(stamp).toMatchObject({ label: "Aprobado" });

      // Imported again over itself: nothing twice.
      const again = importXfdf(readXfdf(out.text), await pageSpaces(fp, { [fresh.id]: fresh }), { anns: got.anns, fileComments: [], docName: () => file }, (p) => `${p}${++n}`);
      expect(again).toMatchObject({ anns: [], updated: [], known: mine.length, skipped: 0 });
    });
  }

  it("los comentarios del archivo salen con su conversación; al volver, solo se suma lo nuevo", async () => {
    const doc = await loadDoc(fixture("revision.pdf"), "revision.pdf");
    const lib = await doc.lib;
    const file = doc.sizes.flatMap((s, i) => readComments(lib, doc.id, i, s.rotate));
    const pages = refs(doc);
    const added = { [file[0].key]: { replies: [{ id: "r9", author: "Ana", date: "2026-12-22T09:00:00.000Z", text: "Corregido en la versión 2." }] } };
    const out = await writeXfdf({ file: "revision.pdf", pages, docs: { [doc.id]: doc }, anns: [], fileComments: file, added, author: "Ana" });
    expect(out.count).toBe(3);
    const list = readXfdf(out.text);
    expect(list.map((a) => a.tag)).toEqual(["text", "text", "text", "text", "highlight", "square"]);
    const note = list[0];
    expect(note.attrs).toMatchObject({ name: "nota-marta", title: "Marta Ruiz", page: "0", rect: "420,740,440,760", icon: "Comment" });
    expect(list.filter((a) => a.attrs.inreplyto === "nota-marta").map((a) => a.attrs.state ?? a.attrs.title)).toEqual(["Jorge Salas", "Ana", "Accepted"]);
    expect(list[4].attrs.coords?.split(",")).toHaveLength(8);
    expect(list[5].attrs).toMatchObject({ page: "1", color: "#d91a1a", width: "2" });

    // In a copy of the file with nothing added: the answer comes in, the comments are not repeated.
    const spaces = await pageSpaces(pages, { [doc.id]: doc });
    const got = importXfdf(list, spaces, { anns: [], fileComments: file, docName: () => "revision.pdf" }, (p) => `${p}1`);
    expect(got).toMatchObject({ anns: [], known: 3, skipped: 0 });
    expect(Object.keys(got.threads)).toEqual([file[0].key]);
    expect(got.threads[file[0].key].replies!.map((r) => r.text)).toEqual(["Corregido en la versión 2."]);
    // With it already added, nothing changes.
    expect(importXfdf(list, spaces, { anns: [], fileComments: file, added, docName: () => "revision.pdf" }, (p) => `${p}1`).threads).toEqual({});
  });

  it("lee el XFDF que escriben otros programas", async () => {
    const doc = await loadDoc(fixture("revision.pdf"), "revision.pdf");
    const pages = refs(doc);
    const text = `<?xml version="1.0" encoding="UTF-8" ?>
<xfdf xmlns="http://ns.adobe.com/xfdf/" xml:space="preserve">
<annots>
<text color="#FFFF00" creationdate="D:20261201100000-03'00'" flags="print,nozoom,norotate" date="D:20261201100000-03'00'" name="a1b2" icon="Comment" page="1" rect="100,700,120,720" subject="Nota adhesiva" title="Pedro">
<contents-richtext><body xmlns="http://www.w3.org/1999/xhtml"><p dir="ltr">Primera línea</p><p dir="ltr">y otra &amp; más</p></body></contents-richtext>
<popup flags="print,nozoom,norotate" page="1" rect="120,600,300,720" open="no"/>
</text>
<text inreplyto="a1b2" replyType="reply" name="c3" page="1" rect="100,700,120,720" title="Sofía" date="D:20261202100000Z"><contents>De acuerdo</contents></text>
<text inreplyto="c3" replyType="reply" name="c4" page="1" rect="100,700,120,720" title="Pedro" date="D:20261203100000Z"><contents>Gracias</contents></text>
<text inreplyto="a1b2" state="Rejected" statemodel="Review" name="s1" page="1" rect="100,700,120,720" title="Sofía" date="D:20261202110000Z" flags="hidden,print,nozoom,norotate"/>
<text inreplyto="a1b2" state="Completed" statemodel="Review" name="s2" page="1" rect="100,700,120,720" title="Pedro" date="D:20261204110000Z" flags="hidden,print,nozoom,norotate"/>
<freetext page="0" rect="200,500,400,540" name="ft" title="Pedro"><contents>Aclarar</contents><defaultappearance>0 0 1 rg /Helv 14 Tf</defaultappearance></freetext>
<stamp page="0" rect="300,100,450,150" name="sp" icon="NotApproved" color="#FF0000" title="Pedro"/>
<caret page="0" rect="10,10,20,20" name="cr"/>
<sound page="0" rect="10,10,20,20" name="so"/>
<square page="7" rect="10,10,20,20" name="lost"/>
</annots>
<f href="revision.pdf"/>
</xfdf>`;
    const got = importXfdf(readXfdf(text), await pageSpaces(pages, { [doc.id]: doc }), { anns: [], fileComments: [], docName: () => "x" }, (p) => `${p}1`);
    expect(got.skipped).toBe(3);
    const [note, ft, stamp] = got.anns;
    expect(note).toMatchObject({ kind: "note", pageId: pages[1].id, x: 100, y: 842 - 720, author: "Pedro", color: "#ffff00", text: "Primera línea\ny otra & más", date: "2026-12-01T13:00:00.000Z" });
    expect(note.replies!.map((r) => r.text)).toEqual(["De acuerdo", "Gracias"]);
    expect(note.review).toMatchObject({ state: "completed", author: "Pedro" });
    expect(ft).toMatchObject({ kind: "text", x: 200, y: 842 - 540, w: 200, size: 14, color: "#0000ff", text: "Aclarar" });
    expect(stamp).toMatchObject({ kind: "stamp", label: "Rechazado", color: "#ff0000" });
  });

  it("dice qué no es XFDF", () => {
    expect(() => readXfdf("<html><body>hola</body></html>")).toThrow("No es un archivo XFDF.");
    expect(readXfdf('<xfdf xmlns="http://ns.adobe.com/xfdf/"><fields/></xfdf>')).toEqual([]);
  });
});

describe("figuras con comentario", () => {
  it("un rectángulo traído con palabras se lista, y en el PDF descargado sigue siendo un comentario", async () => {
    const doc = await loadDoc(fixture("revision.pdf"), "revision.pdf");
    const pages = refs(doc);
    const text = `<xfdf xmlns="http://ns.adobe.com/xfdf/"><annots>
<square page="0" rect="100,400,300,500" name="sq" title="Luis" date="D:20261201100000Z" color="#0000FF" width="2"><contents>Revisar este bloque</contents></square>
<text inreplyto="sq" name="r" page="0" rect="100,400,300,500" title="Ana" date="D:20261202100000Z"><contents>Listo</contents></text>
</annots></xfdf>`;
    const got = importXfdf(readXfdf(text), await pageSpaces(pages, { [doc.id]: doc }), { anns: [], fileComments: [], docName: () => "x" }, (p) => `${p}1`);
    const [sq] = got.anns;
    expect(sq).toMatchObject({ kind: "rect", x: 100, y: 342, w: 200, h: 100, color: "#0000ff", comment: { text: "Revisar este bloque", author: "Luis" } });
    expect(commentItems(got.anns, pages)).toHaveLength(1);
    const { bytes } = await buildPdf(pages, { [doc.id]: doc }, got.anns, { fields: {}, flatten: false }, { settings: EMPTY_SETTINGS });
    const back = (await commentsOf(bytes)).find((c) => c.text === "Revisar este bloque")!;
    expect(back).toMatchObject({ subtype: "Square", author: "Luis", date: "2026-12-01T10:00:00.000Z" });
    expect(back.box.x).toBeCloseTo(100, 0);
    expect(back.thread.replies!.map((r) => r.text)).toEqual(["Listo"]);
  });
});

describe("resumen de comentarios", () => {
  async function summaryOf(name: string, mode: "pages" | "list", onlyCommented = true, more: (pages: PageRef[]) => Ann[] = () => []) {
    const doc = await loadDoc(fixture(name), name);
    const lib = await doc.lib;
    const file = doc.sizes.flatMap((s, i) => readComments(lib, doc.id, i, s.rotate));
    const pages = refs(doc);
    const extra = more(pages);
    const items = commentItems(extra, pages, file);
    const { bytes } = await buildPdf(pages, { [doc.id]: doc }, extra, { fields: {}, flatten: true }, { settings: { ...EMPTY_SETTINGS, flattenAnnots: true } });
    const out = await buildSummary({
      title: name.replace(/\.pdf$/, ""),
      built: bytes,
      mode,
      onlyCommented,
      pages: pages.map((p, i) => ({ number: i + 1, entries: items.filter((c) => c.page === i).map((c) => summaryEntry(c, undefined)), source: { doc: lib, index: p.index, rotate: doc.sizes[p.index].rotate } })),
    });
    return out;
  }

  it("cada página con sus comentarios, sus respuestas y su estado", async () => {
    const out = await summaryOf("revision.pdf", "pages");
    const texts = await pageTextsOf(out);
    expect(texts).toHaveLength(2);
    expect(texts[0]).toContain("Comentarios de revision");
    expect(texts[0]).toContain("Página 1");
    expect(texts[0]).toContain("Marta Ruiz");
    expect(texts[0]).toContain("¿El 12 % es sobre el mismo trimestre o sobre el anterior?");
    expect(texts[0]).toContain("Aceptado por Jorge Salas");
    expect(texts[0]).toContain("Respuesta de Jorge Salas");
    // The page itself is in it too.
    expect(texts[0]).toContain("Informe trimestral de ventas");
    expect(texts[1]).toContain("Faltan las cifras del oeste.");
    expect(texts[1]).toContain("Hoja 2 de 2");
    const pdf = await PDFDocument.load(out);
    expect(pdf.getTitle()).toBe("Comentarios de revision");
    expect(pdf.getPage(0).getSize()).toEqual({ width: 841.89, height: 595.28 });
  });

  it("solo la lista, y lo que no cabe sigue en otra hoja", async () => {
    const many = (pages: PageRef[]): Ann[] => Array.from({ length: 40 }, (_, i) => ({ id: `n${i}`, pageId: pages[0].id, kind: "note", x: 50, y: 100 + i * 10, text: `Comentario número ${i + 1} con un texto bastante largo para ocupar más de una línea en la lista del resumen`, color: "#2f80ed", author: "Ana", date: "2026-12-20T10:00:00.000Z" }));
    const out = await summaryOf("revision.pdf", "list", true, many);
    const texts = await pageTextsOf(out);
    expect(texts.length).toBeGreaterThan(2);
    expect(texts[0]).toContain("Página 1");
    expect(texts[1]).toContain("Página 1 (continuación)");
    expect(texts.join(" ")).toContain("Comentario número 40");
    expect(texts.at(-1)).toContain("Faltan las cifras del oeste.");
    expect((await PDFDocument.load(out)).getPage(0).getSize()).toEqual({ width: 595.28, height: 841.89 });
  });

  it("sin comentarios lo dice; con todas las páginas, también las que no tienen", async () => {
    expect((await pageTextsOf(await summaryOf("anexo.pdf", "pages")))[0]).toContain("Este documento no tiene comentarios.");
    const all = await pageTextsOf(await summaryOf("anexo.pdf", "pages", false));
    expect(all).toHaveLength(3);
    expect(all[2]).toContain("Sin comentarios en esta página.");
  });
});

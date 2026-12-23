/**
 * What a document needs to be read with a screen reader, and which of it Pliego puts right on download.
 * The check runs on the document as it downloads, so what Pliego adds (stamps, pictures, fields) is in it.
 */
import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNumber, PDFString, type PDFDocument } from "pdf-lib";
import { readPieces } from "./tag";

/** A picture of the document: where it first appears, and how many times. */
export type Figure = { key: string; page: number; bbox: number[]; count: number };

export type AccessFacts = {
  pages: number;
  title: string;
  lang: string;
  /** The file was tagged already: its tags are rebuilt, the way the pages now are. */
  tagged: boolean;
  figures: Figure[];
  /** Pages (from 0) without text of their own: pictures of text, as scans are. */
  textless: number[];
  fields: number;
  fieldsUnnamed: number;
  links: number;
  linksUnnamed: number;
  annots: number;
  bookmarks: number;
};

const textOf = (o: unknown) => (o instanceof PDFString || o instanceof PDFHexString ? o.decodeText().trim() : "");

/** Reads what the check needs from a built (not yet tagged) document. */
export function inspectAccess(doc: PDFDocument): AccessFacts {
  const facts: AccessFacts = {
    pages: doc.getPageCount(),
    title: (doc.getTitle() ?? "").trim(),
    lang: textOf(doc.catalog.lookup(PDFName.of("Lang"))),
    tagged: doc.catalog.has(PDFName.of("StructTreeRoot")),
    figures: [],
    textless: [],
    fields: 0,
    fieldsUnnamed: 0,
    links: 0,
    linksUnnamed: 0,
    annots: 0,
    bookmarks: 0,
  };
  const byKey = new Map<string, Figure>();
  doc.getPages().forEach((page, i) => {
    const pieces = readPieces(page);
    const hasText = pieces.some((p) => (p.t === "text" && !p.artifact && p.runs.length > 0) || (p.t === "form" && !p.artifact && p.text));
    if (!hasText) facts.textless.push(i);
    // A page that is one picture with its text recognized over it reads as text: the picture is its background.
    const scanned = pieces.some((p) => p.t === "text" && p.runs.some((r) => r.render === 3));
    for (const p of pieces) {
      if (p.t !== "image" || p.artifact || (scanned && p.full)) continue;
      const seen = byKey.get(p.key);
      if (seen) seen.count++;
      else byKey.set(p.key, { key: p.key, page: i, bbox: p.bbox, count: 1 });
    }
    const annots = page.node.lookup(PDFName.of("Annots"));
    if (!(annots instanceof PDFArray)) return;
    for (let k = 0; k < annots.size(); k++) {
      const a = annots.lookup(k);
      if (!(a instanceof PDFDict)) continue;
      const sub = a.lookup(PDFName.of("Subtype"));
      const f = a.lookup(PDFName.of("F"));
      if (sub === PDFName.of("Popup") || (f instanceof PDFNumber && f.asNumber() & 2)) continue;
      if (sub === PDFName.of("Link")) {
        facts.links++;
        if (!textOf(a.lookup(PDFName.of("Contents")))) facts.linksUnnamed++;
      } else if (sub === PDFName.of("Widget")) {
        facts.fields++;
        let field: PDFDict | null = a;
        let named = false;
        for (let d = 0; field && d < 10 && !named; d++) {
          named = !!textOf(field.lookup(PDFName.of("TU")));
          const parent: unknown = field.lookup(PDFName.of("Parent"));
          field = parent instanceof PDFDict ? parent : null;
        }
        if (!named) facts.fieldsUnnamed++;
      } else facts.annots++;
    }
  });
  facts.figures = [...byKey.values()];
  const outlines = doc.catalog.lookup(PDFName.of("Outlines"));
  if (outlines instanceof PDFDict) {
    const count = outlines.lookup(PDFName.of("Count"));
    facts.bookmarks = count instanceof PDFNumber ? Math.abs(count.asNumber()) : outlines.has(PDFName.of("First")) ? 1 : 0;
  }
  return facts;
}

/** What the user chose in the check. */
export type AccessChoice = {
  tag: boolean;
  title: string;
  lang: string;
  /** Descriptions by picture key; null: it only decorates. */
  alts: Record<string, string | null>;
};

export type CheckState = "ok" | "auto" | "todo" | "tip";
export type Check = { id: string; label: string; state: CheckState; detail: string };

const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);
const pageList = (pages: number[]) => {
  const n = pages.map((p) => p + 1);
  const shown = n.slice(0, 6).join(", ");
  return n.length > 6 ? `${shown} y ${n.length - 6} más` : shown;
};

/** Long documents need bookmarks to be found one's way around in. */
export const BOOKMARKS_FROM = 10;

/** Each point of the check, as it stands with what was chosen. */
export function accessChecks(f: AccessFacts, c: AccessChoice): Check[] {
  const out: Check[] = [];
  out.push(
    c.title.trim()
      ? { id: "title", label: "Título", state: "ok", detail: "El lector lo dice al abrir el archivo y se ve en la barra de la ventana." }
      : { id: "title", label: "Título", state: "todo", detail: "Escribe un título: sin él, el lector solo dice el nombre del archivo." },
  );
  out.push(
    c.lang
      ? { id: "lang", label: "Idioma", state: c.tag || f.lang === c.lang ? "ok" : "auto", detail: "El lector pronuncia el texto en ese idioma." }
      : { id: "lang", label: "Idioma", state: "todo", detail: "Elige el idioma del texto." },
  );
  out.push(
    c.tag
      ? {
          id: "tags",
          label: "Orden de lectura",
          state: "auto",
          detail: f.tagged
            ? "Pliego vuelve a marcar párrafos, títulos e imágenes al descargar, como están ahora las páginas."
            : "Pliego marca párrafos, títulos e imágenes al descargar; lo que solo decora se salta.",
        }
      : { id: "tags", label: "Orden de lectura", state: "todo", detail: "Sin etiquetas, el lector no sabe qué es un párrafo, un título o una imagen." },
  );
  if (f.figures.length) {
    const missing = f.figures.filter((g) => c.alts[g.key] === undefined || (c.alts[g.key] !== null && !c.alts[g.key]!.trim())).length;
    out.push(
      missing
        ? { id: "alt", label: "Imágenes", state: "todo", detail: `${plural(missing, "imagen sin describir", "imágenes sin describir")}: di qué muestran o márcalas como decoración.` }
        : { id: "alt", label: "Imágenes", state: "ok", detail: f.figures.length === 1 ? "La imagen tiene descripción o es decoración." : "Todas las imágenes tienen descripción o son decoración." },
    );
  }
  out.push(
    f.textless.length
      ? {
          id: "text",
          label: "Texto",
          state: "todo",
          detail:
            f.textless.length === f.pages
              ? "Las páginas son imágenes de texto: reconoce el texto para que se pueda leer."
              : `${f.textless.length === 1 ? "La página" : "Las páginas"} ${pageList(f.textless)} ${f.textless.length === 1 ? "es una imagen" : "son imágenes"} de texto: reconoce el texto para que se pueda leer.`,
        }
      : { id: "text", label: "Texto", state: "ok", detail: "Todas las páginas tienen texto que se puede leer y copiar." },
  );
  if (f.fields)
    out.push(
      f.fieldsUnnamed && c.tag
        ? { id: "fields", label: "Campos", state: "auto", detail: `${plural(f.fieldsUnnamed, "campo sin descripción recibe", "campos sin descripción reciben")} la de su nombre. Tab los recorre en orden de lectura.` }
        : f.fieldsUnnamed
          ? { id: "fields", label: "Campos", state: "todo", detail: `${plural(f.fieldsUnnamed, "campo no tiene", "campos no tienen")} descripción para el lector.` }
          : { id: "fields", label: "Campos", state: "ok", detail: "Cada campo tiene descripción." },
    );
  if (f.links)
    out.push(
      f.linksUnnamed && c.tag
        ? { id: "links", label: "Enlaces", state: "auto", detail: `${plural(f.linksUnnamed, "enlace recibe", "enlaces reciben")} una descripción: a dónde lleva.` }
        : f.linksUnnamed
          ? { id: "links", label: "Enlaces", state: "todo", detail: `${plural(f.linksUnnamed, "enlace no dice", "enlaces no dicen")} a dónde lleva.` }
          : { id: "links", label: "Enlaces", state: "ok", detail: "Cada enlace dice a dónde lleva." },
    );
  if (f.pages >= BOOKMARKS_FROM)
    out.push(
      f.bookmarks
        ? { id: "bookmarks", label: "Marcadores", state: "ok", detail: "Se puede ir a cada parte desde los marcadores." }
        : { id: "bookmarks", label: "Marcadores", state: "tip", detail: `Con ${f.pages} páginas, conviene agregar marcadores en el panel Marcadores para ir a cada parte.` },
    );
  return out;
}

/** Whether nothing is left for the user to do. */
export const allDone = (checks: Check[]) => checks.every((c) => c.state !== "todo");

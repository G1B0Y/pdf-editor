import { useEffect, useMemo, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { Dialog } from "../components/Overlays";
import { openPdf } from "../lib/pdf";
import { parseRanges } from "../pages/split";
import { drawPage, likelyPaper, PAPERS, printPages, type Paper, type PrintedPage, type PrintScale } from "./print";

const PAPER_KEY = "pliego.paper";
const rememberedPaper = (): Paper => {
  const v = localStorage.getItem(PAPER_KEY);
  return v && v in PAPERS ? (v as Paper) : likelyPaper(navigator.language);
};

type Which = "all" | "current" | "selected" | "range";

/** How many pages the preview shows; the rest are counted. */
const PREVIEW = 12;
const PRINT_DPI = 200;

/**
 * Prints the document from Pliego: which pages, with or without the annotations, fitted to the
 * sheet or at their real size, with a preview of exactly what goes to the printer.
 */
export function PrintDialog({
  open,
  total,
  current,
  selected,
  markupCount,
  build,
  onPrinted,
  onError,
  onClose,
}: {
  open: boolean;
  total: number;
  /** The page being read, from 0. */
  current: number;
  /** Pages chosen in the page sorter, in order, from 0. */
  selected: number[];
  /** Annotations there are, Pliego's and the file's own (null while counting). */
  markupCount: number | null;
  /** The pages as they would print: positions from 0, with or without the annotations. */
  build: (indices: number[], markup: boolean) => Promise<Uint8Array>;
  onPrinted: (pages: number) => void;
  onError: (err: unknown) => void;
  onClose: () => void;
}) {
  const [which, setWhich] = useState<Which>("all");
  const [range, setRange] = useState("");
  const [markup, setMarkup] = useState(true);
  const [scale, setScale] = useState<PrintScale>("fit");
  const [paper, setPaper] = useState<Paper>(rememberedPaper);
  const [preview, setPreview] = useState<{ urls: string[]; count: number } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const proxy = useRef<{ key: string; doc: PDFDocumentProxy } | null>(null);
  /** The pictures on show: let go of when the next preview replaces them, or on closing. */
  const shown = useRef<string[]>([]);

  useEffect(() => {
    if (!open) return;
    setWhich(selected.length > 1 ? "selected" : "all");
    setRange("");
    setBusy(null);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = useMemo((): { indices: number[] } | { error: string } => {
    if (which === "all") return { indices: Array.from({ length: total }, (_, i) => i) };
    if (which === "current") return { indices: [Math.min(current, total - 1)] };
    if (which === "selected") return { indices: selected };
    const parsed = parseRanges(range, total);
    if ("error" in parsed) return { error: range.trim() ? parsed.error : "Escribe qué páginas, por ejemplo 1-3, 5." };
    return { indices: parsed.parts.flatMap((p) => Array.from({ length: p.to - p.from + 1 }, (_, i) => p.from + i)) };
  }, [which, range, total, current, selected]);

  const key = "indices" in pick ? `${pick.indices.join(",")}|${markup}` : "";

  // The preview follows the choices, a moment after they settle.
  useEffect(() => {
    if (!open || !key || !("indices" in pick)) return;
    let stale = false;
    const urls: string[] = [];
    const timer = setTimeout(async () => {
      try {
        const bytes = await build(pick.indices, markup);
        if (stale) return;
        const { proxy: doc } = await openPdf(bytes);
        if (stale) {
          void doc.loadingTask.destroy();
          return;
        }
        void proxy.current?.doc.loadingTask.destroy();
        proxy.current = { key, doc };
        for (let i = 0; i < Math.min(PREVIEW, doc.numPages); i++) {
          const p = await drawPage(doc, i, 30, "image/png");
          if (stale) {
            URL.revokeObjectURL(p.url);
            return;
          }
          urls.push(p.url);
          if (shown.current !== urls) {
            for (const u of shown.current) URL.revokeObjectURL(u);
            shown.current = urls;
          }
          setPreview({ urls: [...urls], count: doc.numPages });
        }
      } catch (err) {
        if (!stale) onError(err);
      }
    }, 250);
    return () => {
      stale = true;
      clearTimeout(timer);
      if (shown.current !== urls) for (const u of urls) URL.revokeObjectURL(u);
    };
  }, [open, key]); // eslint-disable-line react-hooks/exhaustive-deps

  // Closing lets go of the prepared file.
  useEffect(() => {
    if (open) return;
    void proxy.current?.doc.loadingTask.destroy();
    proxy.current = null;
    for (const u of shown.current) URL.revokeObjectURL(u);
    shown.current = [];
    setPreview(null);
  }, [open]);

  const print = async () => {
    if (!("indices" in pick) || busy) return;
    const drawn: PrintedPage[] = [];
    try {
      setBusy("Preparando…");
      let doc = proxy.current?.key === key ? proxy.current.doc : null;
      if (!doc) {
        doc = (await openPdf(await build(pick.indices, markup))).proxy;
        void proxy.current?.doc.loadingTask.destroy();
        proxy.current = { key, doc };
      }
      for (let i = 0; i < doc.numPages; i++) {
        setBusy(doc.numPages > 1 ? `Preparando ${i + 1} de ${doc.numPages}…` : "Preparando…");
        drawn.push(await drawPage(doc, i, PRINT_DPI));
      }
      setBusy("Imprimiendo…");
      localStorage.setItem(PAPER_KEY, paper);
      await printPages(drawn, scale, paper);
      onPrinted(drawn.length);
    } catch (err) {
      for (const p of drawn) URL.revokeObjectURL(p.url);
      onError(err);
    } finally {
      setBusy(null);
    }
  };

  const count = "indices" in pick ? pick.indices.length : 0;
  const options: Array<{ value: Which; label: string; hidden?: boolean }> = [
    { value: "all", label: total === 1 ? "La página" : `Todas (${total})` },
    { value: "current", label: `Esta página (${Math.min(current, total - 1) + 1})`, hidden: total === 1 },
    { value: "selected", label: `Las elegidas (${selected.length})`, hidden: selected.length < 2 },
    { value: "range", label: "Estas…", hidden: total === 1 },
  ];

  return (
    <Dialog
      open={open}
      title="Imprimir"
      wide
      onClose={onClose}
      footer={
        <>
          <span className="f-left f-hint" aria-live="polite">
            {count ? (count === 1 ? "1 hoja" : `${count} hojas`) : ""}
          </span>
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary" onClick={() => void print()} disabled={!count || !!busy}>
            {busy ?? "Imprimir"}
          </button>
        </>
      }
    >
      <div className="print-layout">
        <div className="f-stack">
          <div className="f-field">
            <span className="f-label" id="print-pages">
              Páginas
            </span>
            <div className="f-chips" role="radiogroup" aria-labelledby="print-pages">
              {options
                .filter((o) => !o.hidden)
                .map((o) => (
                  <button key={o.value} type="button" role="radio" className="chip" aria-checked={which === o.value} onClick={() => setWhich(o.value)}>
                    {o.label}
                  </button>
                ))}
            </div>
            {which === "range" && (
              <input
                className="f-input"
                aria-label="Páginas que se imprimen"
                placeholder="1-3, 5"
                value={range}
                autoFocus
                onChange={(e) => setRange(e.target.value)}
                aria-invalid={"error" in pick && !!range.trim()}
                aria-describedby="print-range-hint"
              />
            )}
            {which === "range" && (
              <p id="print-range-hint" className={"error" in pick && range.trim() ? "f-error" : "f-hint"}>
                {"error" in pick ? pick.error : `${count === 1 ? "1 página" : `${count} páginas`}, en ese orden.`}
              </p>
            )}
          </div>
          <label className="f-check">
            <input type="checkbox" checked={markup} onChange={(e) => setMarkup(e.target.checked)} />
            <span>
              Anotaciones y notas
              <span className="f-check-hint">
                {markupCount === null
                  ? "Resaltados, formas, sellos y notas"
                  : markupCount
                    ? `Resaltados, formas, sellos y notas: ${markupCount === 1 ? "hay 1" : `hay ${markupCount}`}. Lo escrito en el formulario y el texto añadido se imprimen siempre.`
                    : "Ahora no hay ninguna. Lo escrito en el formulario y el texto añadido se imprimen siempre."}
              </span>
            </span>
          </label>
          <div className="f-field">
            <span className="f-label" id="print-scale">
              Tamaño
            </span>
            <div className="f-chips" role="radiogroup" aria-labelledby="print-scale">
              <button type="button" role="radio" className="chip" aria-checked={scale === "fit"} onClick={() => setScale("fit")}>
                Ajustar a la hoja
              </button>
              <button type="button" role="radio" className="chip" aria-checked={scale === "actual"} onClick={() => setScale("actual")}>
                Tamaño real
              </button>
            </div>
          </div>
          <div className="f-field">
            <span className="f-label" id="print-paper">
              Papel
            </span>
            <div className="f-chips" role="radiogroup" aria-labelledby="print-paper">
              {(Object.keys(PAPERS) as Paper[]).map((k) => (
                <button key={k} type="button" role="radio" className="chip" aria-checked={paper === k} onClick={() => setPaper(k)}>
                  {PAPERS[k].label}
                </button>
              ))}
            </div>
          </div>
          <p className="f-hint">Las páginas apaisadas salen en hojas apaisadas. La impresora y las copias se eligen en la ventana de impresión que se abre después.</p>
        </div>
        <div className="print-preview" aria-label="Vista previa" role="region">
          {preview && preview.urls.length && "indices" in pick ? (
            <ol className="print-thumbs">
              {preview.urls.map((u, i) => (
                <li key={u}>
                  <img src={u} alt={`Hoja ${i + 1}`} />
                  <span>{i + 1}</span>
                </li>
              ))}
              {preview.count > preview.urls.length && <li className="print-more">y {preview.count - preview.urls.length} más</li>}
            </ol>
          ) : (
            <p className="f-hint print-empty">{"error" in pick ? "Elige qué páginas se imprimen." : "Preparando la vista previa…"}</p>
          )}
        </div>
      </div>
    </Dialog>
  );
}

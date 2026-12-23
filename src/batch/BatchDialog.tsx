import { useId, useRef, useState, type DragEvent } from "react";
import { ArrowDown, ArrowUp, CircleAlert, CircleCheck, FilePlus2, X } from "lucide-react";
import { Dialog } from "../components/Overlays";
import { LEVELS, type Codec, type OptimizeLevel } from "../convert/optimize";
import { DEFAULT_BATES, DEFAULT_WATERMARK } from "../pages/types";
import { BatchCancelled, batchNames, batchZip, hasSteps, runBatch, type BatchFile, type BatchResult, type BatchSteps } from "./batch";

const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toLocaleString("es", { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(n / 1024)).toLocaleString("es")} KB`);
const isPdf = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);
const code = (prefix: string, n: number, digits: number) => `${prefix}${String(n).padStart(digits, "0")}`;

type Draft = {
  watermark: boolean;
  watermarkText: string;
  numbers: boolean;
  bates: boolean;
  batesPrefix: string;
  batesStart: string;
  optimize: boolean;
  level: OptimizeLevel;
  cleanup: boolean;
  flatten: boolean;
  pdfa: boolean;
  protect: boolean;
  password: string;
};
const START: Draft = {
  watermark: false,
  watermarkText: "COPIA",
  numbers: false,
  bates: false,
  batesPrefix: "",
  batesStart: "1",
  optimize: false,
  level: "balanced",
  cleanup: false,
  flatten: false,
  pdfa: false,
  protect: false,
  password: "",
};

function stepsOf(d: Draft): BatchSteps {
  const start = Math.max(0, Math.floor(Number(d.batesStart)) || 0);
  return {
    watermark: d.watermark ? { ...DEFAULT_WATERMARK, text: d.watermarkText } : null,
    numbers: d.numbers,
    bates: d.bates ? { ...DEFAULT_BATES, prefix: d.batesPrefix, start } : null,
    optimize: d.optimize ? d.level : null,
    cleanup: d.cleanup,
    flatten: d.flatten,
    pdfa: d.pdfa && !(d.protect && d.password),
    password: d.protect ? d.password : "",
  };
}

/**
 * The same steps done to many PDFs at once: a watermark, page or Bates numbers, smaller files, no hidden
 * data, flattened, PDF/A or a password. Each comes out on its own; together, in a ZIP.
 */
export function BatchDialog({
  open,
  codec,
  onDownload,
  onClose,
}: {
  open: boolean;
  codec?: Codec;
  /** Saves a finished file or the ZIP. */
  onDownload: (bytes: Uint8Array, name: string, type: string) => void;
  onClose: () => void;
}) {
  const [files, setFiles] = useState<File[]>([]);
  const [draft, setDraft] = useState<Draft>(START);
  const [phase, setPhase] = useState<"choose" | "running" | "done">("choose");
  const [at, setAt] = useState(0);
  const [results, setResults] = useState<BatchResult[]>([]);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const uid = useId();
  const stop = useRef<AbortController | null>(null);
  const patch = (p: Partial<Draft>) => setDraft((d) => ({ ...d, ...p }));
  const steps = stepsOf(draft);
  const missingPassword = draft.protect && !draft.password;
  const missingWatermark = draft.watermark && !draft.watermarkText.trim();
  const ready = files.length > 0 && hasSteps(steps) && !missingPassword && !missingWatermark;

  const add = (list: FileList | File[]) => {
    const all = [...list];
    const pdfs = all.filter(isPdf);
    setSkipped(all.filter((f) => !isPdf(f)).map((f) => f.name));
    setFiles((now) => [...now, ...pdfs]);
  };
  const move = (i: number, by: number) =>
    setFiles((now) => {
      const next = [...now];
      const [f] = next.splice(i, 1);
      next.splice(i + by, 0, f);
      return next;
    });

  const reset = () => {
    setPhase("choose");
    setResults([]);
    setAt(0);
  };
  const close = () => {
    stop.current?.abort();
    onClose();
    // Ready for next time, with the same steps.
    setFiles([]);
    setSkipped([]);
    reset();
  };

  const save = (list: BatchResult[]) => {
    const done = list.filter((r) => r.ok);
    if (!done.length) return;
    if (list.length === 1 && done.length === 1) {
      const name = batchNames(list)[0].replace(/\.pdf$/, " (procesado).pdf");
      onDownload(done[0].bytes, name, "application/pdf");
    } else onDownload(batchZip(list), "PDF procesados.zip", "application/zip");
  };

  const run = async () => {
    const ctl = new AbortController();
    stop.current = ctl;
    setPhase("running");
    setAt(0);
    try {
      const loaded: BatchFile[] = [];
      for (const f of files) loaded.push({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
      const out = await runBatch(loaded, steps, { codec, signal: ctl.signal, onFile: setAt });
      setResults(out);
      setPhase("done");
      save(out);
    } catch (err) {
      if (!(err instanceof BatchCancelled)) console.error(err);
      setPhase("choose");
    } finally {
      stop.current = null;
    }
  };

  const drop = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes("Files")) return;
    // The files go to this list, not to the document behind.
    e.preventDefault();
    e.stopPropagation();
    setOver(false);
    if (phase === "choose") add(e.dataTransfer.files);
  };
  const dragging = (e: DragEvent, on: boolean) => {
    if (!e.dataTransfer.types.includes("Files")) return;
    e.preventDefault();
    e.stopPropagation();
    setOver(on);
  };

  const ok = results.filter((r) => r.ok);
  const failed = results.length - ok.length;
  const b = steps.bates;

  const footer =
    phase === "running" ? (
      <button type="button" className="btn btn-quiet" onClick={() => stop.current?.abort()}>
        Detener
      </button>
    ) : phase === "done" ? (
      <>
        <button type="button" className="btn btn-quiet f-left" onClick={reset}>
          Cambiar los pasos
        </button>
        {ok.length > 0 && (
          <button type="button" className="btn btn-quiet" onClick={() => save(results)}>
            Descargar otra vez
          </button>
        )}
        <button type="button" className="btn btn-primary" onClick={close}>
          Listo
        </button>
      </>
    ) : (
      <>
        <button type="button" className="btn btn-quiet" onClick={close}>
          Cancelar
        </button>
        <button type="button" className="btn btn-primary" disabled={!ready} onClick={() => void run()}>
          {files.length === 1 ? "Procesar 1 archivo" : `Procesar ${files.length || ""} archivos`.replace("  ", " ")}
        </button>
      </>
    );

  return (
    <Dialog open={open} title="Procesar varios PDF" wide onClose={close} footer={footer}>
      <input
        ref={input}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        hidden
        aria-label="PDF para procesar"
        onChange={(e) => {
          if (e.target.files) add(e.target.files);
          e.target.value = "";
        }}
      />
      {phase === "choose" && (
        <div className="batch" onDragEnter={(e) => dragging(e, true)} onDragOver={(e) => dragging(e, true)} onDragLeave={(e) => dragging(e, false)} onDrop={drop}>
          <section className="batch-files" aria-labelledby="batch-files-title" data-over={over}>
            <div className="batch-head">
              <h3 id="batch-files-title" className="f-label">
                Archivos{files.length > 0 && <span className="batch-count"> {files.length}</span>}
              </h3>
              {files.length > 0 && (
                <button type="button" className="btn btn-quiet btn-small" onClick={() => input.current?.click()}>
                  <FilePlus2 size={14} aria-hidden="true" />
                  Agregar
                </button>
              )}
            </div>
            {files.length ? (
              <ol className="batch-list">
                {files.map((f, i) => (
                  <li key={`${f.name}-${i}`} className="batch-file">
                    <span className="batch-name" title={f.name}>
                      {f.name}
                    </span>
                    <span className="batch-size">{kb(f.size)}</span>
                    <button type="button" className="icon-btn batch-act" aria-label={`Subir ${f.name}`} disabled={i === 0} onClick={() => move(i, -1)}>
                      <ArrowUp size={14} aria-hidden="true" />
                    </button>
                    <button type="button" className="icon-btn batch-act" aria-label={`Bajar ${f.name}`} disabled={i === files.length - 1} onClick={() => move(i, 1)}>
                      <ArrowDown size={14} aria-hidden="true" />
                    </button>
                    <button type="button" className="icon-btn batch-act" aria-label={`Quitar ${f.name}`} onClick={() => setFiles((now) => now.filter((_, j) => j !== i))}>
                      <X size={14} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ol>
            ) : (
              <div className="batch-drop">
                <p>Suelta aquí los PDF que quieras procesar.</p>
                <button type="button" className="btn btn-primary" onClick={() => input.current?.click()}>
                  <FilePlus2 size={16} aria-hidden="true" />
                  Elegir PDF
                </button>
              </div>
            )}
            {skipped.length > 0 && (
              <p className="f-error" role="alert">
                {skipped.length === 1 ? `«${skipped[0]}» no es un PDF: no se agregó.` : `${skipped.length} archivos no son PDF: no se agregaron.`}
              </p>
            )}
          </section>

          <fieldset className="batch-steps">
            <legend className="f-label">Qué hacer con cada uno</legend>
            <label className="f-check">
              <input type="checkbox" checked={draft.watermark} onChange={(e) => patch({ watermark: e.target.checked })} />
              <span>Marca de agua</span>
            </label>
            {draft.watermark && (
              <label className="f-field batch-option">
                <span className="f-label">Texto de la marca</span>
                <input className="f-input" value={draft.watermarkText} maxLength={60} onChange={(e) => patch({ watermarkText: e.target.value })} aria-invalid={missingWatermark} />
              </label>
            )}
            <label className="f-check">
              <input type="checkbox" checked={draft.numbers} onChange={(e) => patch({ numbers: e.target.checked })} />
              <span>
                Números de página
                <span className="f-check-hint">Al pie, al centro: «2 de 9».</span>
              </span>
            </label>
            <label className="f-check">
              <input type="checkbox" checked={draft.bates} onChange={(e) => patch({ bates: e.target.checked })} />
              <span>
                Numeración Bates
                <span className="f-check-hint">Un código por página que sigue de un archivo al siguiente.</span>
              </span>
            </label>
            {draft.bates && (
              <div className="f-grid batch-option">
                <label className="f-field">
                  <span className="f-label">Prefijo</span>
                  <input className="f-input" value={draft.batesPrefix} maxLength={24} placeholder="EXP-" onChange={(e) => patch({ batesPrefix: e.target.value })} />
                </label>
                <label className="f-field">
                  <span className="f-label">Empieza en</span>
                  <input className="f-input" inputMode="numeric" value={draft.batesStart} onChange={(e) => patch({ batesStart: e.target.value.replace(/\D/g, "").slice(0, 9) })} />
                </label>
              </div>
            )}
            <label className="f-check">
              <input type="checkbox" checked={draft.optimize} onChange={(e) => patch({ optimize: e.target.checked })} />
              <span>Reducir el tamaño</span>
            </label>
            {draft.optimize && (
              <label className="f-field batch-option">
                <span className="f-label">Reducción</span>
                <select className="f-input" value={draft.level} onChange={(e) => patch({ level: e.target.value as OptimizeLevel })}>
                  {(Object.keys(LEVELS) as OptimizeLevel[]).map((l) => (
                    <option key={l} value={l}>
                      {LEVELS[l].label}: {LEVELS[l].hint}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="f-check">
              <input type="checkbox" checked={draft.cleanup} onChange={(e) => patch({ cleanup: e.target.checked })} />
              <span>
                Quitar los datos ocultos
                <span className="f-check-hint">Propiedades, comentarios, adjuntos, scripts y texto invisible.</span>
              </span>
            </label>
            <label className="f-check">
              <input type="checkbox" checked={draft.flatten} onChange={(e) => patch({ flatten: e.target.checked })} />
              <span>
                Aplanar formularios y anotaciones
                <span className="f-check-hint">Pasan a ser parte de la página: nadie los puede cambiar.</span>
              </span>
            </label>
            <label className="f-check">
              <input type="checkbox" checked={draft.pdfa && !draft.protect} disabled={draft.protect} onChange={(e) => patch({ pdfa: e.target.checked })} />
              <span>
                Guardar como PDF/A
                <span className="f-check-hint">{draft.protect ? "Un PDF/A no puede llevar contraseña." : "Para archivarlos por años."}</span>
              </span>
            </label>
            <label className="f-check">
              <input type="checkbox" checked={draft.protect} onChange={(e) => patch({ protect: e.target.checked })} />
              <span>Pedir contraseña para abrirlos</span>
            </label>
            {draft.protect && (
              <div className="f-field batch-option">
                <label className="f-label" htmlFor={`${uid}-pw`}>
                  Contraseña
                </label>
                <input
                  id={`${uid}-pw`}
                  className="f-input"
                  type="password"
                  autoComplete="new-password"
                  value={draft.password}
                  onChange={(e) => patch({ password: e.target.value })}
                  aria-invalid={missingPassword}
                  aria-describedby={`${uid}-pw-hint`}
                />
                <span id={`${uid}-pw-hint`} className="f-hint">
                  La misma para todos. Guárdala: sin ella no se abren.
                </span>
              </div>
            )}
          </fieldset>
        </div>
      )}

      {phase === "running" && (
        <div className="batch-progress" role="status" aria-live="polite">
          <p>
            Procesando {Math.min(at + 1, files.length)} de {files.length}: <strong>{files[at]?.name}</strong>
          </p>
          <progress max={files.length} value={at} aria-label="Avance" />
        </div>
      )}

      {phase === "done" && (
        <div className="batch-done">
          <p role="status">
            {ok.length === results.length
              ? ok.length === 1
                ? "Listo: el archivo se descargó."
                : `Listos los ${ok.length}: se descargaron en un ZIP.`
              : ok.length
                ? `${ok.length} de ${results.length} listos y descargados. ${failed === 1 ? "Uno no se pudo procesar" : `${failed} no se pudieron procesar`}: mira por qué abajo.`
                : "No se pudo procesar ninguno: mira por qué abajo."}
          </p>
          <ul className="batch-list batch-results">
            {results.map((r, i) => (
              <li key={i} className="batch-file" data-ok={r.ok}>
                {r.ok ? <CircleCheck size={16} aria-hidden="true" className="batch-ok" /> : <CircleAlert size={16} aria-hidden="true" className="batch-bad" />}
                <span className="batch-name" title={r.name}>
                  {r.name}
                </span>
                <span className="batch-size">
                  {r.ok
                    ? [r.pages === 1 ? "1 página" : `${r.pages} páginas`, `${kb(r.before)} → ${kb(r.after)}`, r.range && b ? `${code(b.prefix, r.range[0], b.digits)} a ${code(b.prefix, r.range[1], b.digits)}` : ""].filter(Boolean).join(", ")
                    : r.error}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Dialog>
  );
}

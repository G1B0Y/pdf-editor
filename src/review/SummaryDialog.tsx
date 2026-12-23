import { useState } from "react";
import { Dialog } from "../components/Overlays";
import type { SummaryMode } from "./summary";

const MODES: Array<{ mode: SummaryMode; name: string; hint: string }> = [
  { mode: "pages", name: "Páginas y comentarios", hint: "Cada página con sus comentarios numerados, y la lista al lado." },
  { mode: "list", name: "Solo los comentarios", hint: "La lista de comentarios, página por página, sin las páginas." },
];

/** A PDF with the comments of the document, to print or send: who said what, its answers and status. */
export function SummaryDialog({
  open,
  count,
  busy,
  onMake,
  onClose,
}: {
  open: boolean;
  /** Comments in the document. */
  count: number;
  busy: boolean;
  onMake: (v: { mode: SummaryMode; onlyCommented: boolean }) => void;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<SummaryMode>("pages");
  const [only, setOnly] = useState(true);
  return (
    <Dialog
      open={open}
      title="Resumir comentarios"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary" disabled={busy} aria-busy={busy} onClick={() => onMake({ mode, onlyCommented: only })}>
            {busy ? "Preparando…" : "Descargar resumen"}
          </button>
        </>
      }
    >
      <p className="f-hint">
        {count === 1 ? "1 comentario" : `${count} comentarios`}, con sus respuestas, su estado y quién los escribió, en un PDF aparte. El documento no cambia.
      </p>
      <fieldset className="f-choice f-choice-rows data-formats">
        <legend className="f-label">Qué incluye</legend>
        {MODES.map((m) => (
          <label key={m.mode} className="data-format">
            <input type="radio" name="summary-mode" checked={mode === m.mode} onChange={() => setMode(m.mode)} />
            <span>
              <span className="data-format-name">{m.name}</span>
              <span className="f-hint">{m.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <label className="f-check">
        <input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} />
        <span>Solo las páginas con comentarios</span>
      </label>
    </Dialog>
  );
}

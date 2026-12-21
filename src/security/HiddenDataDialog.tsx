import { useEffect, useState } from "react";
import { Dialog } from "../components/Overlays";
import { filledMeta, type Cleanup, type Findings, type HiddenKind } from "./sanitize";
import type { Meta } from "../pages/types";

/** "título, autor y asunto", with a capital. */
function sentence(words: string[]) {
  const s = new Intl.ListFormat("es", { type: "conjunction" }).format(words);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const n = (k: number, one: string, many: string) => (k === 1 ? `1 ${one}` : `${k} ${many}`);

const ROWS: Array<{ kind: HiddenKind; label: string; count: (k: number) => string; hint: string }> = [
  {
    kind: "comments",
    label: "Comentarios y marcas del archivo original",
    count: (k) => n(k, "comentario", "comentarios"),
    hint: "Los que agregaste en Pliego se quedan.",
  },
  {
    kind: "attachments",
    label: "Archivos adjuntos",
    count: (k) => n(k, "archivo", "archivos"),
    hint: "Archivos guardados dentro del PDF, con su clip en la página.",
  },
  {
    kind: "scripts",
    label: "Scripts y acciones automáticas",
    count: (k) => n(k, "script o acción", "scripts o acciones"),
    hint: "JavaScript, cálculos de formulario y acciones que abren programas o envían datos.",
  },
  {
    kind: "hiddenText",
    label: "Texto invisible",
    count: (k) => n(k, "carácter", "caracteres"),
    hint: "Suele ser el texto reconocido de un escaneo: sin él, el PDF ya no se puede buscar ni copiar.",
  },
  {
    kind: "private",
    label: "Datos privados de programas",
    count: (k) => n(k, "dato", "datos"),
    hint: "Historial de edición, miniaturas y metadatos XMP guardados en las páginas.",
  },
];

/** Shows what the document hides and lets the reader choose what leaves it on download. */
export function HiddenDataDialog({
  open,
  findings,
  meta,
  value,
  onClose,
  onApply,
}: {
  open: boolean;
  /** Null while the pages are being read. */
  findings: Findings | null;
  meta: Meta;
  value: Cleanup | null;
  onClose: () => void;
  onApply: (c: Cleanup | null) => void;
}) {
  const [choice, setChoice] = useState<Cleanup | null>(null);
  const props = filledMeta(meta);

  // Once the findings are in: what was chosen before, or everything found but the invisible text.
  useEffect(() => {
    if (!open) return setChoice(null);
    if (!findings) return;
    setChoice(
      value ?? {
        meta: props.length > 0,
        comments: findings.comments > 0,
        attachments: findings.attachments > 0,
        scripts: findings.scripts > 0,
        hiddenText: false,
        private: findings.private > 0,
      },
    );
  }, [open, findings]); // eslint-disable-line react-hooks/exhaustive-deps

  const any = !!choice && Object.values(choice).some(Boolean);
  const nothingFound = !!findings && !props.length && Object.values(findings).every((k) => !k);

  return (
    <Dialog
      open={open}
      title="Datos ocultos"
      onClose={onClose}
      footer={
        <>
          {value && (
            <button type="button" className="btn btn-quiet f-left" onClick={() => onApply(null)}>
              No quitar nada
            </button>
          )}
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            {nothingFound ? "Cerrar" : "Cancelar"}
          </button>
          {!nothingFound && (
            <button type="submit" form="hidden-form" className="btn btn-primary" disabled={!any}>
              Quitar al descargar
            </button>
          )}
        </>
      }
    >
      {!findings || !choice ? (
        <p className="f-hint" role="status">
          Revisando el documento…
        </p>
      ) : nothingFound ? (
        <p className="f-hint" role="status">
          Este documento no guarda datos ocultos: ni propiedades, ni comentarios, ni adjuntos, ni scripts, ni texto invisible.
        </p>
      ) : (
        <form
          id="hidden-form"
          className="f-stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (any) onApply(choice);
          }}
        >
          <p className="f-hint">Esto es lo que el PDF guarda sin que se vea en sus páginas. Marca lo que quieres quitar del archivo al descargarlo.</p>
          <ul className="hidden-list">
            <li>
              <label className="hidden-row">
                <input
                  type="checkbox"
                  checked={choice.meta}
                  disabled={!props.length && !choice.meta}
                  onChange={(e) => setChoice({ ...choice, meta: e.target.checked })}
                />
                <span className="hidden-text">
                  <span className="hidden-label">Propiedades del archivo</span>
                  <span className="hidden-count">{props.length ? sentence(props) : "No hay"}</span>
                  <span className="hidden-hint">Con ellas se van las fechas de creación y de cambio.</span>
                </span>
              </label>
            </li>
            {ROWS.map((r) => {
              const k = findings[r.kind];
              return (
                <li key={r.kind}>
                  <label className="hidden-row">
                    <input
                      type="checkbox"
                      checked={choice[r.kind]}
                      disabled={!k && !choice[r.kind]}
                      onChange={(e) => setChoice({ ...choice, [r.kind]: e.target.checked })}
                    />
                    <span className="hidden-text">
                      <span className="hidden-label">{r.label}</span>
                      <span className="hidden-count">{k ? r.count(k) : "No hay"}</span>
                      {k > 0 && <span className="hidden-hint">{r.hint}</span>}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </form>
      )}
    </Dialog>
  );
}

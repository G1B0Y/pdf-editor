import { useEffect, useState } from "react";
import { Dialog } from "../components/Overlays";
import { fileSize } from "../lib/format";
import { LEVELS, type OptimizeLevel } from "./optimize";

type Choice = OptimizeLevel | "none";
const CHOICES: Choice[] = ["none", "light", "balanced", "strong"];

/**
 * Chooses how much lighter the downloaded PDF is made. Each choice shows what the file would
 * weigh, worked out with the document as it is now.
 */
export function OptimizeDialog({
  open,
  value,
  onClose,
  onApply,
  estimate,
}: {
  open: boolean;
  value: OptimizeLevel | null;
  onClose: () => void;
  onApply: (level: OptimizeLevel | null) => void;
  /** The size of the downloaded file with a level, in bytes. */
  estimate: (level: OptimizeLevel | null) => Promise<number>;
}) {
  const [choice, setChoice] = useState<Choice>(value ?? "balanced");
  const [sizes, setSizes] = useState<Partial<Record<Choice, number | "error">>>({});

  useEffect(() => {
    if (!open) return;
    setChoice(value ?? "balanced");
    setSizes({});
    let live = true;
    (async () => {
      for (const c of CHOICES) {
        let size: number | "error";
        try {
          size = await estimate(c === "none" ? null : c);
        } catch (err) {
          console.error(err);
          size = "error";
        }
        if (!live) return;
        setSizes((s) => ({ ...s, [c]: size }));
      }
    })();
    return () => {
      live = false;
    };
  }, [open, value, estimate]);

  const base = typeof sizes.none === "number" ? sizes.none : null;
  const label = (c: Choice) => {
    const s = sizes[c];
    if (s === undefined) return <span className="opt-size" data-busy="true">Calculando…</span>;
    if (s === "error") return <span className="opt-size">No se pudo calcular</span>;
    if (c === "none" || base === null) return <span className="opt-size">{fileSize(s)}</span>;
    const less = Math.round((1 - s / base) * 100);
    return (
      <span className="opt-size">
        {fileSize(s)}
        <span className="opt-less">{less >= 1 ? ` (${less} % menos)` : " (casi igual)"}</span>
      </span>
    );
  };

  return (
    <Dialog
      open={open}
      title="Reducir el tamaño del PDF"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary" onClick={() => onApply(choice === "none" ? null : choice)}>
            {choice === "none" ? "No reducir" : "Reducir al descargar"}
          </button>
        </>
      }
    >
      <p className="f-hint">
        Se aplica cada vez que descargas. Las imágenes más grandes de lo necesario se guardan más pequeñas; el texto y los dibujos no
        cambian. También se quitan los archivos repetidos dentro del PDF.
      </p>
      <fieldset className="f-choice f-choice-rows data-formats">
        <legend className="f-label">Reducción</legend>
        {CHOICES.map((c) => (
          <label key={c} className="data-format">
            <input type="radio" name="optimize" checked={choice === c} onChange={() => setChoice(c)} />
            <span>
              <span className="data-format-name">
                {c === "none" ? "Sin reducir" : LEVELS[c].label} {label(c)}
              </span>
              <span className="f-hint">{c === "none" ? "El PDF tal como está." : LEVELS[c].hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
    </Dialog>
  );
}

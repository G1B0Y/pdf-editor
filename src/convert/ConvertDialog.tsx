import { useEffect, useState } from "react";
import { Dialog } from "../components/Overlays";
import { ScopeChoice, type Scope } from "../pages/PageDialogs";
import { TARGETS, type Target } from "./convert";

export type ConvertRequest = { target: Target; scope: Scope; dpi: number };

const DPIS = [
  { dpi: 72, label: "72 ppp, para pantalla" },
  { dpi: 150, label: "150 ppp, uso general" },
  { dpi: 300, label: "300 ppp, para imprimir" },
];

/** Chooses what the PDF is turned into: a Word document, pictures of its pages or its text. */
export function ConvertDialog({
  open,
  current,
  selected,
  total,
  busy,
  onConvert,
  onClose,
}: {
  open: boolean;
  /** Index of the page being read. */
  current: number;
  selected: number;
  total: number;
  /** What is being done, while it is. */
  busy: string | null;
  onConvert: (r: ConvertRequest) => void;
  onClose: () => void;
}) {
  const [target, setTarget] = useState<Target>("docx");
  const [scope, setScope] = useState<Scope>("all");
  const [dpi, setDpi] = useState(150);

  // The whole document unless asked otherwise: what is selected may only be what was just added.
  useEffect(() => {
    if (open) setScope("all");
  }, [open]);

  const images = target === "png" || target === "jpg";
  return (
    <Dialog
      open={open}
      title="Exportar como"
      onClose={busy ? () => undefined : onClose}
      footer={
        <>
          <button
            type="button"
            className="btn btn-quiet"
            onClick={onClose}
            disabled={!!busy}
          >
            Cancelar
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onConvert({ target, scope, dpi })}
            disabled={!!busy}
          >
            {busy ?? "Exportar"}
          </button>
        </>
      }
    >
      <div className="f-stack">
        <fieldset className="f-choice f-choice-rows data-formats">
          <legend className="f-label">Formato</legend>
          {TARGETS.map((t) => (
            <label key={t.target} className="data-format">
              <input
                type="radio"
                name="convert-target"
                checked={target === t.target}
                onChange={() => setTarget(t.target)}
              />
              <span>
                <span className="data-format-name">{t.label}</span>
                <span className="f-hint">{t.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {images && (
          <label className="f-field convert-dpi">
            <span className="f-label">Resolución</span>
            <select
              className="f-input"
              value={dpi}
              onChange={(e) => setDpi(Number(e.target.value))}
            >
              {DPIS.map((d) => (
                <option key={d.dpi} value={d.dpi}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <ScopeChoice
          scope={scope}
          onScope={setScope}
          current={current}
          selected={selected}
          total={total}
          legend="Páginas"
        />
        {busy && (
          <p className="f-hint" role="status">
            {busy}
          </p>
        )}
      </div>
    </Dialog>
  );
}

import { useState } from "react";
import { Dialog } from "../components/Overlays";
import { DATA_FORMATS, type DataFormat } from "./data";

/** Chooses the format the form's answers are saved in. */
export function DataDialog({ open, count, onClose, onExport }: { open: boolean; count: number; onClose: () => void; onExport: (f: DataFormat) => void }) {
  const [format, setFormat] = useState<DataFormat>("xfdf");
  return (
    <Dialog
      open={open}
      title="Exportar los datos del formulario"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary" onClick={() => onExport(format)}>
            Descargar los datos
          </button>
        </>
      }
    >
      <p className="f-hint">
        {count === 1 ? "Se guarda la respuesta del único campo" : `Se guardan las respuestas de los ${count} campos`}, sin el PDF. Puedes volver a
        cargarlas aquí o en otro programa con Importar datos.
      </p>
      <fieldset className="f-choice f-choice-rows data-formats">
        <legend className="f-label">Formato</legend>
        {DATA_FORMATS.map((f) => (
          <label key={f.format} className="data-format">
            <input type="radio" name="data-format" checked={format === f.format} onChange={() => setFormat(f.format)} />
            <span>
              <span className="data-format-name">{f.label}</span>
              <span className="f-hint">{f.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
    </Dialog>
  );
}

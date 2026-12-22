import { useEffect, useState } from "react";
import { Dialog } from "../components/Overlays";

/**
 * Makes what is on the pages part of them on download: what was typed in the form, and the notes
 * and annotations, so nobody can move, change or delete them.
 */
export function FlattenDialog({
  open,
  form,
  annots,
  formFields,
  fileAnnots,
  notes,
  onApply,
  onClose,
}: {
  open: boolean;
  /** Whether each is flattened now. */
  form: boolean;
  annots: boolean;
  /** What there is to flatten: form fields, annotations the files bring, Pliego's notes. */
  formFields: number;
  fileAnnots: number | null;
  notes: number;
  onApply: (v: { form: boolean; annots: boolean }) => void;
  onClose: () => void;
}) {
  const [f, setF] = useState(form);
  const [a, setA] = useState(annots);
  useEffect(() => {
    if (!open) return;
    setF(form);
    setA(annots);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const brought = fileAnnots ?? 0;
  const parts = [brought ? (brought === 1 ? "1 anotación del archivo" : `${brought} anotaciones del archivo`) : "", notes ? (notes === 1 ? "1 nota" : `${notes} notas`) : ""].filter(Boolean);

  return (
    <Dialog
      open={open}
      title="Aplanar"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary" onClick={() => onApply({ form: f, annots: a })}>
            Guardar
          </button>
        </>
      }
    >
      <div className="f-stack">
        <p className="f-hint">
          Al descargar, lo aplanado pasa a ser parte de la página: se ve y se imprime igual, pero nadie lo puede mover, cambiar ni borrar. Los resaltados, formas,
          sellos y firmas dibujadas de Pliego ya quedan así siempre.
        </p>
        <label className="f-check">
          <input type="checkbox" checked={f} disabled={!formFields} onChange={(e) => setF(e.target.checked)} />
          <span>
            Lo escrito en el formulario
            <span className="f-check-hint">{formFields ? (formFields === 1 ? "1 campo" : `${formFields} campos`) : "Este documento no tiene formulario"}</span>
          </span>
        </label>
        <label className="f-check">
          <input type="checkbox" checked={a} onChange={(e) => setA(e.target.checked)} />
          <span>
            Notas y anotaciones
            <span className="f-check-hint">
              {fileAnnots === null ? "Contando…" : parts.length ? `${parts.join(" y ")}. Las notas quedan como icono: su texto ya no se podrá leer.` : "Ahora no hay ninguna; se aplanarán las que agregues"}
            </span>
          </span>
        </label>
      </div>
    </Dialog>
  );
}

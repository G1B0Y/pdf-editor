import { usePresence } from "../lib/presence";

type Props = {
  open: boolean;
  fields: number;
  highlight: boolean;
  flatten: boolean;
  onHighlight: (v: boolean) => void;
  onFlatten: (v: boolean) => void;
  onDesign: () => void;
};

/** Shown while reading a PDF with a form and nothing else is being edited. */
export function FormBar({ open, fields, highlight, flatten, onHighlight, onFlatten, onDesign }: Props) {
  const { mounted, state } = usePresence(open);
  if (!mounted) return null;
  return (
    <div className="propsbar formbar" data-state={state} role="toolbar" aria-label="Formulario">
      <span className="pb-hint">
        {fields === 1 ? "1 campo para rellenar" : `${fields} campos para rellenar`}
      </span>
      <span className="pb-sep" aria-hidden="true" />
      <button type="button" className="pb-text" aria-pressed={highlight} onClick={() => onHighlight(!highlight)}>
        Resaltar campos
      </button>
      <button type="button" className="pb-text" onClick={onDesign}>
        Editar campos
      </button>
      <span className="pb-sep" aria-hidden="true" />
      <span className="pb-label" id="formbar-download">
        Al descargar
      </span>
      <div className="segmented-sm" role="radiogroup" aria-labelledby="formbar-download">
        <button
          type="button"
          role="radio"
          aria-checked={!flatten}
          title="Los campos siguen siendo editables en otros programas"
          onClick={() => onFlatten(false)}
        >
          Editable
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={flatten}
          title="Las respuestas quedan fijas en la página y ya no se pueden cambiar"
          onClick={() => onFlatten(true)}
        >
          Fijo
        </button>
      </div>
    </div>
  );
}

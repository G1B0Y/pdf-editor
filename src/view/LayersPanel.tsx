import { Eye, EyeOff, RotateCcw, X } from "lucide-react";
import type { Layer, LayerChoices } from "./layerContext";

type Props = {
  open: boolean;
  layers: Layer[];
  choices: LayerChoices;
  /** The files' names, to head each file's layers when there is more than one. */
  names: Record<string, string>;
  onChange: (choices: LayerChoices) => void;
  onClose: () => void;
};

/**
 * The PDF's layers, to show or hide each one. What is hidden is hidden everywhere: on screen, in the thumbnails,
 * printed, presented, and in the downloaded file, which opens with the same layers hidden.
 */
export function LayersPanel({ open, layers, choices, names, onChange, onClose }: Props) {
  if (!open) return null;
  const shown = (l: Layer) => choices[l.key] ?? l.initial;
  const set = (l: Layer, v: boolean) => {
    const next = { ...choices };
    // A layer back to how the file opens needs no choice kept.
    if (v === l.initial) delete next[l.key];
    else next[l.key] = v;
    onChange(next);
  };
  const changed = layers.some((l) => l.key in choices);
  const files = [...new Set(layers.map((l) => l.docId))];

  return (
    <aside className="comments layers" aria-label="Capas">
      <header className="comments-head">
        <h2>
          Capas <span className="comments-count">{layers.length}</span>
        </h2>
        <button type="button" className="icon-btn" aria-label="Cerrar capas" onClick={onClose}>
          <X size={16} aria-hidden="true" />
        </button>
      </header>
      <p className="layers-hint">Lo que ocultes no se ve ni se imprime, y el PDF descargado se abre igual.</p>
      {files.map((docId) => (
        <section key={docId} className="layers-file" aria-label={files.length > 1 ? names[docId] : undefined}>
          {files.length > 1 && <h3 className="layers-file-name">{names[docId]}</h3>}
          <ul className="layers-list">
            {layers
              .filter((l) => l.docId === docId)
              .map((l) => {
                const on = shown(l);
                return (
                  <li key={l.key} style={{ paddingLeft: 12 + l.depth * 16 }}>
                    <label className="layer-row" data-on={on}>
                      <input type="checkbox" checked={on} onChange={(e) => set(l, e.target.checked)} />
                      {on ? <Eye size={16} aria-hidden="true" /> : <EyeOff size={16} aria-hidden="true" />}
                      <span className="layer-name">{l.name}</span>
                    </label>
                  </li>
                );
              })}
          </ul>
        </section>
      ))}
      {changed && (
        <div className="bm-add">
          <button type="button" className="btn btn-quiet" onClick={() => onChange({})}>
            <RotateCcw size={16} aria-hidden="true" />
            Volver a como venía
          </button>
        </div>
      )}
    </aside>
  );
}

import { Bold, Copy, Italic, RotateCcw, ScanText, Trash2 } from "lucide-react";
import { usePresence } from "../lib/presence";
import { canUseLocalFonts, fontLabel, localId } from "./fonts";
import { FONT_SIZES, INK_COLORS, MARKER_COLORS, WIDTHS, type AnnKind, type ToolProps } from "./types";

type Ctx = AnnKind | "signature" | "edittext" | null;

type Props = {
  /** What the bar edits: the selected annotation's kind, or the tool about to draw. */
  ctx: Ctx;
  values: ToolProps;
  selected: boolean;
  /** The selection stands in for text of the page: deleting it brings the original back. */
  replacing?: boolean;
  /** The selection is highlighted text: it stays on its text, so it is not duplicated. */
  onPageText?: boolean;
  /** The page being read is a scan without recognised text. */
  pageOcr?: { running: boolean; run: () => void } | null;
  localFonts: string[];
  onChange: (patch: Partial<ToolProps>) => void;
  onRequestLocalFonts: () => void;
  onDelete: () => void;
  onDuplicate: () => void;
};

const LOAD_LOCAL = "__load_local__";

export function PropsBar({ ctx, values, selected, replacing, onPageText, pageOcr, localFonts, onChange, onRequestLocalFonts, onDelete, onDuplicate }: Props) {
  const { mounted, state } = usePresence(!!ctx);
  if (!mounted || !ctx) return null;

  const isText = ctx === "text";
  const isMarker = ctx === "highlight";
  const hasWidth = ctx === "rect" || ctx === "ellipse" || ctx === "arrow" || ctx === "line" || ctx === "ink";
  const hasColor = ctx !== "image" && ctx !== "signature";
  const colors = isMarker ? MARKER_COLORS : INK_COLORS;
  const color = isMarker ? values.marker : values.color;

  if (ctx === "edittext") {
    return (
      <div className="propsbar" data-state={state} role="toolbar" aria-label="Propiedades">
        <div className="segmented-sm" role="radiogroup" aria-label="Qué se edita con un clic">
          <button type="button" role="radio" aria-checked={values.scope === "line"} onClick={() => onChange({ scope: "line" })}>
            Línea
          </button>
          <button type="button" role="radio" aria-checked={values.scope === "paragraph"} onClick={() => onChange({ scope: "paragraph" })}>
            Párrafo
          </button>
        </div>
        {pageOcr ? (
          <>
            <span className="pb-hint">Esta página es una imagen escaneada.</span>
            <button type="button" className="pb-text pb-cta" onClick={pageOcr.run} disabled={pageOcr.running}>
              <ScanText size={16} aria-hidden="true" />
              {pageOcr.running ? "Reconociendo…" : "Reconocer texto"}
            </button>
          </>
        ) : (
          <span className="pb-hint">Pulsa un texto de la página para cambiarlo.</span>
        )}
      </div>
    );
  }

  return (
    <div className="propsbar" data-state={state} role="toolbar" aria-label="Propiedades">
      {isText && (
        <>
          <label className="field">
            <span className="sr-only">Fuente</span>
            <select
              value={values.font}
              onChange={(e) => {
                if (e.target.value === LOAD_LOCAL) onRequestLocalFonts();
                else onChange({ font: e.target.value });
              }}
              style={{ width: 150 }}
            >
              <optgroup label="Incluidas en Pliego">
                <option value="sans">Sans (como Arial)</option>
                <option value="serif">Serif (como Times)</option>
                <option value="mono">Mono (como Courier)</option>
              </optgroup>
              {localFonts.length > 0 ? (
                <optgroup label="De tu equipo">
                  {localFonts.map((f) => (
                    <option key={f} value={localId(f)}>
                      {f}
                    </option>
                  ))}
                </optgroup>
              ) : (
                canUseLocalFonts() && <option value={LOAD_LOCAL}>Usar las fuentes de mi equipo…</option>
              )}
              {values.font.startsWith("local:") && !localFonts.includes(fontLabel(values.font)) && (
                <option value={values.font}>{fontLabel(values.font)}</option>
              )}
            </select>
          </label>
          <label className="field">
            <span className="sr-only">Tamaño</span>
            <select value={values.size} onChange={(e) => onChange({ size: Number(e.target.value) })} style={{ width: 64 }}>
              {[...new Set([...FONT_SIZES, values.size])].sort((a, b) => a - b).map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="pb-toggle" aria-pressed={values.bold} aria-label="Negrita" onClick={() => onChange({ bold: !values.bold })}>
            <Bold size={16} aria-hidden="true" />
          </button>
          <button type="button" className="pb-toggle" aria-pressed={values.italic} aria-label="Cursiva" onClick={() => onChange({ italic: !values.italic })}>
            <Italic size={16} aria-hidden="true" />
          </button>
          <span className="pb-sep" aria-hidden="true" />
        </>
      )}

      {hasColor && (
        <div className="swatches" role="radiogroup" aria-label="Color">
          {colors.map((c) => (
            <button
              key={c.value}
              type="button"
              role="radio"
              aria-checked={color.toLowerCase() === c.value}
              aria-label={c.name}
              title={c.name}
              className="swatch"
              style={{ "--c": c.value } as React.CSSProperties}
              onClick={() => onChange(isMarker ? { marker: c.value } : { color: c.value })}
            />
          ))}
        </div>
      )}

      {isMarker && !selected && (
        <>
          <span className="pb-sep pb-marker-hint" aria-hidden="true" />
          {pageOcr ? (
            <>
              <span className="pb-hint pb-marker-hint">Para resaltar texto en una página escaneada, primero reconócelo.</span>
              <button type="button" className="pb-text pb-cta" onClick={pageOcr.run} disabled={pageOcr.running}>
                <ScanText size={16} aria-hidden="true" />
                {pageOcr.running ? "Reconociendo…" : "Reconocer texto"}
              </button>
            </>
          ) : (
            <span className="pb-hint pb-marker-hint">Arrastra sobre el texto o pulsa una palabra.</span>
          )}
        </>
      )}

      {hasWidth && (
        <>
          <span className="pb-sep" aria-hidden="true" />
          <div className="widths" role="radiogroup" aria-label="Grosor">
            {WIDTHS.map((w) => (
              <button
                key={w.value}
                type="button"
                role="radio"
                aria-checked={values.width === w.value}
                aria-label={w.name}
                title={w.name}
                className="pb-toggle"
                onClick={() => onChange({ width: w.value })}
              >
                <span className="width-glyph" style={{ height: Math.max(1.5, w.value * 1.25) }} />
              </button>
            ))}
          </div>
        </>
      )}

      {(ctx === "rect" || ctx === "ellipse") && (
        <>
          <span className="pb-sep" aria-hidden="true" />
          <div className="segmented-sm" role="radiogroup" aria-label="Estilo de la forma">
            <button type="button" role="radio" aria-checked={!values.fill} onClick={() => onChange({ fill: false })}>
              Contorno
            </button>
            <button type="button" role="radio" aria-checked={values.fill} onClick={() => onChange({ fill: true })}>
              Relleno
            </button>
          </div>
        </>
      )}

      {selected && (
        <>
          {(hasColor || hasWidth) && <span className="pb-sep" aria-hidden="true" />}
          {!replacing && !onPageText && (
            <button type="button" className="pb-toggle" aria-label="Duplicar" title="Duplicar" onClick={onDuplicate}>
              <Copy size={16} aria-hidden="true" />
            </button>
          )}
          {replacing ? (
            <button type="button" className="pb-toggle" aria-label="Volver al texto original" title="Volver al texto original" onClick={onDelete}>
              <RotateCcw size={16} aria-hidden="true" />
            </button>
          ) : (
            <button type="button" className="pb-toggle pb-danger" aria-label="Eliminar" title="Eliminar" onClick={onDelete}>
              <Trash2 size={16} aria-hidden="true" />
            </button>
          )}
        </>
      )}
    </div>
  );
}

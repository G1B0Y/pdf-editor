import { useEffect, useState } from "react";
import { EyeOff, Bold, ClipboardCopy, Copy, Download, ExternalLink, Highlighter, ImageUp, Italic, Link2, MessageSquarePlus, Pencil, RotateCcw, Ruler, ScanSearch, ScanText, Strikethrough, Table, Trash2, Underline } from "lucide-react";
import { usePresence } from "../lib/presence";
import { canUseLocalFonts, fontLabel, localId } from "./fonts";
import { FONT_SIZES, INK_COLORS, MARKER_COLORS, NOTE_COLORS, STAMPS, WIDTHS, type AnnKind, type MarkKind, type ToolProps } from "./types";

type Ctx = AnnKind | "signature" | "edittext" | "textsel" | null;

/** What can be done with text chosen on the page. */
export type TextActions = { copy: () => void; copyTable: () => void; mark: (kind: MarkKind) => void; comment: () => void };

/** What can be done with a selected picture: another in its place, save it, and for one of the page's own, undo the edit. */
export type ImageActions = { replace: () => void; save: () => void; restore?: () => void };
/** For the link tool: find the addresses written without a link; for a chosen link: change it, follow it. */
/** For measurements: the scale they use, to change it, and for a distance, to set the scale from its real length. */
export type MeasureActions = { scale: string; setScale: () => void; calibrate?: () => void; hint?: string };
export type LinkActions = { detect: () => void; detecting: boolean; edit?: () => void; open?: () => void; where?: string; restore?: () => void };

const OTHER_STAMP = "__other__";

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
  textActions?: TextActions;
  imageActions?: ImageActions;
  linkActions?: LinkActions;
  measureActions?: MeasureActions;
};

const LOAD_LOCAL = "__load_local__";

export function PropsBar(props: Props) {
  const { ctx, values, selected, replacing, onPageText, pageOcr, localFonts, onChange, onRequestLocalFonts, onDelete, onDuplicate, textActions, imageActions, linkActions, measureActions } = props;
  const { mounted, state } = usePresence(!!ctx);
  /** "Otro texto…" was chosen: the field stays open even while it holds a preset's word. */
  const [custom, setCustom] = useState(false);
  useEffect(() => {
    if (ctx !== "stamp") setCustom(false);
  }, [ctx]);
  if (!mounted || !ctx) return null;

  const isText = ctx === "text";
  const isMarker = ctx === "highlight";
  const isNote = ctx === "note";
  const marksText = ctx === "highlight" || ctx === "underline" || ctx === "strike";
  const hasWidth =
    ctx === "rect" || ctx === "ellipse" || ctx === "arrow" || ctx === "line" || ctx === "ink" || ctx === "polygon" || ctx === "polyline" || ctx === "cloud" || ctx === "measure";
  const fillable = ctx === "rect" || ctx === "ellipse" || ctx === "polygon" || ctx === "cloud";
  // A stamp's colour comes with the stamp chosen; once placed it can be changed.
  const hasColor = ctx !== "image" && ctx !== "signature" && (ctx !== "stamp" || selected);
  const colors = isMarker ? MARKER_COLORS : isNote ? NOTE_COLORS : INK_COLORS;
  const color = isMarker ? values.marker : isNote ? values.note : values.color;
  const pick = (c: string) => onChange(isMarker ? { marker: c } : isNote ? { note: c } : { color: c });

  if (ctx === "textsel" && textActions) {
    return (
      <div className="propsbar" data-state={state} role="toolbar" aria-label="Texto seleccionado">
        <button type="button" className="pb-text" onClick={textActions.copy}>
          <ClipboardCopy size={16} aria-hidden="true" />
          Copiar
        </button>
        <button type="button" className="pb-text" onClick={textActions.copyTable} title="Copia el texto elegido en filas y columnas, para pegarlo en Excel o Word">
          <Table size={16} aria-hidden="true" />
          Copiar tabla
        </button>
        <span className="pb-sep" aria-hidden="true" />
        <button type="button" className="pb-text" onClick={() => textActions.mark("highlight")}>
          <Highlighter size={16} aria-hidden="true" />
          Resaltar
        </button>
        <button type="button" className="pb-text" onClick={() => textActions.mark("underline")}>
          <Underline size={16} aria-hidden="true" />
          Subrayar
        </button>
        <button type="button" className="pb-text" onClick={() => textActions.mark("strike")}>
          <Strikethrough size={16} aria-hidden="true" />
          Tachar
        </button>
        <button type="button" className="pb-text" onClick={() => textActions.mark("redact")}>
          <EyeOff size={16} aria-hidden="true" />
          Censurar
        </button>
        <span className="pb-sep" aria-hidden="true" />
        <button type="button" className="pb-text" onClick={textActions.comment}>
          <MessageSquarePlus size={16} aria-hidden="true" />
          Comentar
        </button>
      </div>
    );
  }

  const showCustom = custom || !STAMPS.some((x) => x.label === values.stamp);

  if (ctx === "redact") {
    return (
      <div className="propsbar" data-state={state} role="toolbar" aria-label="Propiedades">
        <EyeOff size={16} aria-hidden="true" className="pb-icon" />
        <span className="pb-hint">Elige texto o dibuja una zona. Al descargar se borra del archivo para siempre y queda un recuadro negro.</span>
      </div>
    );
  }

  if (ctx === "link" && linkActions) {
    return (
      <div className="propsbar" data-state={state} role="toolbar" aria-label="Propiedades">
        {selected ? (
          <>
            <span className="pb-hint pb-link-where" title={linkActions.where}>
              {linkActions.where ?? "No lleva a ninguna parte"}
            </span>
            <button type="button" className="pb-text" onClick={linkActions.edit}>
              <Pencil size={16} aria-hidden="true" />
              Editar enlace…
            </button>
            {linkActions.open && (
              <button type="button" className="pb-toggle" aria-label="Abrir enlace" title="Abrir enlace" onClick={linkActions.open}>
                <ExternalLink size={16} aria-hidden="true" />
              </button>
            )}
            <span className="pb-sep" aria-hidden="true" />
            {linkActions.restore && (
              <button type="button" className="pb-toggle" aria-label="Volver a como estaba" title="Volver a como estaba" onClick={linkActions.restore}>
                <RotateCcw size={16} aria-hidden="true" />
              </button>
            )}
            <button type="button" className="pb-toggle pb-danger" aria-label="Eliminar enlace" title="Eliminar enlace" onClick={onDelete}>
              <Trash2 size={16} aria-hidden="true" />
            </button>
          </>
        ) : (
          <>
            <Link2 size={16} aria-hidden="true" className="pb-icon" />
            <span className="pb-hint">Pulsa una palabra o dibuja un recuadro para enlazarlo. Pulsa un enlace para cambiarlo.</span>
            <button type="button" className="pb-text pb-cta" onClick={linkActions.detect} disabled={linkActions.detecting}>
              <ScanSearch size={16} aria-hidden="true" />
              {linkActions.detecting ? "Buscando…" : "Enlazar direcciones escritas"}
            </button>
          </>
        )}
      </div>
    );
  }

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
          <span className="pb-hint">Pulsa un texto o una imagen de la página para cambiarlo.</span>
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
              onClick={() => pick(c.value)}
            />
          ))}
        </div>
      )}

      {ctx === "stamp" && (
        <>
          <label className="field">
            <span className="sr-only">Sello</span>
            <select
              value={showCustom ? OTHER_STAMP : values.stamp}
              onChange={(e) => {
                const v = e.target.value;
                setCustom(v === OTHER_STAMP);
                if (v !== OTHER_STAMP) onChange({ stamp: v });
              }}
              style={{ width: 140 }}
            >
              {STAMPS.map((x) => (
                <option key={x.label} value={x.label}>
                  {x.label}
                </option>
              ))}
              <option value={OTHER_STAMP}>Otro texto…</option>
            </select>
          </label>
          {showCustom && (
            <label className="field">
              <span className="sr-only">Texto del sello</span>
              <input
                className="pb-input"
                value={values.stamp}
                maxLength={28}
                placeholder="Texto del sello"
                autoFocus={custom}
                onChange={(e) => onChange({ stamp: e.target.value })}
                style={{ width: 150 }}
              />
            </label>
          )}
          <button type="button" className="pb-text" aria-pressed={values.stampDate} onClick={() => onChange({ stampDate: !values.stampDate })}>
            Con fecha
          </button>
          {!selected && <span className="pb-hint pb-marker-hint">Pulsa donde quieras ponerlo.</span>}
        </>
      )}

      {isNote && !selected && <span className="pb-hint pb-marker-hint">Pulsa donde quieras dejar la nota.</span>}

      {marksText && !selected && (
        <>
          <span className="pb-sep pb-marker-hint" aria-hidden="true" />
          {pageOcr ? (
            <>
              <span className="pb-hint pb-marker-hint">Para marcar texto en una página escaneada, primero reconócelo.</span>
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

      {fillable && (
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

      {ctx === "callout" && (
        <>
          <span className="pb-sep" aria-hidden="true" />
          <label className="field">
            <span className="sr-only">Tamaño del texto</span>
            <select value={values.size} onChange={(e) => onChange({ size: Number(e.target.value) })} style={{ width: 64 }}>
              {[...new Set([...FONT_SIZES.filter((x) => x <= 24), Math.min(values.size, 24)])].sort((a, b) => a - b).map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </select>
          </label>
          {!selected && <span className="pb-hint pb-marker-hint">Pulsa lo que quieres señalar y arrastra hasta donde irá el texto.</span>}
        </>
      )}

      {ctx === "measure" && measureActions && (
        <>
          <span className="pb-sep" aria-hidden="true" />
          <button type="button" className="pb-text" onClick={measureActions.setScale} title="Cambiar la escala">
            <Ruler size={16} aria-hidden="true" />
            <span className="pb-scale">Escala {measureActions.scale}</span>
          </button>
          {measureActions.calibrate && (
            <button type="button" className="pb-text" onClick={measureActions.calibrate}>
              Calibrar…
            </button>
          )}
          {measureActions.hint && <span className="pb-hint pb-marker-hint">{measureActions.hint}</span>}
        </>
      )}

      {!selected && (ctx === "polygon" || ctx === "polyline" || ctx === "cloud") && (
        <span className="pb-hint pb-marker-hint">Pulsa cada esquina. Para terminar, pulsa dos veces o Enter.</span>
      )}

      {ctx === "image" && selected && imageActions && (
        <>
          <button type="button" className="pb-text" onClick={imageActions.replace}>
            <ImageUp size={16} aria-hidden="true" />
            Reemplazar…
          </button>
          <button type="button" className="pb-text" onClick={imageActions.save}>
            <Download size={16} aria-hidden="true" />
            Guardar imagen
          </button>
          {imageActions.restore && (
            <button type="button" className="pb-toggle" aria-label="Volver a como estaba" title="Volver a como estaba" onClick={imageActions.restore}>
              <RotateCcw size={16} aria-hidden="true" />
            </button>
          )}
          <span className="pb-sep" aria-hidden="true" />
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

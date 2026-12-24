import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Dialog } from "../components/Overlays";
import { ScopeChoice, type Scope } from "../pages/PageDialogs";
import { detectQuad, enhance, FULL, isConvex, toRgba, type ColorMode, type Quad, type Rgba } from "./enhance";

export type ScanSettings = { straighten: boolean; borders: boolean; specks: boolean; shadows: boolean; mode: ColorMode };

export type ScanRequest = {
  scope: Scope;
  settings: ScanSettings;
  /** Cut out the sheet: on the page shown, with these corners; on the others, where it is found. */
  crop: boolean;
  quad: Quad | null;
};

/** The resolution the preview is worked out at. */
export const PREVIEW_DPI = 80;

const MODES: Array<{ mode: ColorMode; label: string; hint: string }> = [
  { mode: "color", label: "Color", hint: "Como el papel, con el fondo más blanco." },
  { mode: "gray", label: "Escala de grises", hint: "Sin colores: más liviano." },
  { mode: "bw", label: "Blanco y negro", hint: "Solo tinta y papel: el más nítido y liviano para texto." },
];

const CORNERS = ["superior izquierda", "superior derecha", "inferior derecha", "inferior izquierda"];

function draw(canvas: HTMLCanvasElement | null, img: Rgba | null) {
  if (!canvas || !img) return;
  canvas.width = img.width;
  canvas.height = img.height;
  canvas.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
}

/**
 * Makes scanned or photographed pages look clean: the sheet cut out and squared up, text made
 * level, dark borders, dust and shadows taken away, in colour, grey or black and white.
 */
export function ScanDialog({
  open,
  current,
  selected,
  total,
  textPages,
  busy,
  preview,
  onApply,
  onClose,
}: {
  open: boolean;
  current: number;
  selected: number;
  total: number;
  /** Whether the page shown has text that can be chosen: it will become a picture. */
  textPages: boolean;
  busy: string | null;
  /** The page shown, drawn at PREVIEW_DPI. */
  preview: () => Promise<Rgba>;
  onApply: (r: ScanRequest) => void;
  onClose: () => void;
}) {
  const [scope, setScope] = useState<Scope>("page");
  const [settings, setSettings] = useState<ScanSettings>({ straighten: true, borders: true, specks: true, shadows: true, mode: "color" });
  const [crop, setCrop] = useState(false);
  const [quad, setQuad] = useState<Quad>(FULL);
  const [found, setFound] = useState<Quad | null>(null);
  const [view, setView] = useState<"before" | "after">("after");
  const [source, setSource] = useState<Rgba | null>(null);
  const [failed, setFailed] = useState(false);
  const [angle, setAngle] = useState<number | null>(null);
  const before = useRef<HTMLCanvasElement>(null);
  const after = useRef<HTMLCanvasElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const dragging = useRef<number | null>(null);

  // A fresh look at the page each time: the sheet is looked for and, if found, cut out.
  useEffect(() => {
    if (!open) return;
    setScope(selected > 1 ? "selected" : "page");
    setSource(null);
    setFailed(false);
    setAngle(null);
    setView("after");
    let live = true;
    preview().then(
      (img) => {
        if (!live) return;
        const q = detectQuad(img);
        setFound(q);
        setCrop(!!q);
        setQuad(q ?? FULL);
        setSource(img);
      },
      (err) => {
        console.error(err);
        if (live) setFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => draw(before.current, source), [source, view]);

  // The page as it would come out, worked out again a moment after each change.
  useEffect(() => {
    if (!source) return;
    const t = window.setTimeout(() => {
      const out = enhance(source, { ...settings, quad: crop ? quad : null, dpi: PREVIEW_DPI });
      setAngle(out.angle);
      draw(after.current, toRgba(out));
    }, 120);
    return () => window.clearTimeout(t);
  }, [source, settings, crop, quad, view]);

  const set = (patch: Partial<ScanSettings>) => setSettings((s) => ({ ...s, ...patch }));

  const place = (i: number, x: number, y: number) => {
    setQuad((q) => {
      const next = q.map((c) => [...c]) as Quad;
      next[i] = [Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))];
      return isConvex(next) ? next : q;
    });
  };
  const onPointerMove = (e: PointerEvent) => {
    const i = dragging.current;
    const box = frame.current?.getBoundingClientRect();
    if (i === null || !box) return;
    place(i, (e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height);
  };
  const onKey = (i: number) => (e: KeyboardEvent) => {
    const step = e.shiftKey ? 0.02 : 0.005;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!d) return;
    e.preventDefault();
    place(i, quad[i][0] + d[0], quad[i][1] + d[1]);
  };

  const editing = view === "before" && crop;
  const count = scope === "page" ? 1 : scope === "selected" ? selected : total;
  const straightNote =
    !settings.straighten || angle === null ? null : angle === 0 ? "Las líneas ya están derechas." : `Inclinada ${Math.abs(angle).toLocaleString("es", { maximumFractionDigits: 1 })}°: se endereza.`;

  return (
    <Dialog
      open={open}
      wide
      title="Mejorar escaneo"
      onClose={busy ? () => undefined : onClose}
      footer={
        <>
          <button type="button" className="btn btn-quiet" onClick={onClose} disabled={!!busy}>
            Cancelar
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!!busy || failed}
            onClick={() => onApply({ scope, settings, crop, quad: crop ? quad : null })}
          >
            {busy ?? (count === 1 ? "Mejorar la página" : `Mejorar ${count} páginas`)}
          </button>
        </>
      }
    >
      <div className="dlg-split scan">
        <div className="scan-preview">
          <div className="segmented-sm" role="radiogroup" aria-label="Vista previa">
            <button type="button" role="radio" aria-checked={view === "before"} onClick={() => setView("before")}>
              Antes
            </button>
            <button type="button" role="radio" aria-checked={view === "after"} onClick={() => setView("after")}>
              Después
            </button>
          </div>
          <div className="scan-frame" ref={frame} data-busy={!source && !failed} onPointerMove={onPointerMove} onPointerUp={() => (dragging.current = null)}>
            {failed ? (
              <p className="f-hint">No se pudo mostrar la página.</p>
            ) : (
              <>
                <canvas ref={before} className="scan-canvas" hidden={view !== "before"} role="img" aria-label="La página como está" />
                <canvas ref={after} className="scan-canvas" hidden={view !== "after"} role="img" aria-label="La página mejorada" />
              </>
            )}
            {editing && source && (
              <>
                <svg className="scan-quad" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
                  <polygon points={quad.map((c) => c.join(",")).join(" ")} vectorEffect="non-scaling-stroke" />
                </svg>
                {quad.map((c, i) => (
                  <button
                    key={i}
                    type="button"
                    className="scan-handle"
                    style={{ left: `${c[0] * 100}%`, top: `${c[1] * 100}%` }}
                    aria-label={`Esquina ${CORNERS[i]} de la hoja. Muévela con las flechas.`}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      dragging.current = i;
                      frame.current?.setPointerCapture(e.pointerId);
                    }}
                    onKeyDown={onKey(i)}
                  />
                ))}
              </>
            )}
          </div>
          {!source && !failed && <p className="f-hint">Preparando la vista previa…</p>}
        </div>
        <div className="scan-options">
          <fieldset className="f-choice f-choice-rows">
            <legend className="f-label">Arreglar</legend>
            <label>
              <input
                type="checkbox"
                checked={crop}
                onChange={(e) => {
                  setCrop(e.target.checked);
                  if (e.target.checked) setView("before");
                }}
              />
              <span>
                Recortar la hoja y corregir la perspectiva
                <span className="f-hint">
                  {crop
                    ? "Para fotos de un papel. En «Antes», lleva las esquinas a los bordes de la hoja."
                    : found
                      ? "Se encontró una hoja sobre un fondo."
                      : "Para fotos de un papel sobre una mesa."}
                </span>
              </span>
            </label>
            {crop && (
              <button type="button" className="btn btn-quiet scan-reset" onClick={() => setQuad(found ?? FULL)}>
                {found ? "Volver a las esquinas encontradas" : "Volver a la página entera"}
              </button>
            )}
            <label>
              <input type="checkbox" checked={settings.straighten} onChange={(e) => set({ straighten: e.target.checked })} />
              <span>
                Enderezar el texto
                {straightNote && <span className="f-hint">{straightNote}</span>}
              </span>
            </label>
            <label>
              <input type="checkbox" checked={settings.shadows} onChange={(e) => set({ shadows: e.target.checked })} />
              <span>
                Quitar sombras y aclarar el papel
              </span>
            </label>
            <label>
              <input type="checkbox" checked={settings.borders} onChange={(e) => set({ borders: e.target.checked })} />
              <span>Quitar los bordes oscuros</span>
            </label>
            <label>
              <input type="checkbox" checked={settings.specks} onChange={(e) => set({ specks: e.target.checked })} />
              <span>
                Quitar manchas y polvo
              </span>
            </label>
          </fieldset>
          <fieldset className="f-choice f-choice-rows">
            <legend className="f-label">Colores</legend>
            {MODES.map((m) => (
              <label key={m.mode}>
                <input type="radio" name="scan-mode" checked={settings.mode === m.mode} onChange={() => set({ mode: m.mode })} />
                <span>
                  {m.label}
                  <span className="f-hint">{m.hint}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <ScopeChoice scope={scope} onScope={setScope} current={current} selected={selected} total={total} legend="Páginas" />
          <p className="f-hint">
            {textPages ? "Esta página tiene texto que se puede copiar: al mejorarla pasa a ser una imagen. " : ""}
            Después, usa Reconocer texto (OCR) para poder buscar y copiar el texto. Se puede deshacer.
          </p>
          {busy && (
            <p className="f-hint" role="status">
              {busy}
            </p>
          )}
        </div>
      </div>
    </Dialog>
  );
}

import { useEffect, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { Dialog } from "../components/Overlays";
import { Chips } from "./ImposeDialogs";
import { Swatches } from "./PageDialogs";
import { cleanRanges, labelsFor, STYLES, type LabelRange, type LabelStyle } from "./labels";
import { DEFAULT_BACKGROUND, placeImage, type Background, type BackgroundFit } from "./background";

/* ---------- Page numbers readers show ---------- */

type Row = { key: number; start: string; style: LabelStyle; prefix: string; first: string };

let rowKey = 0;
const toRows = (ranges: LabelRange[]): Row[] =>
  ranges.map((r) => ({ key: ++rowKey, start: String(r.start + 1), style: r.style, prefix: r.prefix, first: String(r.first) }));

/** A preview of many labels: the first ones, then the last. */
export function labelPreview(labels: string[]) {
  const shown = labels.map((l) => l || "(sin número)");
  return shown.length <= 12 ? shown.join(", ") : `${shown.slice(0, 9).join(", ")} … ${shown.slice(-2).join(", ")}`;
}

export function LabelsDialog({
  open,
  value,
  count,
  onApply,
  onClose,
}: {
  open: boolean;
  value: LabelRange[] | null;
  count: number;
  onApply: (v: LabelRange[] | null) => void;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<Row[]>([]);
  useEffect(() => {
    if (open) setRows(toRows(value?.length ? cleanRanges(value, count) : [{ start: 0, style: "D", prefix: "", first: 1 }]));
  }, [open, value, count]);
  const patch = (key: number, p: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)));

  // What is wrong, row by row; the first row always starts at page 1.
  const starts = rows.map((r) => Number(r.start));
  const errors = rows.map((r, i) => {
    const s = Number(r.start);
    const f = Number(r.first);
    if (i > 0 && (!Number.isInteger(s) || s < 2 || s > count)) return `Escribe una página entre 2 y ${count}.`;
    if (i > 0 && starts.indexOf(s) !== i) return `Otro tramo ya empieza en la página ${s}.`;
    if (r.style !== "none" && (!Number.isInteger(f) || f < 1)) return "Empieza en 1 o más.";
    if (r.style === "none" && !r.prefix.trim()) return "Escribe el prefijo: es lo único que se mostrará.";
    return "";
  });
  const ok = errors.every((e) => !e);
  const ranges: LabelRange[] = rows.map((r, i) => ({ start: i === 0 ? 0 : Number(r.start) - 1, style: r.style, prefix: r.prefix, first: Number(r.first) || 1 }));
  const preview = ok ? labelsFor(ranges, count) : null;
  const add = () => {
    const last = Math.max(...starts.filter(Number.isFinite), 1);
    const next = Math.min(count, last + 1);
    setRows((rs) => [...rs, { key: ++rowKey, start: String(next), style: "D", prefix: "", first: "1" }]);
  };
  const apply = () => {
    if (!preview) return;
    onApply(preview.every((l, i) => l === String(i + 1)) ? null : cleanRanges(ranges, count));
  };

  return (
    <Dialog
      open={open}
      title="Numeración de páginas"
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary" disabled={!ok} onClick={apply}>
            Numerar
          </button>
        </>
      }
    >
      <p className="f-hint">
        Son los números que el lector muestra y busca para cada página, por ejemplo i, ii, iii para el prólogo y 1, 2, 3 desde el primer
        capítulo. No se imprimen en la página.
      </p>
      <div className="labels-rows">
        {rows.map((r, i) => (
          <fieldset key={r.key} className="labels-row" aria-label={i === 0 ? "Primer tramo" : `Tramo ${i + 1}`}>
            <label className="f-field">
              <span className="f-label">Desde la página</span>
              <input
                className="f-input"
                type="number"
                min={1}
                max={count}
                value={i === 0 ? "1" : r.start}
                disabled={i === 0}
                onChange={(e) => patch(r.key, { start: e.target.value })}
                aria-invalid={!!errors[i] && i > 0}
              />
            </label>
            <label className="f-field">
              <span className="f-label">Estilo</span>
              <select className="f-input" value={r.style} onChange={(e) => patch(r.key, { style: e.target.value as LabelStyle })}>
                {STYLES.map((s) => (
                  <option key={s.style} value={s.style}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="f-field">
              <span className="f-label">Prefijo</span>
              <input className="f-input" value={r.prefix} placeholder="A-" maxLength={40} onChange={(e) => patch(r.key, { prefix: e.target.value })} />
            </label>
            <label className="f-field">
              <span className="f-label">Empieza en</span>
              <input
                className="f-input"
                type="number"
                min={1}
                value={r.first}
                disabled={r.style === "none"}
                onChange={(e) => patch(r.key, { first: e.target.value })}
              />
            </label>
            {i > 0 && (
              <button
                type="button"
                className="icon-btn labels-remove"
                aria-label={`Quitar el tramo ${i + 1}`}
                title="Quitar el tramo"
                onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
              >
                <X size={16} aria-hidden="true" />
              </button>
            )}
            {errors[i] && (
              <p className="f-error labels-error" role="alert">
                {errors[i]}
              </p>
            )}
          </fieldset>
        ))}
      </div>
      {count > 1 && (
        <button type="button" className="btn btn-quiet labels-add" onClick={add}>
          <Plus size={16} aria-hidden="true" /> Añadir otro tramo
        </button>
      )}
      {preview && <p className="f-hint labels-preview">Quedará: {labelPreview(preview)}</p>}
    </Dialog>
  );
}

/* ---------- Background ---------- */

const BACK_COLORS = [
  { value: "#fff7e0", name: "Marfil" },
  { value: "#e8f4ff", name: "Celeste" },
  { value: "#eaf7ea", name: "Verde claro" },
  { value: "#f3f0ff", name: "Lila" },
  { value: "#eeeeee", name: "Gris claro" },
];

const FITS: Array<{ value: BackgroundFit; label: string }> = [
  { value: "cover", label: "Cubrir la página" },
  { value: "contain", label: "Entera" },
  { value: "stretch", label: "Estirar" },
];

/** A picture made ready for the PDF: PNG or JPEG, at most 2400 pixels a side. */
async function readPicture(file: File): Promise<Background["image"]> {
  const url = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
  const img = new Image();
  img.src = url;
  await img.decode();
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const plain = file.type === "image/png" || file.type === "image/jpeg";
  const s = Math.min(1, 2400 / Math.max(w, h));
  if (plain && s === 1) return { src: url, mime: file.type as "image/png" | "image/jpeg", w, h };
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * s));
  canvas.height = Math.max(1, Math.round(h * s));
  canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
  const mime = file.type === "image/jpeg" ? "image/jpeg" : "image/png";
  return { src: canvas.toDataURL(mime, 0.9), mime, w: canvas.width, h: canvas.height };
}

export function BackgroundDialog({
  open,
  value,
  page,
  onApply,
  onClose,
}: {
  open: boolean;
  value: Background | null;
  /** The first page as seen, in points, for the preview. */
  page: { width: number; height: number };
  onApply: (v: Background | null) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<Background>(value ?? DEFAULT_BACKGROUND);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) {
      setDraft(value ?? DEFAULT_BACKGROUND);
      setError("");
    }
  }, [open, value]);
  const patch = (p: Partial<Background>) => setDraft((d) => ({ ...d, ...p }));
  const pick = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("Ese archivo no es una imagen. Elige una foto o un dibujo (PNG, JPG, WebP).");
      return;
    }
    try {
      patch({ image: await readPicture(file) });
      setError("");
    } catch {
      setError("No se pudo leer esa imagen. Prueba con otra en PNG o JPG.");
    }
  };
  const empty = !draft.color && !draft.image;
  // The preview: the page 180 pixels tall at most.
  const k = Math.min(180 / page.height, 240 / page.width);
  const W = Math.round(page.width * k);
  const H = Math.round(page.height * k);
  const p = draft.image ? placeImage(draft.fit, draft.image.w, draft.image.h, W, H) : null;

  return (
    <Dialog
      open={open}
      title="Fondo de página"
      onClose={onClose}
      wide
      footer={
        <>
          {value && (
            <button type="button" className="btn btn-quiet back-remove" onClick={() => onApply(null)}>
              Quitar el fondo
            </button>
          )}
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary" disabled={empty} onClick={() => onApply(draft)}>
            Poner el fondo
          </button>
        </>
      }
    >
      <div className="back-body">
        <div className="back-preview" aria-hidden="true">
          <div className="back-sheet" style={{ width: W, height: H }}>
            <div className="back-fill" style={{ opacity: draft.opacity, background: draft.color ?? undefined }}>
              {draft.image && p && <img src={draft.image.src} alt="" style={{ left: p.x, top: p.y, width: p.w, height: p.h }} />}
            </div>
            <div className="back-lines">
              <span />
              <span />
              <span />
              <span />
            </div>
          </div>
        </div>
        <div className="back-controls">
          <label className="f-check">
            <input type="checkbox" checked={!!draft.color} onChange={(e) => patch({ color: e.target.checked ? BACK_COLORS[0].value : null })} />
            <span>Color</span>
          </label>
          {draft.color && <Swatches label="Color del fondo" colors={BACK_COLORS} value={draft.color} onChange={(color) => patch({ color })} />}
          <div className="f-field">
            <span className="f-label">Imagen</span>
            <div className="back-image">
              <button type="button" className="btn btn-quiet" onClick={() => input.current?.click()}>
                {draft.image ? "Cambiar…" : "Elegir una imagen…"}
              </button>
              {draft.image && (
                <button type="button" className="btn btn-quiet" aria-label="Quitar la imagen" onClick={() => patch({ image: null })}>
                  Quitar
                </button>
              )}
              <input
                ref={input}
                type="file"
                accept="image/*"
                hidden
                aria-label="Imagen del fondo"
                onChange={(e) => {
                  void pick(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </div>
          </div>
          {error && (
            <p className="f-error" role="alert">
              {error}
            </p>
          )}
          {draft.image && <Chips label="La imagen" value={draft.fit} options={FITS} onChange={(fit) => patch({ fit })} />}
          <label className="f-field">
            <span className="f-label">Intensidad: {Math.round(draft.opacity * 100)} %</span>
            <input type="range" min={10} max={100} step={5} value={Math.round(draft.opacity * 100)} onChange={(e) => patch({ opacity: Number(e.target.value) / 100 })} />
          </label>
        </div>
      </div>
      <p className="f-hint">Va detrás del contenido de todas las páginas. Si una página pinta su propio fondo blanco, lo tapará.</p>
    </Dialog>
  );
}

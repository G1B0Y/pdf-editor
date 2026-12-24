import { useEffect, useId, useRef, useState } from "react";
import { Dialog } from "../components/Overlays";
import type { SourceDoc } from "../store";
import { bookletOrder, grid, PER_SHEET, SHEETS, type ImposeOptions, type PerSheet, type SheetName } from "./impose";
import { interleave } from "./interleave";

const SHEET_KEYS = Object.keys(SHEETS) as SheetName[];

/** A row of choices, one of them on. */
export function Chips<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void }) {
  const id = useId();
  return (
    <div className="f-field">
      <span className="f-label" id={id}>
        {label}
      </span>
      <div className="f-chips" role="radiogroup" aria-labelledby={id}>
        {options.map((o) => (
          <button key={o.value} type="button" role="radio" className="chip" aria-checked={value === o.value} onClick={() => onChange(o.value)}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/* ---------- Several pages a sheet, or a booklet ---------- */

/** A sketch of the first sheet: where each page goes, by its number. */
function SheetSketch({ layout, pages }: { layout: PerSheet | "booklet"; pages: number }) {
  const booklet = layout === "booklet";
  const g = booklet ? { cols: 2, rows: 1, landscape: true } : grid(layout);
  const W = g.landscape ? 141 : 100;
  const H = g.landscape ? 100 : 141;
  const m = booklet ? 0 : 5;
  const gap = booklet ? 0 : 3;
  const cw = (W - 2 * m - (g.cols - 1) * gap) / g.cols;
  const ch = (H - 2 * m - (g.rows - 1) * gap) / g.rows;
  const first = booklet ? bookletOrder(pages)[0] : Array.from({ length: g.cols * g.rows }, (_, i) => (i < pages ? i : null));
  const size = Math.max(7, Math.min(22, ch * 0.4));
  return (
    <svg className="impose-sketch" viewBox={`-2 -2 ${W + 4} ${H + 4}`} aria-hidden="true">
      <rect x="0" y="0" width={W} height={H} className="impose-sheet" />
      {first.map((p, i) => {
        const x = m + (i % g.cols) * (cw + gap);
        const y = m + Math.floor(i / g.cols) * (ch + gap);
        return (
          <g key={i}>
            <rect x={x} y={y} width={cw} height={ch} className={p === null ? "impose-cell impose-blank" : "impose-cell"} />
            {p !== null && (
              <text x={x + cw / 2} y={y + ch / 2 + size * 0.35} fontSize={size} textAnchor="middle">
                {p + 1}
              </text>
            )}
          </g>
        );
      })}
      {booklet && <line x1={W / 2} y1="0" x2={W / 2} y2={H} className="impose-fold" />}
    </svg>
  );
}

export function ImposeDialog({
  open,
  pages,
  paper,
  busy,
  onApply,
  onClose,
}: {
  open: boolean;
  pages: number;
  /** The paper most likely in the printer. */
  paper: SheetName;
  busy: string | null;
  onApply: (o: ImposeOptions) => void;
  onClose: () => void;
}) {
  const [layout, setLayout] = useState<PerSheet | "booklet">(2);
  const [sheet, setSheet] = useState<SheetName>(paper);
  const [border, setBorder] = useState(false);
  useEffect(() => {
    if (open) setSheet(paper);
  }, [open, paper]);
  const booklet = layout === "booklet";
  const sheets = booklet ? Math.max(1, Math.ceil(pages / 4)) : Math.ceil(pages / (layout as number));
  return (
    <Dialog
      open={open}
      wide
      title="Varias páginas por hoja"
      onClose={busy ? () => undefined : onClose}
      footer={
        <>
          <button type="button" className="btn btn-quiet" onClick={onClose} disabled={!!busy}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary" disabled={!!busy} onClick={() => onApply({ layout, sheet, border: border && !booklet })}>
            {busy ?? "Descargar"}
          </button>
        </>
      }
    >
      <div className="dlg-split">
        <div className="dlg-preview impose-preview">
          <SheetSketch layout={layout} pages={pages} />
          <span className="dlg-preview-caption">{booklet ? "Primera hoja, por delante" : "Primera hoja"}</span>
        </div>
        <div className="f-stack">
          <Chips
            label="Páginas por hoja"
            value={layout}
            onChange={setLayout}
            options={[...PER_SHEET.map((n) => ({ value: n as PerSheet | "booklet", label: String(n) })), { value: "booklet", label: "Folleto" }]}
          />
          <Chips label="Papel" value={sheet} onChange={setSheet} options={SHEET_KEYS.map((k) => ({ value: k, label: SHEETS[k].label }))} />
          {!booklet && (
            <label className="f-check">
              <input type="checkbox" checked={border} onChange={(e) => setBorder(e.target.checked)} />
              <span>Marcar el borde de cada página</span>
            </label>
          )}
          <p className="f-hint">
            {booklet
              ? `${sheets === 1 ? "1 hoja" : `${sheets} hojas`}. Imprímelas a doble cara, volteando por el borde corto, y dóblalas por la mitad: las páginas quedan en orden.`
              : `${sheets === 1 ? "1 hoja" : `${sheets} hojas`} de ${pages === 1 ? "1 página" : `${pages} páginas`}. Se descarga un PDF nuevo; tu documento no cambia.`}
          </p>
          {booklet && <p className="f-hint">Se descarga un PDF nuevo; tu documento no cambia.</p>}
        </div>
      </div>
    </Dialog>
  );
}

/* ---------- Paper size ---------- */

export function PaperDialog({
  open,
  value,
  sizes,
  onApply,
  onClose,
}: {
  open: boolean;
  value: SheetName | null;
  /** What the pages are now, as "3 páginas Carta, 1 de otro tamaño". */
  sizes: string;
  onApply: (v: SheetName | null) => void;
  onClose: () => void;
}) {
  const [choice, setChoice] = useState<SheetName | "keep">(value ?? "keep");
  useEffect(() => {
    if (open) setChoice(value ?? "keep");
  }, [open, value]);
  return (
    <Dialog
      open={open}
      title="Tamaño del papel"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary" onClick={() => onApply(choice === "keep" ? null : choice)}>
            {choice === "keep" ? "Dejar como está" : "Cambiar al descargar"}
          </button>
        </>
      }
    >
      <p className="f-hint">Ahora: {sizes}.</p>
      <fieldset className="f-choice f-choice-rows data-formats">
        <legend className="f-label">Papel</legend>
        <label className="data-format">
          <input type="radio" name="paper" checked={choice === "keep"} onChange={() => setChoice("keep")} />
          <span>
            <span className="data-format-name">Como está cada página</span>
          </span>
        </label>
        {SHEET_KEYS.map((k) => (
          <label key={k} className="data-format">
            <input type="radio" name="paper" checked={choice === k} onChange={() => setChoice(k)} />
            <span>
              <span className="data-format-name">{SHEETS[k].label}</span>
              <span className="f-hint">
                {Math.round(SHEETS[k].w / 2.8346)} × {Math.round(SHEETS[k].h / 2.8346)} mm
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      <p className="f-hint">
        Al descargar, cada página toma ese tamaño: lo que muestra se ajusta sin deformarse y queda centrado, con sus notas, campos y
        enlaces. Las apaisadas siguen apaisadas.
      </p>
    </Dialog>
  );
}

/* ---------- Fronts and backs ---------- */

/** Asks for a PDF and opens it (a password asked if needed); null: none, or it did not open. */
export type PickPdf = (file: File) => Promise<SourceDoc | null>;

function PdfPicker({ doc, onPick, label }: { doc: SourceDoc | null; onPick: (f: File) => void; label: string }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="pick-pdf">
      <button type="button" className="btn btn-quiet" onClick={() => input.current?.click()}>
        {doc ? "Elegir otro PDF…" : label}
      </button>
      {doc && (
        <span className="pick-pdf-name">
          «{doc.name}», {doc.sizes.length === 1 ? "1 página" : `${doc.sizes.length} páginas`}
        </span>
      )}
      <input
        ref={input}
        type="file"
        accept="application/pdf,.pdf"
        hidden
        aria-label="PDF"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) onPick(f);
        }}
      />
    </div>
  );
}

export function InterleaveDialog({
  open,
  pages,
  pick,
  onApply,
  onClose,
}: {
  open: boolean;
  pages: number;
  pick: PickPdf;
  onApply: (r: { other: SourceDoc | null; reverse: boolean }) => void;
  onClose: () => void;
}) {
  const [source, setSource] = useState<"half" | "other">("half");
  const [other, setOther] = useState<SourceDoc | null>(null);
  const [reverse, setReverse] = useState(true);
  const [opening, setOpening] = useState(false);
  useEffect(() => {
    if (!open) return;
    setSource(pages > 1 ? "half" : "other");
    setOther(null);
    setReverse(true);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const half = Math.ceil(pages / 2);
  const fronts = source === "half" ? Array.from({ length: half }, (_, i) => String(i + 1)) : Array.from({ length: pages }, (_, i) => String(i + 1));
  const backs =
    source === "half"
      ? Array.from({ length: pages - half }, (_, i) => String(half + i + 1))
      : Array.from({ length: other?.sizes.length ?? 0 }, (_, i) => `${i + 1}′`);
  const order = interleave(fronts, backs, reverse);
  const ready = source === "half" ? pages > 1 : !!other;
  return (
    <Dialog
      open={open}
      title="Intercalar caras"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary" disabled={!ready} onClick={() => onApply({ other: source === "other" ? other : null, reverse })}>
            Intercalar
          </button>
        </>
      }
    >
      <p className="f-hint">Para hojas escaneadas por un solo lado: primero todas las caras de delante, después todas las de atrás.</p>
      <fieldset className="f-choice f-choice-rows">
        <legend className="f-label">Las caras de atrás</legend>
        <label>
          <input type="radio" name="backs" checked={source === "half"} disabled={pages < 2} onChange={() => setSource("half")} />
          {pages < 2 ? "Son la segunda mitad de este documento" : `Son la segunda mitad de este documento (páginas ${half + 1} a ${pages})`}
        </label>
        <label>
          <input type="radio" name="backs" checked={source === "other"} onChange={() => setSource("other")} />
          Están en otro PDF
        </label>
      </fieldset>
      {source === "other" && (
        <PdfPicker
          doc={other}
          label={opening ? "Abriendo…" : "Elegir el PDF de las caras de atrás…"}
          onPick={async (f) => {
            setOpening(true);
            try {
              const d = await pick(f);
              if (d) setOther(d);
            } finally {
              setOpening(false);
            }
          }}
        />
      )}
      <label className="f-check">
        <input type="checkbox" checked={reverse} onChange={(e) => setReverse(e.target.checked)} />
        <span>
          Las de atrás están en orden inverso
          <span className="f-check-hint">Al dar vuelta el montón, la última hoja se escanea primero.</span>
        </span>
      </label>
      {ready && (
        <p className="f-hint" aria-live="polite">
          Quedará: {order.slice(0, 12).join(", ")}
          {order.length > 12 ? "…" : ""}
          {source === "other" ? " (′: del otro PDF)" : ""}
        </p>
      )}
    </Dialog>
  );
}

/* ---------- Pages from another file ---------- */

export function ReplaceDialog({
  open,
  pages,
  from: initialFrom,
  to: initialTo,
  pick,
  onApply,
  onClose,
}: {
  open: boolean;
  pages: number;
  /** The pages chosen now (1-based), to start from. */
  from: number;
  to: number;
  pick: PickPdf;
  onApply: (r: { other: SourceDoc; from: number; to: number; start: number }) => void;
  onClose: () => void;
}) {
  const [other, setOther] = useState<SourceDoc | null>(null);
  const [from, setFrom] = useState(String(initialFrom));
  const [to, setTo] = useState(String(initialTo));
  const [start, setStart] = useState("1");
  const [opening, setOpening] = useState(false);
  useEffect(() => {
    if (!open) return;
    setOther(null);
    setFrom(String(initialFrom));
    setTo(String(initialTo));
    setStart("1");
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const a = Number(from);
  const b = Number(to);
  const k = Number(start);
  const theirs = other?.sizes.length ?? 0;
  const count = b - a + 1;
  let error = "";
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b > pages || a > b) error = `Elige páginas entre 1 y ${pages}, la primera antes de la última.`;
  else if (other && (!Number.isInteger(k) || k < 1 || k > theirs)) error = `«${other.name}» tiene ${theirs === 1 ? "1 página" : `${theirs} páginas`}.`;
  else if (other && k + count - 1 > theirs)
    error = `Desde su página ${k} solo hay ${theirs - k + 1 === 1 ? "1 página" : `${theirs - k + 1} páginas`}, y se necesitan ${count}.`;
  const errId = useId();
  return (
    <Dialog
      open={open}
      title="Reemplazar páginas"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary" disabled={!other || !!error} onClick={() => other && onApply({ other, from: a, to: b, start: k })}>
            {count === 1 ? "Reemplazar la página" : `Reemplazar ${count > 0 ? count : ""} páginas`}
          </button>
        </>
      }
    >
      <p className="f-hint">Pon en su lugar las páginas de otro PDF. Sus notas y marcadores se quedan; se puede deshacer.</p>
      <PdfPicker
        doc={other}
        label={opening ? "Abriendo…" : "Elegir el PDF con las páginas nuevas…"}
        onPick={async (f) => {
          setOpening(true);
          try {
            const d = await pick(f);
            if (d) setOther(d);
          } finally {
            setOpening(false);
          }
        }}
      />
      <div className="f-grid3 replace-grid">
        <label className="f-field">
          <span className="f-label">Desde la página</span>
          <input className="f-input" type="number" min={1} max={pages} value={from} onChange={(e) => setFrom(e.target.value)} aria-describedby={errId} />
        </label>
        <label className="f-field">
          <span className="f-label">Hasta la página</span>
          <input className="f-input" type="number" min={1} max={pages} value={to} onChange={(e) => setTo(e.target.value)} aria-describedby={errId} />
        </label>
        <label className="f-field">
          <span className="f-label">Desde su página</span>
          <input className="f-input" type="number" min={1} max={Math.max(1, theirs)} value={start} disabled={!other} onChange={(e) => setStart(e.target.value)} aria-describedby={errId} />
        </label>
      </div>
      <p id={errId} className={error ? "f-error" : "f-hint"} role={error ? "alert" : undefined}>
        {error ||
          (other
            ? count === 1
              ? `La página ${a} pasa a ser la ${k} de «${other.name}».`
              : `Las páginas ${a} a ${b} pasan a ser las ${k} a ${k + count - 1} de «${other.name}».`
            : "")}
      </p>
    </Dialog>
  );
}

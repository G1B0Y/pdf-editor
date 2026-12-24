import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, Scan } from "lucide-react";
import { Dialog } from "../components/Overlays";
import { PageCanvas } from "../components/PageCanvas";
import type { PageRef, SourceDoc } from "../store";
import { displaySize } from "../lib/pdf";
import type { Box } from "../annotations/types";
import { DecorLayer } from "./DecorLayer";
import { batesCode, pageFacts, todayLabel } from "./decor";
import { MIN_CROP, MM, cleanCrop, pageView, turnBox } from "./geometry";
import { contentBox } from "./content";
import { partLabel, splitParts, type Part, type SplitMode } from "./split";
import {
  DEFAULT_BATES,
  DEFAULT_HEADER,
  type Bates,
  DEFAULT_WATERMARK,
  type Bookmark,
  type HeaderFooter,
  type Meta,
  type Slot,
  type Watermark,
} from "./types";

const PREVIEW = 220;

/** A page as it will look: turned, cropped, with the header and watermark being set up. */
function Preview({
  doc,
  page,
  index,
  total,
  header = null,
  watermark = null,
  bates = null,
  file = "",
  children,
  whole = false,
}: {
  doc: SourceDoc;
  page: PageRef;
  index: number;
  total: number;
  header?: HeaderFooter | null;
  watermark?: Watermark | null;
  bates?: Bates | null;
  file?: string;
  children?: (k: number) => ReactNode;
  /** Show the whole page, crop or not (the crop dialog draws its own frame). */
  whole?: boolean;
}) {
  const v = pageView(doc.sizes[page.index], page.rotation, whole ? undefined : page.crop);
  const k = PREVIEW / Math.max(v.seen.width, v.seen.height);
  const fw = Math.round(v.full.width * k);
  const facts = header ? pageFacts(header, index, total, todayLabel(), file) : null;
  return (
    <div className="dlg-preview" aria-hidden="true">
      <div
        className="paper dlg-preview-paper"
        style={{ width: Math.round(v.seen.width * k), height: Math.round(v.seen.height * k) }}
      >
        <div className="paper-full" style={{ width: fw, height: Math.round(v.full.height * k), left: -v.shown.x * k, top: -v.shown.y * k }}>
          <PageCanvas doc={doc} index={page.index} width={fw} rotation={page.rotation} />
        </div>
        <DecorLayer W={v.seen.width} H={v.seen.height} scale={k} header={header} watermark={watermark} facts={facts} bates={bates} index={index} fontsReady />
        {children?.(k)}
      </div>
      <span className="dlg-preview-caption">Página {index + 1}</span>
    </div>
  );
}

function NumberField({
  label,
  value,
  onChange,
  min = 0,
  max,
  step = 1,
  suffix,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
}) {
  const [text, setText] = useState(String(value));
  const shown = useRef(value);
  if (shown.current !== value && Number(text) !== value) {
    shown.current = value;
    setText(String(value));
  }
  return (
    <label className="f-field">
      <span className="f-label">{label}</span>
      <span className="f-number">
        <input
          className="f-input"
          type="number"
          inputMode="decimal"
          min={min}
          max={max}
          step={step}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            const n = Number(e.target.value.replace(",", "."));
            if (e.target.value.trim() !== "" && Number.isFinite(n)) {
              shown.current = n;
              onChange(Math.max(min, max === undefined ? n : Math.min(max, n)));
            }
          }}
          onBlur={() => setText(String(shown.current))}
        />
        {suffix && <span className="f-suffix">{suffix}</span>}
      </span>
    </label>
  );
}

export type Scope = "page" | "selected" | "all";

export function ScopeChoice({
  scope,
  onScope,
  current,
  selected,
  total,
  legend = "Aplicar a",
}: {
  scope: Scope;
  onScope: (s: Scope) => void;
  current: number;
  selected: number;
  total: number;
  legend?: string;
}) {
  return (
    <fieldset className="f-choice">
      <legend className="f-label">{legend}</legend>
      <label>
        <input type="radio" name="scope" checked={scope === "page"} onChange={() => onScope("page")} /> Esta página ({current + 1})
      </label>
      {selected > 1 && (
        <label>
          <input type="radio" name="scope" checked={scope === "selected"} onChange={() => onScope("selected")} /> Las {selected} seleccionadas
        </label>
      )}
      <label>
        <input type="radio" name="scope" checked={scope === "all"} onChange={() => onScope("all")} /> Todas ({total})
      </label>
    </fieldset>
  );
}

/* ---------- Crop ---------- */

type Margins = { top: number; right: number; bottom: number; left: number };

/** The margins a crop takes off, in millimetres, as the page is seen. */
function marginsOf(page: PageRef, doc: SourceDoc): Margins {
  const v = pageView(doc.sizes[page.index], page.rotation, page.crop);
  const r = (n: number) => Math.round((n / MM) * 10) / 10;
  return {
    top: r(v.shown.y),
    left: r(v.shown.x),
    right: r(v.full.width - v.shown.x - v.shown.w),
    bottom: r(v.full.height - v.shown.y - v.shown.h),
  };
}

/** Margins in millimetres, as seen, turned into the crop kept in page space. */
export function cropForMargins(m: Margins, page: PageRef, doc: SourceDoc): Box | null {
  const size = doc.sizes[page.index];
  const full = displaySize(size, page.rotation);
  const base = displaySize(size, 0);
  const seenBox = {
    x: m.left * MM,
    y: m.top * MM,
    w: full.width - (m.left + m.right) * MM,
    h: full.height - (m.top + m.bottom) * MM,
  };
  const back = turnBox(seenBox, full.width, full.height, (360 - page.rotation) % 360);
  return cleanCrop(back, base.width, base.height);
}

export function CropDialog({
  open,
  pages,
  docs,
  current,
  selected,
  onApply,
  onClose,
}: {
  open: boolean;
  pages: PageRef[];
  docs: Record<string, SourceDoc>;
  current: number;
  selected: string[];
  onApply: (crops: Record<string, Box | null>) => void;
  onClose: () => void;
}) {
  const page = pages[current];
  const doc = page && docs[page.docId];
  const [margins, setMargins] = useState<Margins>({ top: 0, right: 0, bottom: 0, left: 0 });
  /** Each page cropped to its own content, rather than by the same margins. */
  const [auto, setAuto] = useState(false);
  const [scope, setScope] = useState<Scope>("page");
  const [working, setWorking] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !page || !doc) return;
    setMargins(marginsOf(page, doc));
    setAuto(false);
    setScope(selected.length > 1 && selected.includes(page.id) ? "selected" : "page");
    setWorking(null);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!page || !doc) return null;
  const targets = scope === "all" ? pages : scope === "selected" ? pages.filter((p) => selected.includes(p.id)) : [page];
  const hasCrops = targets.some((p) => p.crop);
  const preview = cropForMargins(margins, page, doc);
  const v = pageView(doc.sizes[page.index], page.rotation, preview ?? undefined);
  // What is left between the margins must be at least the smallest crop, across and down.
  const full = displaySize(doc.sizes[page.index], page.rotation);
  const fits =
    full.width - (margins.left + margins.right) * MM >= MIN_CROP && full.height - (margins.top + margins.bottom) * MM >= MIN_CROP;

  const fitContent = async () => {
    setWorking("Buscando el contenido…");
    try {
      const box = await contentBox(doc.proxy, page.index);
      if (box) {
        setMargins(marginsOf({ ...page, crop: box }, doc));
        setAuto(true);
      }
    } finally {
      setWorking(null);
    }
  };

  const apply = async () => {
    const crops: Record<string, Box | null> = {};
    if (auto) {
      for (const [i, p] of targets.entries()) {
        setWorking(targets.length > 1 ? `Buscando el contenido: página ${i + 1} de ${targets.length}…` : "Buscando el contenido…");
        const d = docs[p.docId];
        const box = await contentBox(d.proxy, p.index).catch(() => null);
        const base = displaySize(d.sizes[p.index], 0);
        crops[p.id] = box ? cleanCrop(box, base.width, base.height) : null;
      }
    } else {
      for (const p of targets) crops[p.id] = cropForMargins(margins, p, docs[p.docId]);
    }
    setWorking(null);
    onApply(crops);
  };

  const set = (k: keyof Margins) => (n: number) => {
    setAuto(false);
    setMargins((m) => ({ ...m, [k]: n }));
  };

  return (
    <Dialog
      open={open}
      title="Recortar páginas"
      onClose={onClose}
      wide
      footer={
        <>
          {hasCrops && (
            <button type="button" className="btn btn-quiet f-left" onClick={() => onApply(Object.fromEntries(targets.map((p) => [p.id, null])))}>
              Quitar recorte
            </button>
          )}
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary" onClick={apply} disabled={!!working || !fits}>
            {working ? "Recortando…" : "Recortar"}
          </button>
        </>
      }
    >
      <div className="dlg-split">
        <Preview doc={doc} page={page} index={current} total={pages.length} whole>
          {(k) =>
            preview && (
              <span
                className="crop-frame"
                style={{ left: v.shown.x * k, top: v.shown.y * k, width: v.shown.w * k, height: v.shown.h * k }}
              />
            )
          }
        </Preview>
        <div className="f-stack">
          <p className="f-hint">Lo que queda fuera del marco no se ve ni se imprime. Las anotaciones no se pierden.</p>
          <div className="f-grid2">
            <NumberField label="Arriba" suffix="mm" value={margins.top} onChange={set("top")} />
            <NumberField label="Abajo" suffix="mm" value={margins.bottom} onChange={set("bottom")} />
            <NumberField label="Izquierda" suffix="mm" value={margins.left} onChange={set("left")} />
            <NumberField label="Derecha" suffix="mm" value={margins.right} onChange={set("right")} />
          </div>
          <button type="button" className="btn btn-quiet btn-toggle" onClick={fitContent} disabled={!!working} aria-pressed={auto}>
            {auto ? <Check size={16} aria-hidden /> : <Scan size={16} aria-hidden />}
            Ajustar al contenido
          </button>
          {auto && scope !== "page" && <p className="f-hint">Cada página se ajusta a su propio contenido.</p>}
          {!fits && (
            <p className="f-error" role="alert">
              Con esos márgenes no queda nada de la página. Hazlos más pequeños.
            </p>
          )}
          <ScopeChoice scope={scope} onScope={setScope} current={current} selected={selected.length} total={pages.length} />
          {working && (
            <p className="f-hint" role="status">
              {working}
            </p>
          )}
        </div>
      </div>
    </Dialog>
  );
}

/* ---------- Header, footer and page numbers ---------- */

const SLOT_NAMES: Record<Slot, string> = {
  tl: "Encabezado a la izquierda",
  tc: "Encabezado al centro",
  tr: "Encabezado a la derecha",
  bl: "Pie a la izquierda",
  bc: "Pie al centro",
  br: "Pie a la derecha",
};

const TOKENS = [
  { label: "Número de página", token: "{n}" },
  { label: "Total de páginas", token: "{total}" },
  { label: "Fecha", token: "{fecha}" },
  { label: "Nombre del archivo", token: "{archivo}" },
];

const NUMBERING = [
  { label: "1", text: "{n}" },
  { label: "Página 1 de 9", text: "Página {n} de {total}" },
  { label: "1 / 9", text: "{n} / {total}" },
  { label: "– 1 –", text: "– {n} –" },
];

const TEXT_COLORS = [
  { value: "#3a3f4b", name: "Gris oscuro" },
  { value: "#1f1f1f", name: "Negro" },
  { value: "#1d4ed8", name: "Azul" },
  { value: "#c62828", name: "Rojo" },
];

export function Swatches({ label, colors, value, onChange }: { label: string; colors: { value: string; name: string }[]; value: string; onChange: (c: string) => void }) {
  return (
    <div className="f-field">
      <span className="f-label" id={`sw-${label}`}>
        {label}
      </span>
      <div className="swatches" role="radiogroup" aria-labelledby={`sw-${label}`}>
        {colors.map((c) => (
          <button
            key={c.value}
            type="button"
            role="radio"
            aria-checked={value.toLowerCase() === c.value}
            aria-label={c.name}
            title={c.name}
            className="swatch"
            style={{ "--c": c.value } as React.CSSProperties}
            onClick={() => onChange(c.value)}
          />
        ))}
      </div>
    </div>
  );
}

export function HeaderDialog({
  open,
  value,
  doc,
  page,
  index,
  total,
  file,
  onApply,
  onClose,
}: {
  open: boolean;
  value: HeaderFooter | null;
  doc: SourceDoc | undefined;
  page: PageRef | undefined;
  index: number;
  total: number;
  file: string;
  onApply: (h: HeaderFooter | null) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<HeaderFooter>(DEFAULT_HEADER);
  /** The field a token goes into, and where its caret was. */
  const last = useRef<{ slot: Slot; at: number }>({ slot: "bc", at: 0 });
  const inputs = useRef<Partial<Record<Slot, HTMLInputElement | null>>>({});

  useEffect(() => {
    if (open) setDraft(value ?? DEFAULT_HEADER);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const patch = (p: Partial<HeaderFooter>) => setDraft((d) => ({ ...d, ...p }));
  const setSlot = (slot: Slot, text: string) => patch({ slots: { ...draft.slots, [slot]: text } });
  const insert = (token: string) => {
    const { slot, at } = last.current;
    const text = draft.slots[slot];
    const pos = Math.min(at, text.length);
    setSlot(slot, text.slice(0, pos) + token + text.slice(pos));
    const el = inputs.current[slot];
    last.current = { slot, at: pos + token.length };
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(pos + token.length, pos + token.length);
    });
  };
  const empty = Object.values(draft.slots).every((t) => !t.trim());

  return (
    <Dialog
      open={open}
      title="Encabezado, pie y números de página"
      onClose={onClose}
      wide
      footer={
        <>
          {value && (
            <button type="button" className="btn btn-quiet f-left" onClick={() => onApply(null)}>
              Quitar de todas las páginas
            </button>
          )}
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary" onClick={() => onApply(empty ? null : draft)}>
            Aplicar a todas las páginas
          </button>
        </>
      }
    >
      <div className="dlg-split">
        {doc && page && <Preview doc={doc} page={page} index={index} total={total} header={empty ? null : draft} file={file} />}
        <div className="f-stack">
          <div className="f-field">
            <span className="f-label" id="numbering-label">
              Numerar al pie
            </span>
            <div className="f-chips" role="group" aria-labelledby="numbering-label">
              {NUMBERING.map((n) => (
                <button key={n.label} type="button" className="chip" aria-pressed={draft.slots.bc === n.text} onClick={() => setSlot("bc", n.text)}>
                  {n.label}
                </button>
              ))}
            </div>
          </div>
          <div className="slot-grid">
            <span />
            <span className="f-label">Izquierda</span>
            <span className="f-label">Centro</span>
            <span className="f-label">Derecha</span>
            {(["t", "b"] as const).map((row) => (
              <div key={row} className="slot-row" role="group" aria-label={row === "t" ? "Encabezado" : "Pie"}>
                <span className="f-label">{row === "t" ? "Encabezado" : "Pie"}</span>
                {(["l", "c", "r"] as const).map((col) => {
                  const slot = `${row}${col}` as Slot;
                  return (
                    <input
                      key={slot}
                      ref={(el) => {
                        inputs.current[slot] = el;
                      }}
                      className="f-input"
                      aria-label={SLOT_NAMES[slot]}
                      value={draft.slots[slot]}
                      onChange={(e) => {
                        last.current = { slot, at: e.target.selectionStart ?? e.target.value.length };
                        setSlot(slot, e.target.value);
                      }}
                      onSelect={(e) => (last.current = { slot, at: e.currentTarget.selectionStart ?? 0 })}
                      onFocus={(e) => (last.current = { slot, at: e.currentTarget.selectionStart ?? e.currentTarget.value.length })}
                      // Where the caret was when the field was left is where a token goes.
                      onBlur={(e) => (last.current = { slot, at: e.currentTarget.selectionStart ?? e.currentTarget.value.length })}
                    />
                  );
                })}
              </div>
            ))}
          </div>
          <div className="f-field">
            <span className="f-label" id="tokens-label">
              Añadir al último campo usado
            </span>
            <div className="f-chips" role="group" aria-labelledby="tokens-label">
              {TOKENS.map((t) => (
                <button key={t.token} type="button" className="chip" onClick={() => insert(t.token)}>
                  {t.label}
                </button>
              ))}
            </div>
          </div>
          <div className="f-grid3">
            <NumberField label="Tamaño" suffix="pt" min={5} max={36} value={draft.size} onChange={(size) => patch({ size })} />
            <NumberField label="Margen" suffix="mm" min={2} max={60} value={Math.round((draft.margin / MM) * 10) / 10} onChange={(mm) => patch({ margin: mm * MM })} />
            <NumberField label="Primer número" min={0} max={99999} value={draft.start} onChange={(start) => patch({ start: Math.round(start) })} />
          </div>
          <div className="f-row">
            <label className="f-field">
              <span className="f-label">Letra</span>
              <select className="f-input" value={draft.font} onChange={(e) => patch({ font: e.target.value as "sans" | "serif" })}>
                <option value="sans">Sans</option>
                <option value="serif">Serif</option>
              </select>
            </label>
            <Swatches label="Color" colors={TEXT_COLORS} value={draft.color} onChange={(color) => patch({ color })} />
          </div>
          <label className="f-check">
            <input type="checkbox" checked={draft.skipFirst} onChange={(e) => patch({ skipFirst: e.target.checked })} />
            La primera página es una portada: sin encabezado ni número
          </label>
        </div>
      </div>
    </Dialog>
  );
}

/* ---------- Bates numbering ---------- */

/** Where the last numbered document ended: the next one goes on from there. */
export const BATES_KEY = "pliego.bates";
export type BatesMemory = Bates & { next: number; last: string };

export function rememberedBates(): BatesMemory | null {
  try {
    const m = JSON.parse(localStorage.getItem(BATES_KEY) ?? "null") as BatesMemory | null;
    return m && typeof m.next === "number" ? m : null;
  } catch {
    return null;
  }
}

const POSITIONS: Array<{ slot: Slot; label: string }> = [
  { slot: "tl", label: "Arriba a la izquierda" },
  { slot: "tc", label: "Arriba al centro" },
  { slot: "tr", label: "Arriba a la derecha" },
  { slot: "bl", label: "Abajo a la izquierda" },
  { slot: "bc", label: "Abajo al centro" },
  { slot: "br", label: "Abajo a la derecha" },
];

export function BatesDialog({
  open,
  value,
  header,
  doc,
  page,
  index,
  total,
  onApply,
  onClose,
}: {
  open: boolean;
  value: Bates | null;
  /** The header and footer: a code in a corner they already use would sit on top of them. */
  header: HeaderFooter | null;
  doc: SourceDoc | undefined;
  page: PageRef | undefined;
  index: number;
  total: number;
  onApply: (b: Bates | null) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<Bates>(DEFAULT_BATES);
  const [memory, setMemory] = useState<BatesMemory | null>(null);
  useEffect(() => {
    if (!open) return;
    const m = rememberedBates();
    setMemory(m);
    if (value) setDraft(value);
    else if (m) {
      const { next, last: _l, ...style } = m;
      setDraft({ ...DEFAULT_BATES, ...style, start: next });
    } else setDraft(DEFAULT_BATES);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const patch = (p: Partial<Bates>) => setDraft((d) => ({ ...d, ...p }));
  const clash = !!header?.slots[draft.slot]?.trim();
  const first = batesCode(draft, 0);
  const lastCode = batesCode(draft, Math.max(0, total - 1));
  const goesOn = !value && memory && draft.start === memory.next && draft.prefix === memory.prefix && draft.suffix === memory.suffix;

  return (
    <Dialog
      open={open}
      title="Numeración Bates"
      onClose={onClose}
      wide
      footer={
        <>
          {value && (
            <button type="button" className="btn btn-quiet f-left" onClick={() => onApply(null)}>
              Quitar la numeración
            </button>
          )}
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary" onClick={() => onApply(draft)}>
            Numerar todas las páginas
          </button>
        </>
      }
    >
      <div className="dlg-split">
        {doc && page && <Preview doc={doc} page={page} index={index} total={total} bates={draft} />}
        <div className="f-stack">
          <p className="f-hint">Cada página lleva un código único, como en los expedientes legales. El número sigue de una página a la siguiente.</p>
          <div className="f-grid3">
            <label className="f-field">
              <span className="f-label">Prefijo</span>
              <input className="f-input" value={draft.prefix} maxLength={24} placeholder="EXP-" onChange={(e) => patch({ prefix: e.target.value })} />
            </label>
            <NumberField label="Primer número" min={0} max={999999999} value={draft.start} onChange={(start) => patch({ start: Math.round(start) })} />
            <label className="f-field">
              <span className="f-label">Sufijo</span>
              <input className="f-input" value={draft.suffix} maxLength={24} onChange={(e) => patch({ suffix: e.target.value })} />
            </label>
          </div>
          <div className="f-grid3">
            <NumberField label="Dígitos" min={1} max={12} value={draft.digits} onChange={(digits) => patch({ digits: Math.round(digits) })} />
            <NumberField label="Tamaño" suffix="pt" min={5} max={36} value={draft.size} onChange={(size) => patch({ size })} />
            <NumberField label="Margen" suffix="mm" min={2} max={60} value={Math.round((draft.margin / MM) * 10) / 10} onChange={(mm) => patch({ margin: mm * MM })} />
          </div>
          <p className="f-hint bates-range" aria-live="polite">
            {total > 1 ? (
              <>
                De <strong>{first}</strong> a <strong>{lastCode}</strong>
              </>
            ) : (
              <strong>{first}</strong>
            )}
            {goesOn && <> · sigue del último documento numerado, que terminó en {memory!.last}</>}
          </p>
          <div className="f-field">
            <span className="f-label" id="bates-pos">
              Lugar
            </span>
            <div className="f-chips" role="radiogroup" aria-labelledby="bates-pos">
              {POSITIONS.map((p) => (
                <button key={p.slot} type="button" role="radio" className="chip" aria-checked={draft.slot === p.slot} onClick={() => patch({ slot: p.slot })}>
                  {p.label}
                </button>
              ))}
            </div>
          </div>
          {clash && (
            <p className="f-error" role="status">
              El encabezado o pie ya tiene texto en ese lugar. Elige otro para que no se encimen.
            </p>
          )}
          <div className="f-row">
            <label className="f-field">
              <span className="f-label">Letra</span>
              <select className="f-input" value={draft.font} onChange={(e) => patch({ font: e.target.value as "sans" | "serif" })}>
                <option value="sans">Sans</option>
                <option value="serif">Serif</option>
              </select>
            </label>
            <Swatches label="Color" colors={TEXT_COLORS} value={draft.color} onChange={(color) => patch({ color })} />
            <label className="f-check">
              <input type="checkbox" checked={draft.bold} onChange={(e) => patch({ bold: e.target.checked })} />
              Negrita
            </label>
          </div>
        </div>
      </div>
    </Dialog>
  );
}

/* ---------- Watermark ---------- */

const WATERMARK_COLORS = [
  { value: "#c62828", name: "Rojo" },
  { value: "#6b7280", name: "Gris" },
  { value: "#1d4ed8", name: "Azul" },
  { value: "#1f1f1f", name: "Negro" },
];

export function WatermarkDialog({
  open,
  value,
  doc,
  page,
  index,
  total,
  onApply,
  onClose,
}: {
  open: boolean;
  value: Watermark | null;
  doc: SourceDoc | undefined;
  page: PageRef | undefined;
  index: number;
  total: number;
  onApply: (w: Watermark | null) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<Watermark>(DEFAULT_WATERMARK);
  useEffect(() => {
    if (open) setDraft(value ?? DEFAULT_WATERMARK);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const patch = (p: Partial<Watermark>) => setDraft((d) => ({ ...d, ...p }));
  const empty = !draft.text.trim();

  return (
    <Dialog
      open={open}
      title="Marca de agua"
      onClose={onClose}
      wide
      footer={
        <>
          {value && (
            <button type="button" className="btn btn-quiet f-left" onClick={() => onApply(null)}>
              Quitar de todas las páginas
            </button>
          )}
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary" onClick={() => onApply(empty ? null : draft)} disabled={empty && !value}>
            Aplicar a todas las páginas
          </button>
        </>
      }
    >
      <div className="dlg-split">
        {doc && page && <Preview doc={doc} page={page} index={index} total={total} watermark={empty ? null : draft} />}
        <div className="f-stack">
          <label className="f-field">
            <span className="f-label">Texto</span>
            <input className="f-input" value={draft.text} maxLength={60} onChange={(e) => patch({ text: e.target.value })} autoFocus />
          </label>
          <div className="f-chips" role="group" aria-label="Textos frecuentes">
            {["BORRADOR", "CONFIDENCIAL", "COPIA", "MUESTRA", "NO VÁLIDO"].map((t) => (
              <button key={t} type="button" className="chip" aria-pressed={draft.text === t} onClick={() => patch({ text: t })}>
                {t}
              </button>
            ))}
          </div>
          <div className="f-row">
            <Swatches label="Color" colors={WATERMARK_COLORS} value={draft.color} onChange={(color) => patch({ color })} />
            <NumberField label="Tamaño" suffix="pt" min={12} max={200} value={draft.size} onChange={(size) => patch({ size })} />
          </div>
          <label className="f-field">
            <span className="f-label">Transparencia: {Math.round((1 - draft.opacity) * 100)} %</span>
            <input
              type="range"
              min={40}
              max={95}
              step={5}
              value={Math.round((1 - draft.opacity) * 100)}
              onChange={(e) => patch({ opacity: 1 - Number(e.target.value) / 100 })}
            />
          </label>
          <fieldset className="f-choice">
            <legend className="f-label">Dirección</legend>
            <label>
              <input type="radio" name="wm-angle" checked={draft.angle === 45} onChange={() => patch({ angle: 45 })} /> En diagonal
            </label>
            <label>
              <input type="radio" name="wm-angle" checked={draft.angle === 0} onChange={() => patch({ angle: 0 })} /> Horizontal
            </label>
          </fieldset>
          <p className="f-hint">Si el texto no cabe, se hace más pequeño en cada página.</p>
        </div>
      </div>
    </Dialog>
  );
}

/* ---------- Split ---------- */

export function SplitDialog({
  open,
  pages,
  bookmarks,
  busy,
  onSplit,
  onClose,
}: {
  open: boolean;
  pages: PageRef[];
  bookmarks: Bookmark[];
  busy: string | null;
  onSplit: (parts: Part[]) => void;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<SplitMode["kind"]>("every");
  const [every, setEvery] = useState(1);
  const [ranges, setRanges] = useState("");
  const ids = useMemo(() => pages.map((p) => p.id), [pages]);
  const hasTop = bookmarks.some((b) => b.level === 0 && ids.includes(b.pageId));

  useEffect(() => {
    if (!open) return;
    // Bookmarks only when they really cut the file in parts.
    const byMarks = hasTop ? splitParts({ kind: "bookmarks" }, pages.length, bookmarks, ids) : null;
    setKind(byMarks && "parts" in byMarks && byMarks.parts.length > 1 ? "bookmarks" : "every");
    setEvery(Math.max(1, Math.ceil(pages.length / 2)));
    setRanges("");
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const mode: SplitMode = kind === "every" ? { kind, n: every } : kind === "ranges" ? { kind, text: ranges } : { kind };
  const result = splitParts(mode, pages.length, bookmarks, ids);
  const parts = "parts" in result ? result.parts : [];
  const error = "error" in result && (kind !== "ranges" || ranges.trim()) ? result.error : null;
  const shown = parts.slice(0, 8);

  return (
    <Dialog
      open={open}
      title="Dividir en varios PDF"
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary" disabled={!!busy || parts.length < 2} onClick={() => onSplit(parts)}>
            {busy ? "Preparando…" : parts.length > 1 ? `Descargar ${parts.length} PDF en un ZIP` : "Descargar"}
          </button>
        </>
      }
    >
      <div className="f-stack">
        <fieldset className="f-choice f-choice-rows">
          <legend className="f-label">Cómo dividir las {pages.length} páginas</legend>
          <label>
            <input type="radio" name="split" checked={kind === "every"} onChange={() => setKind("every")} /> Cada
            <input
              className="f-input f-inline"
              type="number"
              min={1}
              max={pages.length}
              aria-label="Páginas de cada parte"
              value={every}
              onFocus={() => setKind("every")}
              onChange={(e) => setEvery(Number(e.target.value))}
            />
            páginas
          </label>
          <label>
            <input type="radio" name="split" checked={kind === "ranges"} onChange={() => setKind("ranges")} /> Por rangos
            <input
              className="f-input f-inline-wide"
              aria-label="Rangos de páginas"
              placeholder="1-3, 4-8, 9-"
              value={ranges}
              onFocus={() => setKind("ranges")}
              onChange={(e) => setRanges(e.target.value)}
              aria-invalid={kind === "ranges" && !!error}
              aria-describedby={kind === "ranges" && error ? "split-error" : undefined}
            />
          </label>
          {hasTop && (
            <label>
              <input type="radio" name="split" checked={kind === "bookmarks"} onChange={() => setKind("bookmarks")} /> En cada marcador de primer nivel
            </label>
          )}
          <label>
            <input type="radio" name="split" checked={kind === "single"} onChange={() => setKind("single")} /> Una página por archivo
          </label>
        </fieldset>
        {error ? (
          <p id="split-error" className="f-error" role="alert">
            {error}
          </p>
        ) : parts.length ? (
          <div className="split-list" aria-live="polite">
            <p className="f-label">{parts.length === 1 ? "Queda un solo archivo: elige partes más pequeñas." : `Se crearán ${parts.length} archivos:`}</p>
            <ol>
              {shown.map((p, i) => (
                <li key={i}>
                  {p.title ? `${p.title}: ` : ""}
                  {partLabel(p)}
                </li>
              ))}
            </ol>
            {parts.length > shown.length && <p className="f-hint">y {parts.length - shown.length} más.</p>}
          </div>
        ) : null}
        <p className="f-hint">Cada archivo lleva las anotaciones, el encabezado y la marca de agua de sus páginas, con su propia numeración. El documento abierto no cambia.</p>
      </div>
    </Dialog>
  );
}

/* ---------- Properties ---------- */

export function PropertiesDialog({ open, meta, pages, file, onApply, onClose }: { open: boolean; meta: Meta; pages: number; file: string; onApply: (m: Meta) => void; onClose: () => void }) {
  const [draft, setDraft] = useState(meta);
  useEffect(() => {
    if (open) setDraft(meta);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const field = (key: keyof Meta, label: string, hint?: string) => (
    <label className="f-field">
      <span className="f-label">{label}</span>
      <input className="f-input" value={draft[key]} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} placeholder={hint} />
    </label>
  );
  return (
    <Dialog
      open={open}
      title="Propiedades del documento"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" form="props-form" className="btn btn-primary">
            Guardar propiedades
          </button>
        </>
      }
    >
      <form
        id="props-form"
        className="f-stack"
        onSubmit={(e) => {
          e.preventDefault();
          onApply(draft);
        }}
      >
        <p className="f-hint">
          Se guardan dentro del PDF y las muestran los lectores y los buscadores. {file}, {pages === 1 ? "1 página" : `${pages} páginas`}.
        </p>
        {field("title", "Título", file)}
        {field("author", "Autor")}
        {field("subject", "Asunto")}
        {field("keywords", "Palabras clave", "separadas por comas")}
      </form>
    </Dialog>
  );
}

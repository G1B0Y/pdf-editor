import { useEffect, useId, useState } from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  CircleDot,
  Copy,
  List,
  PenLine,
  SquareCheck,
  Text,
  Trash2,
  Type,
  X,
} from "lucide-react";
import type { PageRef } from "../store";
import type { FieldValue } from "./fields";
import { CALC_OPS, DATE_PATTERNS, KIND_LABELS, type CalcOp, type FieldDef, type Format, uniqueFields } from "./model";

type Props = {
  open: boolean;
  all: FieldDef[];
  pages: PageRef[];
  selected: FieldDef | null;
  onSelect: (id: string | null) => void;
  onChange: (id: string, patch: Partial<FieldDef>) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onMove: (id: string, dir: -1 | 1) => void;
  onClose: () => void;
};

export function kindLabel(f: FieldDef) {
  if (f.kind === "text") return f.format?.type === "date" ? "Fecha" : f.multiline ? "Párrafo" : "Texto";
  return KIND_LABELS[f.kind];
}

export function KindIcon({ f, size = 16 }: { f: FieldDef; size?: number }) {
  const Icon =
    f.kind === "checkbox"
      ? SquareCheck
      : f.kind === "radio"
        ? CircleDot
        : f.kind === "combo"
          ? ChevronDown
          : f.kind === "list"
            ? List
            : f.kind === "signature"
              ? PenLine
              : f.format?.type === "date"
                ? CalendarDays
                : f.multiline
                  ? Text
                  : Type;
  return <Icon size={size} aria-hidden="true" />;
}

/** The form's fields: a list in Tab order, page by page; with one chosen, its settings. */
export function FieldPanel({ open, all, pages, selected, onSelect, onChange, onDuplicate, onDelete, onMove, onClose }: Props) {
  if (!open) return null;
  const order = new Map(pages.map((p, i) => [p.id, i]));
  return (
    <aside className="comments fieldpanel" aria-label="Campos del formulario">
      <header className="comments-head">
        {selected ? (
          <button type="button" className="fp-back" onClick={() => onSelect(null)}>
            <ChevronLeft size={16} aria-hidden="true" />
            Todos los campos
          </button>
        ) : (
          <h2>
            Campos <span className="comments-count">{uniqueFields(all).length}</span>
          </h2>
        )}
        <button type="button" className="icon-btn" aria-label="Cerrar el panel de campos" onClick={onClose}>
          <X size={16} aria-hidden="true" />
        </button>
      </header>
      {selected ? (
        <Settings key={selected.id} f={selected} all={all} page={(order.get(selected.pageId) ?? 0) + 1} onChange={(p) => onChange(selected.id, p)} onDuplicate={() => onDuplicate(selected.id)} onDelete={() => onDelete(selected.id)} />
      ) : all.length === 0 ? (
        <p className="comments-empty">
          Aún no hay campos. Elige un tipo de campo en la barra de la izquierda y haz clic en la página, o usa Detectar campos para que Pliego los
          busque en las líneas y casillas vacías.
        </p>
      ) : (
        <ol className="comments-list fp-list">
          {pages.map((p) => {
            const list = all.filter((f) => f.pageId === p.id);
            if (!list.length) return null;
            return (
              <li key={p.id} className="fp-page">
                <h3 className="fp-page-title">Página {(order.get(p.id) ?? 0) + 1}</h3>
                <ol>
                  {list.map((f, i) => (
                    <li key={f.id} className="fp-row">
                      <button type="button" className="fp-go" onClick={() => onSelect(f.id)}>
                        <KindIcon f={f} />
                        <span className="fp-name">{f.kind === "radio" ? `${f.name}: ${f.onValue}` : f.name}</span>
                        {f.required && <span className="fp-req">Obligatorio</span>}
                      </button>
                      <button type="button" className="icon-btn fp-step" aria-label={`Subir ${f.name}`} disabled={i === 0} onClick={() => onMove(f.id, -1)}>
                        <ArrowUp size={14} aria-hidden="true" />
                      </button>
                      <button type="button" className="icon-btn fp-step" aria-label={`Bajar ${f.name}`} disabled={i === list.length - 1} onClick={() => onMove(f.id, 1)}>
                        <ArrowDown size={14} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ol>
              </li>
            );
          })}
        </ol>
      )}
    </aside>
  );
}

/** A text box that saves when you leave it (or press Enter), so undo steps through whole changes. */
function Draft({ label, value, onCommit, multiline, hint, type = "text", ...rest }: { label: string; value: string; onCommit: (v: string) => void; multiline?: boolean; hint?: string; type?: string; min?: number; placeholder?: string }) {
  const [v, setV] = useState(value);
  const id = useId();
  useEffect(() => setV(value), [value]);
  const commit = () => v !== value && onCommit(v);
  const described = hint ? `${id}-hint` : undefined;
  return (
    <div className="f-field">
      <label className="f-label" htmlFor={id}>
        {label}
      </label>
      {multiline ? (
        <textarea id={id} className="f-input fp-area" value={v} rows={4} aria-describedby={described} onChange={(e) => setV(e.target.value)} onBlur={commit} />
      ) : (
        <input
          id={id}
          className="f-input"
          type={type}
          value={v}
          aria-describedby={described}
          {...rest}
          onChange={(e) => setV(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
            if (e.key === "Escape") setV(value);
          }}
        />
      )}
      {hint && (
        <span className="f-hint" id={described}>
          {hint}
        </span>
      )}
    </div>
  );
}

function Check({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className="f-check">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

type FormatChoice = "none" | "number" | "currency" | "percent" | "date" | "email" | "phone";
const FORMAT_CHOICES: Array<{ value: FormatChoice; label: string }> = [
  { value: "none", label: "Cualquier texto" },
  { value: "number", label: "Número" },
  { value: "currency", label: "Moneda" },
  { value: "percent", label: "Porcentaje" },
  { value: "date", label: "Fecha" },
  { value: "email", label: "Correo" },
  { value: "phone", label: "Teléfono" },
];

function choiceOf(f: Format | null): FormatChoice {
  if (!f) return "none";
  if (f.type === "number") return f.symbol ? "currency" : "number";
  return f.type;
}

function formatFor(choice: FormatChoice, prev: Format | null): Format | null {
  const decimals = prev && "decimals" in prev ? prev.decimals : 2;
  const sep = prev && "sep" in prev ? prev.sep : 0;
  switch (choice) {
    case "none":
      return null;
    case "number":
      return { type: "number", decimals: prev?.type === "number" ? decimals : 0, sep, symbol: "" };
    case "currency":
      return { type: "number", decimals, sep, symbol: prev?.type === "number" && prev.symbol ? prev.symbol : "S/" };
    case "percent":
      return { type: "percent", decimals: prev?.type === "percent" ? decimals : 0, sep };
    case "date":
      return { type: "date", pattern: prev?.type === "date" ? prev.pattern : "dd/mm/yyyy" };
    case "email":
      return { type: "email" };
    case "phone":
      return { type: "phone" };
  }
}

const FONT_SIZES = [0, 8, 9, 10, 11, 12, 14, 16, 18, 20, 24];
const LIGHT = "#eef2f7";

function Settings({
  f,
  all,
  page,
  onChange,
  onDuplicate,
  onDelete,
}: {
  f: FieldDef;
  all: FieldDef[];
  page: number;
  onChange: (p: Partial<FieldDef>) => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const isText = f.kind === "text";
  const choice = choiceOf(f.format);
  // Text fields that hold numbers can feed a calculation (any text field can, in fact: empty ones count as nothing).
  const sources = uniqueFields(all).filter((x) => x.kind === "text" && x.key !== f.key);
  const initialText = typeof f.initial === "string" ? f.initial : "";
  return (
    <div className="fp-settings">
      <p className="fp-kind">
        <KindIcon f={f} />
        <span>{kindLabel(f)}</span>
        <span className="fp-where">Página {page}</span>
      </p>

      <Draft
        label={f.kind === "radio" ? "Grupo" : "Nombre"}
        value={f.name}
        onCommit={(name) => name.trim() && onChange({ name: name.trim() })}
        hint={f.kind === "radio" ? "Las opciones con el mismo grupo se excluyen entre sí." : "Identifica el campo al exportar o importar los datos."}
      />
      {f.kind === "radio" && <Draft label="Valor de esta opción" value={f.onValue} onCommit={(v) => v.trim() && onChange({ onValue: v.trim() })} />}
      <Draft label="Texto de ayuda (opcional)" value={f.tooltip} onCommit={(tooltip) => onChange({ tooltip })} hint="Aparece al pasar el puntero y lo leen los lectores de pantalla." />

      <div className="fp-checks">
        {f.kind !== "signature" && <Check label="Obligatorio" checked={f.required} onChange={(required) => onChange({ required })} />}
        <Check label="Solo lectura" checked={f.readOnly} onChange={(readOnly) => onChange({ readOnly })} />
      </div>

      {isText && (
        <section className="fp-group" aria-label="Contenido">
          <label className="f-field">
            <span className="f-label">Acepta</span>
            <select className="f-input" value={choice} onChange={(e) => onChange({ format: formatFor(e.target.value as FormatChoice, f.format) })}>
              {FORMAT_CHOICES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          {(f.format?.type === "number" || f.format?.type === "percent") && (
            <div className="f-grid2">
              <label className="f-field">
                <span className="f-label">Decimales</span>
                <select className="f-input" value={f.format.decimals} onChange={(e) => onChange({ format: { ...f.format, decimals: Number(e.target.value) } as Format })}>
                  {[0, 1, 2, 3, 4].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <label className="f-field">
                <span className="f-label">Separadores</span>
                <select className="f-input" value={f.format.sep} onChange={(e) => onChange({ format: { ...f.format, sep: Number(e.target.value) as 0 | 2 } as Format })}>
                  <option value={0}>1,234.56</option>
                  <option value={2}>1.234,56</option>
                </select>
              </label>
            </div>
          )}
          {f.format?.type === "number" && choice === "currency" && (
            <Draft label="Símbolo de la moneda" value={f.format.symbol} onCommit={(symbol) => onChange({ format: { ...(f.format as Format & { type: "number" }), symbol: symbol.trim() || "S/" } })} />
          )}
          {f.format?.type === "date" && (
            <label className="f-field">
              <span className="f-label">Escrita como</span>
              <select className="f-input" value={f.format.pattern} onChange={(e) => onChange({ format: { type: "date", pattern: e.target.value as (typeof DATE_PATTERNS)[number] } })}>
                {DATE_PATTERNS.map((p) => (
                  <option key={p} value={p}>
                    {p.replace("yyyy", "aaaa")}
                  </option>
                ))}
              </select>
            </label>
          )}

          <label className="f-field">
            <span className="f-label">Calcular</span>
            <select
              className="f-input"
              value={f.calc?.op ?? ""}
              onChange={(e) => {
                const op = e.target.value as CalcOp | "";
                onChange({
                  calc: op ? { op, fields: f.calc?.fields ?? [] } : null,
                  ...(op && !f.format ? { format: { type: "number", decimals: 2, sep: 0, symbol: "" } as Format } : {}),
                  ...(op ? { readOnly: true } : {}),
                });
              }}
            >
              <option value="">No, se escribe a mano</option>
              {CALC_OPS.map((c) => (
                <option key={c.op} value={c.op}>
                  {c.label} de otros campos
                </option>
              ))}
            </select>
          </label>
          {f.calc && (
            <fieldset className="fp-sources">
              <legend className="f-label">Con los campos</legend>
              {sources.length === 0 ? (
                <p className="f-hint">Añade otros campos de texto para usarlos aquí.</p>
              ) : (
                sources.map((s) => (
                  <Check
                    key={s.key}
                    label={s.name}
                    checked={f.calc!.fields.includes(s.name)}
                    onChange={(on) => onChange({ calc: { ...f.calc!, fields: on ? [...f.calc!.fields, s.name] : f.calc!.fields.filter((n) => n !== s.name) } })}
                  />
                ))
              )}
            </fieldset>
          )}

          {!f.calc && <Draft label="Valor inicial (opcional)" value={initialText} onCommit={(initial) => onChange({ initial })} />}
          <div className="fp-checks">
            <Check label="Varias líneas" checked={f.multiline} onChange={(multiline) => onChange({ multiline, ...(multiline ? { comb: false } : {}) })} />
          </div>
          <div className="f-grid2">
            <Draft label="Máximo de letras" type="number" min={0} value={f.maxLen ? String(f.maxLen) : ""} placeholder="Sin límite" onCommit={(v) => {
              const maxLen = Math.max(0, Math.floor(Number(v) || 0));
              onChange({ maxLen, ...(maxLen ? {} : { comb: false }) });
            }} />
            <div className="fp-checks fp-comb">
              <Check label="Una letra por casilla" checked={f.comb} disabled={!f.maxLen || f.multiline} onChange={(comb) => onChange({ comb })} />
            </div>
          </div>
        </section>
      )}

      {f.kind === "checkbox" && <Check label="Marcada al empezar" checked={f.initial === true} onChange={(on) => onChange({ initial: on })} />}
      {f.kind === "radio" && <Check label="Elegida al empezar" checked={f.initial === f.onValue} onChange={(on) => onChange({ initial: on ? f.onValue : "" })} />}

      {(f.kind === "combo" || f.kind === "list") && (
        <section className="fp-group" aria-label="Opciones">
          <Draft
            label="Opciones, una por línea"
            multiline
            value={f.options.map((o) => o.label).join("\n")}
            onCommit={(text) => {
              const labels = [...new Set(text.split("\n").map((l) => l.trim()).filter(Boolean))];
              const options = labels.map((label) => f.options.find((o) => o.label === label) ?? { value: label, label });
              const values = new Set(options.map((o) => o.value));
              const initial: FieldValue = Array.isArray(f.initial) ? f.initial.filter((v) => values.has(v)) : values.has(String(f.initial)) ? f.initial : "";
              onChange({ options, initial });
            }}
          />
          {f.kind === "combo" ? (
            <Check label="Permitir escribir otra respuesta" checked={f.editable} onChange={(editable) => onChange({ editable })} />
          ) : (
            <Check label="Permitir elegir varias" checked={f.multiSelect} onChange={(multiSelect) => onChange({ multiSelect })} />
          )}
          <label className="f-field">
            <span className="f-label">Elegida al empezar</span>
            <select
              className="f-input"
              value={Array.isArray(f.initial) ? (f.initial[0] ?? "") : String(f.initial ?? "")}
              onChange={(e) => onChange({ initial: f.kind === "list" ? (e.target.value ? [e.target.value] : []) : e.target.value })}
            >
              <option value="">Ninguna</option>
              {f.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        </section>
      )}

      <section className="fp-group" aria-label="Aspecto">
        {f.kind !== "signature" && f.kind !== "checkbox" && f.kind !== "radio" && (
          <div className="f-grid2">
            <label className="f-field">
              <span className="f-label">Tamaño de letra</span>
              <select className="f-input" value={f.fontSize} onChange={(e) => onChange({ fontSize: Number(e.target.value) })}>
                {FONT_SIZES.map((n) => (
                  <option key={n} value={n}>
                    {n ? `${n} pt` : "Automático"}
                  </option>
                ))}
              </select>
            </label>
            {isText && (
              <div className="f-field">
                <span className="f-label" id={`al-${f.id}`}>
                  Alineación
                </span>
                <div className="segmented-sm fp-align" role="radiogroup" aria-labelledby={`al-${f.id}`}>
                  {(
                    [
                      ["left", "Izquierda", AlignLeft],
                      ["center", "Centro", AlignCenter],
                      ["right", "Derecha", AlignRight],
                    ] as const
                  ).map(([v, label, Icon]) => (
                    <button key={v} type="button" role="radio" aria-checked={f.align === v} aria-label={label} title={label} onClick={() => onChange({ align: v })}>
                      <Icon size={14} aria-hidden="true" />
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
        <div className="fp-checks">
          <Check label="Borde" checked={!!f.border} onChange={(on) => onChange({ border: on ? { color: "#5f6672", width: 1 } : null })} />
          <Check label="Fondo gris claro" checked={!!f.background} onChange={(on) => onChange({ background: on ? LIGHT : null })} />
        </div>
      </section>

      <div className="fp-actions">
        <button type="button" className="btn btn-quiet" onClick={onDuplicate}>
          <Copy size={16} aria-hidden="true" /> {f.kind === "radio" ? "Añadir otra opción" : "Duplicar"}
        </button>
        <button type="button" className="btn btn-quiet fp-delete" onClick={onDelete}>
          <Trash2 size={16} aria-hidden="true" /> Eliminar
        </button>
      </div>
    </div>
  );
}

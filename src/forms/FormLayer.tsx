import { useEffect, useRef, useState } from "react";
import { PenLine } from "lucide-react";
import type { Fields, SourceDoc } from "../store";
import type { Ann, Box } from "../annotations/types";
import { bbox } from "../annotations/geometry";
import { fieldFontSize, fieldKey, pageWidgets, type FieldValue, type Widget } from "./fields";

type Props = {
  doc: SourceDoc;
  index: number;
  /** Page size in points as its own /Rotate shows it. */
  W: number;
  H: number;
  scale: number;
  rotation: number;
  values: Fields;
  /** Absent in thumbnails: the values are only shown. */
  onChange?: (key: string, value: FieldValue) => void;
  /** Fields take clicks only with the selection tool. */
  active?: boolean;
  highlight?: boolean;
  onSign?: (box: Box) => void;
  /** The page's annotations: a signature drawn in a signature field marks it as signed. */
  anns?: Ann[];
};

export function FormLayer({ doc, index, W, H, scale, rotation, values, onChange, active = false, highlight = true, onSign, anns }: Props) {
  const [widgets, setWidgets] = useState<Widget[]>([]);
  useEffect(() => {
    let live = true;
    pageWidgets(doc, index).then((w) => live && setWidgets(w));
    return () => {
      live = false;
    };
  }, [doc, index]);

  if (!widgets.length) return null;
  const transform = `translate(-50%, -50%) rotate(${rotation}deg) scale(${scale})`;
  const interactive = !!onChange;

  return (
    <div
      className="form-layer"
      data-active={interactive && active}
      data-highlight={interactive && highlight}
      style={{ width: W, height: H, transform }}
    >
      {widgets.map((w) => {
        if (w.kind === "signature" && anns?.some((a) => a.kind === "ink" && inside(bbox(a), w.box))) return null;
        const key = fieldKey(doc.id, w.name);
        const value = key in values ? values[key] : w.initial;
        const turned = w.turn % 180 !== 0;
        // The control is laid out upright, then turned into the box.
        const style: React.CSSProperties = {
          left: w.box.x + w.box.w / 2,
          top: w.box.y + w.box.h / 2,
          width: turned ? w.box.h : w.box.w,
          height: turned ? w.box.w : w.box.h,
          transform: `translate(-50%, -50%)${w.turn ? ` rotate(${w.turn}deg)` : ""}`,
          // pdf.js leaves fields out of the page image; their own frame and fill are drawn here.
          ...(w.border ? { border: `${w.border.width}px solid ${w.border.color}` } : {}),
          ...(w.background ? { backgroundColor: w.background } : {}),
        };
        return (
          <div key={w.id} className="fm" data-kind={w.kind} style={style}>
            {interactive ? (
              <Control w={w} fieldId={key} value={value} onChange={(v) => onChange!(key, v)} disabled={!active} onSign={onSign} />
            ) : (
              <StaticValue w={w} value={value} />
            )}
          </div>
        );
      })}
    </div>
  );
}

function textStyle(w: Widget): React.CSSProperties {
  return { fontSize: fieldFontSize(w), color: w.color, textAlign: w.align };
}

function Control({
  w,
  fieldId,
  value,
  onChange,
  disabled,
  onSign,
}: {
  w: Widget;
  fieldId: string;
  value: FieldValue;
  onChange: (v: FieldValue) => void;
  disabled: boolean;
  onSign?: (box: Box) => void;
}) {
  const label = w.name.split(".").pop() ?? w.name;
  const tab = disabled ? -1 : undefined;
  switch (w.kind) {
    case "text":
      return <TextControl w={w} label={label} value={String(value ?? "")} onChange={onChange} tabIndex={tab} />;
    case "checkbox":
      return (
        <input
          type="checkbox"
          className="fm-check"
          aria-label={label}
          checked={value === true}
          disabled={w.readOnly}
          tabIndex={tab}
          onChange={(e) => onChange(e.target.checked)}
        />
      );
    case "radio":
      return (
        <input
          type="radio"
          className="fm-radio"
          name={fieldId}
          aria-label={`${label}: ${w.onValue}`}
          checked={value === w.onValue}
          disabled={w.readOnly}
          tabIndex={tab}
          // A second click on the chosen option clears it, as in most PDF viewers.
          onClick={() => onChange(value === w.onValue ? "" : w.onValue)}
          onChange={() => undefined}
        />
      );
    case "combo":
      return (
        <select
          className="fm-input"
          aria-label={label}
          value={String(value ?? "")}
          disabled={w.readOnly}
          tabIndex={tab}
          style={textStyle(w)}
          onChange={(e) => onChange(e.target.value)}
        >
          {!w.options.some((o) => o.value === value) && <option value={String(value ?? "")}>{String(value ?? "")}</option>}
          {w.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    case "list":
      return (
        <select
          className="fm-input fm-list"
          aria-label={label}
          multiple={w.multiSelect}
          size={Math.max(2, w.options.length)}
          value={w.multiSelect ? (value as string[]) : ((value as string[])[0] ?? "")}
          disabled={w.readOnly}
          tabIndex={tab}
          style={textStyle(w)}
          onChange={(e) => onChange(Array.from(e.target.selectedOptions, (o) => o.value))}
        >
          {w.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    case "signature":
      return onSign ? (
        <button type="button" className="fm-sign" tabIndex={tab} onClick={() => onSign(w.box)}>
          <PenLine size={14} aria-hidden="true" />
          Firmar aquí
        </button>
      ) : null;
  }
}

/** Typing stays local until you leave the field, so undo steps through whole answers, not letters. */
function TextControl({
  w,
  label,
  value,
  onChange,
  tabIndex,
}: {
  w: Widget;
  label: string;
  value: string;
  onChange: (v: string) => void;
  tabIndex?: number;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  // Escape blurs the field to leave it; that blur must not save the text being thrown away.
  const discarding = useRef(false);
  const commit = () => {
    if (discarding.current) {
      discarding.current = false;
      return;
    }
    if (draft !== value) onChange(draft);
  };
  const common = {
    className: "fm-input",
    "aria-label": label,
    value: draft,
    readOnly: w.readOnly,
    maxLength: w.maxLen > 0 ? w.maxLen : undefined,
    spellCheck: true,
    tabIndex,
    style: {
      ...textStyle(w),
      ...(w.comb && w.maxLen > 0
        ? { letterSpacing: `calc(${(w.turn % 180 ? w.box.h : w.box.w) / w.maxLen}px - 0.6em)`, paddingLeft: "0.2em" }
        : {}),
    },
    onBlur: commit,
  };
  return w.multiline ? (
    <textarea
      {...common}
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          discarding.current = true;
          setDraft(value);
          (e.target as HTMLTextAreaElement).blur();
        }
      }}
    />
  ) : (
    <input
      {...common}
      type="text"
      onChange={(e) => setDraft(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          commit();
          (e.target as HTMLInputElement).blur();
        }
        if (e.key === "Escape") {
          discarding.current = true;
          setDraft(value);
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

// Filled values are part of the page picture (they also show inside the page thumbnails,
// whose names are just "Página N"), so they are drawn as generated content, not text.
function StaticValue({ w, value }: { w: Widget; value: FieldValue }) {
  switch (w.kind) {
    case "checkbox":
    case "radio": {
      const on = w.kind === "checkbox" ? value === true : value === w.onValue;
      const size = Math.min(w.box.w, w.box.h) * 0.8;
      return on ? (
        <span
          className="fm-static fm-static-mark"
          data-text={w.kind === "checkbox" ? "✓" : "●"}
          style={{ fontSize: size }}
        />
      ) : null;
    }
    case "signature":
      return null;
    default: {
      const text = Array.isArray(value)
        ? value.map((v) => w.options.find((o) => o.value === v)?.label ?? v).join(", ")
        : w.kind === "combo"
          ? (w.options.find((o) => o.value === value)?.label ?? String(value))
          : String(value);
      return text ? (
        <span className="fm-static" data-multiline={w.multiline} data-text={text} style={textStyle(w)} />
      ) : null;
    }
  }
}

function inside(a: Box, b: Box) {
  const cx = a.x + a.w / 2;
  const cy = a.y + a.h / 2;
  return cx >= b.x && cx <= b.x + b.w && cy >= b.y && cy <= b.y + b.h;
}

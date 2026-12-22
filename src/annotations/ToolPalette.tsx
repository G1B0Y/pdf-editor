import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Circle,
  Cloud,
  EyeOff,
  Highlighter,
  ImagePlus,
  Link2,
  MessageSquareQuote,
  MessageSquareText,
  Minus,
  MousePointer2,
  PenLine,
  Pentagon,
  Ruler,
  Signature,
  Spline,
  Square,
  SquareDashed,
  Stamp,
  Strikethrough,
  TextCursorInput,
  Type,
  Underline,
  Waypoints,
} from "lucide-react";
import type { Tool } from "./types";

type Entry = { tool: Tool; label: string; key?: string; Icon: typeof Type };
type Group = { group: "shapes" | "measure"; label: string; more: string; tools: Entry[] };

const SHAPES: Entry[] = [
  { tool: "rect", label: "Rectángulo", key: "U", Icon: Square },
  { tool: "ellipse", label: "Elipse", key: "O", Icon: Circle },
  { tool: "arrow", label: "Flecha", key: "A", Icon: ArrowUpRight },
  { tool: "line", label: "Línea", Icon: Minus },
  { tool: "polygon", label: "Polígono", key: "P", Icon: Pentagon },
  { tool: "polyline", label: "Línea quebrada", Icon: Spline },
  { tool: "cloud", label: "Nube", Icon: Cloud },
  { tool: "callout", label: "Llamada", key: "C", Icon: MessageSquareQuote },
];

const MEASURES: Entry[] = [
  { tool: "distance", label: "Distancia", key: "M", Icon: Ruler },
  { tool: "perimeter", label: "Perímetro", Icon: Waypoints },
  { tool: "area", label: "Área", Icon: SquareDashed },
];

const TOOLS: Array<Entry | Group> = [
  { tool: "select", label: "Seleccionar", key: "V", Icon: MousePointer2 },
  { tool: "edittext", label: "Editar texto e imágenes", key: "E", Icon: TextCursorInput },
  { tool: "highlight", label: "Resaltar", key: "H", Icon: Highlighter },
  { tool: "underline", label: "Subrayar", key: "S", Icon: Underline },
  { tool: "strike", label: "Tachar", key: "X", Icon: Strikethrough },
  { tool: "redact", label: "Censurar", key: "B", Icon: EyeOff },
  { tool: "text", label: "Texto", key: "T", Icon: Type },
  { tool: "note", label: "Nota", key: "N", Icon: MessageSquareText },
  { tool: "ink", label: "Dibujar", key: "D", Icon: PenLine },
  { group: "shapes", label: "Formas", more: "más formas", tools: SHAPES },
  { group: "measure", label: "Medir", more: "más medidas", tools: MEASURES },
  { tool: "image", label: "Imagen", key: "I", Icon: ImagePlus },
  { tool: "signature", label: "Firma", key: "F", Icon: Signature },
  { tool: "stamp", label: "Sello", key: "L", Icon: Stamp },
  { tool: "link", label: "Enlace", key: "K", Icon: Link2 },
];

/** Groups: pointer, the page's own text, marks on the text, writing, shapes and measures, things you bring in. */
const GROUP_ENDS = new Set<string>(["select", "edittext", "redact", "ink", "measure", "stamp"]);

const LAST_KEY = "pliego.lastTools";
function lastTools(): Record<Group["group"], Tool> {
  try {
    const v = JSON.parse(localStorage.getItem(LAST_KEY) ?? "{}");
    return {
      shapes: SHAPES.some((e) => e.tool === v.shapes) ? v.shapes : "rect",
      measure: MEASURES.some((e) => e.tool === v.measure) ? v.measure : "distance",
    };
  } catch {
    return { shapes: "rect", measure: "distance" };
  }
}

function Tip({ label, k, hint }: { label: string; k?: string; hint?: string }) {
  return (
    <span className="tip tip-right" aria-hidden="true">
      {label}
      {k && (
        <span className="kbd-group">
          <kbd>{k}</kbd>
        </span>
      )}
      {hint && <span className="tip-hint">{hint}</span>}
    </span>
  );
}

export function ToolPalette({ tool, onTool }: { tool: Tool; onTool: (t: Tool) => void }) {
  const [last, setLast] = useState(lastTools);
  const [open, setOpen] = useState<Group["group"] | null>(null);

  // Whichever way a tool of a group was chosen (a key, the list), the group's button shows it next time.
  useEffect(() => {
    for (const g of ["shapes", "measure"] as const) {
      const list = g === "shapes" ? SHAPES : MEASURES;
      if (list.some((e) => e.tool === tool) && last[g] !== tool) {
        const next = { ...last, [g]: tool };
        setLast(next);
        localStorage.setItem(LAST_KEY, JSON.stringify(next));
      }
    }
  }, [tool, last]);

  return (
    <div className="palette" role="toolbar" aria-label="Herramientas" aria-orientation="vertical">
      {TOOLS.map((item) => {
        if ("group" in item) {
          const current = item.tools.find((e) => e.tool === last[item.group]) ?? item.tools[0];
          const active = item.tools.some((e) => e.tool === tool);
          return (
            <span key={item.group} className="palette-slot" data-end={GROUP_ENDS.has(item.group)}>
              <GroupButton
                group={item}
                current={current}
                active={active}
                tool={tool}
                open={open === item.group}
                onOpen={(v) => setOpen(v ? item.group : null)}
                onTool={onTool}
              />
            </span>
          );
        }
        const { tool: t, label, key, Icon } = item;
        return (
          <span key={t} className="palette-slot" data-end={GROUP_ENDS.has(t)}>
            <button type="button" className="palette-btn" aria-label={label} aria-pressed={tool === t} onClick={() => onTool(t)}>
              <Icon size={18} strokeWidth={1.9} aria-hidden="true" />
              <Tip label={label} k={key} />
            </button>
          </span>
        );
      })}
    </div>
  );
}

/**
 * A button for a group of tools: it takes up the one used last; pressed again, it lists them all.
 * The list is a menu: arrows move through it, Enter picks, Escape closes it.
 */
function GroupButton({
  group,
  current,
  active,
  tool,
  open,
  onOpen,
  onTool,
}: {
  group: Group;
  current: Entry;
  active: boolean;
  tool: Tool;
  open: boolean;
  onOpen: (v: boolean) => void;
  onTool: (t: Tool) => void;
}) {
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const items = () => [...(list.current?.querySelectorAll<HTMLButtonElement>("[role=menuitemradio]") ?? [])];

  useEffect(() => {
    if (!open) return;
    const all = items();
    (all.find((b) => b.getAttribute("aria-checked") === "true") ?? all[0])?.focus();
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!list.current?.contains(t) && !btn.current?.contains(t)) onOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const Icon = current.Icon;
  return (
    <span className="palette-group">
      <button
        ref={btn}
        type="button"
        className="palette-btn"
        aria-label={`${group.label}: ${current.label}`}
        aria-pressed={active}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => (active ? onOpen(!open) : onTool(current.tool))}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight" || e.key === "ArrowDown") {
            e.preventDefault();
            onOpen(true);
          }
        }}
      >
        <Icon size={18} strokeWidth={1.9} aria-hidden="true" />
        <span className="palette-more" aria-hidden="true" />
        {!open && <Tip label={current.label} k={current.key} hint={active ? `Pulsa otra vez para ${group.more}` : undefined} />}
      </button>
      {open && (
        <div
          ref={list}
          className="palette-flyout"
          role="menu"
          aria-label={group.label}
          onKeyDown={(e) => {
            const all = items();
            const at = all.indexOf(document.activeElement as HTMLButtonElement);
            const go = (i: number) => all[(i + all.length) % all.length]?.focus();
            if (e.key === "ArrowDown" || e.key === "ArrowRight") go(at + 1);
            else if (e.key === "ArrowUp" || e.key === "ArrowLeft") go(at - 1);
            else if (e.key === "Home") go(0);
            else if (e.key === "End") go(all.length - 1);
            else if (e.key === "Escape" || e.key === "Tab") {
              onOpen(false);
              if (e.key === "Escape") btn.current?.focus();
              else return;
            } else return;
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          {group.tools.map(({ tool: t, label, key, Icon: I }) => (
            <button
              key={t}
              type="button"
              role="menuitemradio"
              aria-checked={tool === t}
              tabIndex={-1}
              aria-keyshortcuts={key?.toLowerCase()}
              className="palette-flyout-item"
              onClick={() => {
                onTool(t);
                onOpen(false);
                btn.current?.focus();
              }}
            >
              <I size={18} strokeWidth={1.9} aria-hidden="true" />
              <span>{label}</span>
              {key && <kbd aria-hidden="true">{key}</kbd>}
            </button>
          ))}
        </div>
      )}
    </span>
  );
}

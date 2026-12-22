import { CalendarDays, Check, ChevronDown, CircleDot, List, MousePointer2, PanelRight, PenLine, ScanSearch, SquareCheck, Text, Type } from "lucide-react";
import type { FieldTool } from "./model";

export const FIELD_TOOLS: Array<{ tool: FieldTool | "select"; label: string; key: string; Icon: typeof Type }> = [
  { tool: "select", label: "Seleccionar", key: "V", Icon: MousePointer2 },
  { tool: "text", label: "Texto", key: "T", Icon: Type },
  { tool: "paragraph", label: "Párrafo", key: "P", Icon: Text },
  { tool: "date", label: "Fecha", key: "D", Icon: CalendarDays },
  { tool: "checkbox", label: "Casilla", key: "C", Icon: SquareCheck },
  { tool: "radio", label: "Opción", key: "O", Icon: CircleDot },
  { tool: "combo", label: "Lista desplegable", key: "L", Icon: ChevronDown },
  { tool: "list", label: "Lista", key: "K", Icon: List },
  { tool: "signature", label: "Firma", key: "S", Icon: PenLine },
];

export const FIELD_KEYS: Record<string, FieldTool | "select"> = Object.fromEntries(FIELD_TOOLS.map((t) => [t.key.toLowerCase(), t.tool]));

/** The designer's tools: the pointer, then one tool per kind of field. */
export function FieldPalette({ tool, onTool }: { tool: FieldTool | "select"; onTool: (t: FieldTool | "select") => void }) {
  return (
    <div className="palette" role="toolbar" aria-label="Campos" aria-orientation="vertical">
      {FIELD_TOOLS.map(({ tool: t, label, key, Icon }) => (
        <span key={t} className="palette-slot" data-end={t === "select"}>
          <button type="button" className="palette-btn" aria-label={label} aria-pressed={tool === t} onClick={() => onTool(t)}>
            <Icon size={18} strokeWidth={1.9} aria-hidden="true" />
            <span className="tip tip-right" aria-hidden="true">
              {label}
              <span className="kbd-group">
                <kbd>{key}</kbd>
              </span>
            </span>
          </button>
        </span>
      ))}
    </div>
  );
}

function hint(tool: FieldTool | "select") {
  if (tool === "select") return "Arrastra un campo para moverlo. Sus esquinas cambian su tamaño.";
  if (tool === "radio") return "Cada clic añade una opción al grupo elegido.";
  return "Haz clic o arrastra en la página para poner el campo.";
}

type Props = {
  tool: FieldTool | "select";
  count: number;
  panel: boolean;
  detecting: boolean;
  onDetect: () => void;
  onPanel: () => void;
  onDone: () => void;
};

/** Shown while the form is designed: what the tool does, and the way out. */
export function DesignBar({ tool, count, panel, detecting, onDetect, onPanel, onDone }: Props) {
  return (
    <div className="propsbar designbar" data-state="open" role="toolbar" aria-label="Diseño del formulario">
      <span className="pb-hint designbar-hint">{hint(tool)}</span>
      <span className="pb-sep" aria-hidden="true" />
      <button type="button" className="pb-text" onClick={onDetect} disabled={detecting}>
        <ScanSearch size={16} aria-hidden="true" />
        <span className="designbar-detect">{detecting ? "Buscando…" : "Detectar campos"}</span>
      </button>
      <button type="button" className="pb-text" aria-pressed={panel} onClick={onPanel}>
        <PanelRight size={16} aria-hidden="true" />
        <span className="hide-sm">Campos</span> <span className="designbar-count">{count}</span>
      </button>
      <span className="pb-sep" aria-hidden="true" />
      <button type="button" className="pb-text pb-cta" onClick={onDone}>
        <Check size={16} aria-hidden="true" />
        Terminar
      </button>
    </div>
  );
}

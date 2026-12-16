import { ArrowUpRight, TextCursorInput, Circle, Highlighter, ImagePlus, MousePointer2, PenLine, Signature, Square, Type } from "lucide-react";
import type { Tool } from "./types";

const TOOLS: Array<{ tool: Tool; label: string; key: string; Icon: typeof Type }> = [
  { tool: "select", label: "Seleccionar", key: "V", Icon: MousePointer2 },
  { tool: "edittext", label: "Editar texto del PDF", key: "E", Icon: TextCursorInput },
  { tool: "text", label: "Texto", key: "T", Icon: Type },
  { tool: "highlight", label: "Resaltar", key: "H", Icon: Highlighter },
  { tool: "ink", label: "Dibujar", key: "D", Icon: PenLine },
  { tool: "rect", label: "Rectángulo", key: "U", Icon: Square },
  { tool: "ellipse", label: "Elipse", key: "O", Icon: Circle },
  { tool: "arrow", label: "Flecha", key: "A", Icon: ArrowUpRight },
  { tool: "image", label: "Imagen", key: "I", Icon: ImagePlus },
  { tool: "signature", label: "Firma", key: "F", Icon: Signature },
];

/** Groups: pointer, the page's own text, writing, shapes, things you bring in. */
const GROUP_ENDS = new Set<Tool>(["select", "edittext", "ink", "arrow"]);

export function ToolPalette({ tool, onTool }: { tool: Tool; onTool: (t: Tool) => void }) {
  return (
    <div className="palette" role="toolbar" aria-label="Herramientas" aria-orientation="vertical">
      {TOOLS.map(({ tool: t, label, key, Icon }) => (
        <span key={t} className="palette-slot" data-end={GROUP_ENDS.has(t)}>
          <button
            type="button"
            className="palette-btn"
            aria-label={label}
            aria-pressed={tool === t}
            onClick={() => onTool(t)}
          >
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

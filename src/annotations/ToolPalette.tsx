import {
  ArrowUpRight,
  Circle,
  EyeOff,
  Highlighter,
  ImagePlus,
  Link2,
  MessageSquareText,
  MousePointer2,
  PenLine,
  Signature,
  Square,
  Stamp,
  Strikethrough,
  TextCursorInput,
  Type,
  Underline,
} from "lucide-react";
import type { Tool } from "./types";

const TOOLS: Array<{ tool: Tool; label: string; key: string; Icon: typeof Type }> = [
  { tool: "select", label: "Seleccionar", key: "V", Icon: MousePointer2 },
  { tool: "edittext", label: "Editar texto e imágenes", key: "E", Icon: TextCursorInput },
  { tool: "highlight", label: "Resaltar", key: "H", Icon: Highlighter },
  { tool: "underline", label: "Subrayar", key: "S", Icon: Underline },
  { tool: "strike", label: "Tachar", key: "X", Icon: Strikethrough },
  { tool: "redact", label: "Censurar", key: "B", Icon: EyeOff },
  { tool: "text", label: "Texto", key: "T", Icon: Type },
  { tool: "note", label: "Nota", key: "N", Icon: MessageSquareText },
  { tool: "ink", label: "Dibujar", key: "D", Icon: PenLine },
  { tool: "rect", label: "Rectángulo", key: "U", Icon: Square },
  { tool: "ellipse", label: "Elipse", key: "O", Icon: Circle },
  { tool: "arrow", label: "Flecha", key: "A", Icon: ArrowUpRight },
  { tool: "image", label: "Imagen", key: "I", Icon: ImagePlus },
  { tool: "signature", label: "Firma", key: "F", Icon: Signature },
  { tool: "stamp", label: "Sello", key: "L", Icon: Stamp },
  { tool: "link", label: "Enlace", key: "K", Icon: Link2 },
];

/** Groups: pointer, the page's own text, marks on the text, writing, shapes, things you bring in. */
const GROUP_ENDS = new Set<Tool>(["select", "edittext", "redact", "ink", "arrow", "stamp"]);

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

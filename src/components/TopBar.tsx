import { LockKeyhole, Shrink, ChevronDown, Download, Eye, FileCog, FilePlus2, Keyboard, LayoutGrid, MessageSquareText, Minus, Plus, Redo2, Rows3, Search, Undo2, X } from "lucide-react";
import { Menu, type MenuItem } from "./Menu";
import { IconButton } from "./IconButton";
import { Wordmark } from "./Welcome";
import { modKey } from "../lib/presence";
import { pagesLabel } from "../lib/format";

export type View = "read" | "organize";

type Props = {
  name: string;
  pageCount: number;
  dirty: boolean;
  view: View;
  zoomLabel: string;
  canUndo: boolean;
  canRedo: boolean;
  saving: boolean;
  onView: (v: View) => void;
  onUndo: () => void;
  onRedo: () => void;
  onZoom: (dir: 1 | -1) => void;
  onZoomFit: () => void;
  onAdd: () => void;
  onDownload: () => void;
  onClose: () => void;
  onShortcuts: () => void;
  searching: boolean;
  onSearch: () => void;
  comments: { open: boolean; count: number };
  onComments: () => void;
  /** Tools for pages and the document as a whole. */
  docMenu: MenuItem[];
  /** How the pages are shown to read: one or two at a time, at night, full screen. */
  viewMenu: MenuItem[];
  /** The download is protected with a password or limits. */
  locked?: boolean;
  /** The download is made lighter. */
  lighter?: boolean;
};

export function TopBar(p: Props) {
  return (
    <header className="topbar">
      <div className="topbar-start">
        <Wordmark />
        <span className="topbar-rule" aria-hidden="true" />
        <div className="docmeta">
          <span className="docname" title={p.name}>
            {p.locked && <LockKeyhole size={12} className="doc-lock" aria-label="Se descarga con contraseña" role="img" />}
            {p.lighter && <Shrink size={12} className="doc-lock" aria-label="Se descarga con el tamaño reducido" role="img" />}
            {p.name}
          </span>
          <span className="docstate" title={`${pagesLabel(p.pageCount)}, ${p.dirty ? "con cambios sin descargar" : "sin cambios"}`}>
            {pagesLabel(p.pageCount)}, {p.dirty ? "con cambios sin descargar" : "sin cambios"}
          </span>
        </div>
      </div>

      <div className="topbar-mid">
        <div className="segmented" role="radiogroup" aria-label="Vista">
          <button
            type="button"
            role="radio"
            aria-checked={p.view === "read"}
            onClick={() => p.onView("read")}
          >
            <Rows3 size={16} aria-hidden="true" />
            Leer
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={p.view === "organize"}
            onClick={() => p.onView("organize")}
          >
            <LayoutGrid size={16} aria-hidden="true" />
            Ordenar
          </button>
        </div>
      </div>

      <div className="topbar-end">
        <div className="group">
          <IconButton label="Deshacer" shortcut={[modKey, "Z"]} onClick={p.onUndo} disabled={!p.canUndo}>
            <Undo2 size={18} aria-hidden="true" />
          </IconButton>
          <IconButton label="Rehacer" shortcut={[modKey, "Shift", "Z"]} onClick={p.onRedo} disabled={!p.canRedo}>
            <Redo2 size={18} aria-hidden="true" />
          </IconButton>
        </div>

        {p.view === "read" && (
          <div className="group">
            <IconButton label="Buscar" shortcut={[modKey, "F"]} onClick={p.onSearch} aria-pressed={p.searching}>
              <Search size={18} aria-hidden="true" />
            </IconButton>
            <IconButton
              label={p.comments.count ? `Comentarios (${p.comments.count})` : "Comentarios"}
              onClick={p.onComments}
              aria-pressed={p.comments.open}
              className="has-count"
            >
              <MessageSquareText size={18} aria-hidden="true" />
              {p.comments.count > 0 && (
                // Drawn by CSS: the button's text stays its name, for those who speak to it.
                <span className="count-badge" aria-hidden="true" data-count={p.comments.count > 99 ? "99+" : p.comments.count} />
              )}
            </IconButton>
          </div>
        )}

        {p.view === "read" && (
          <div className="group zoom">
            <IconButton label="Alejar" shortcut={[modKey, "−"]} onClick={() => p.onZoom(-1)}>
              <Minus size={18} aria-hidden="true" />
            </IconButton>
            <button type="button" className="zoom-value" onClick={p.onZoomFit} aria-label={`Zoom ${p.zoomLabel}. Ajustar al ancho`}>
              {p.zoomLabel}
            </button>
            <IconButton label="Acercar" shortcut={[modKey, "+"]} onClick={() => p.onZoom(1)}>
              <Plus size={18} aria-hidden="true" />
            </IconButton>
          </div>
        )}

        {p.view === "read" && (
          <Menu
            label="Ver"
            className="view-menu"
            items={p.viewMenu}
            button={
              <>
                <Eye size={16} aria-hidden="true" />
                <span className="hide-sm hide-md">Ver</span>
              </>
            }
          />
        )}

        <div className="group">
          <IconButton label="Atajos de teclado" shortcut={["?"]} onClick={p.onShortcuts} className="hide-sm">
            <Keyboard size={18} aria-hidden="true" />
          </IconButton>
          <IconButton label="Cerrar documento" onClick={p.onClose}>
            <X size={18} aria-hidden="true" />
          </IconButton>
        </div>

        <Menu
          label="Documento"
          items={p.docMenu}
          button={
            <>
              <FileCog size={16} aria-hidden="true" />
              <span className="hide-sm">Documento</span>
              <ChevronDown size={14} aria-hidden="true" className="hide-sm" />
            </>
          }
        />
        <button type="button" className="btn btn-quiet hide-xs" onClick={p.onAdd} aria-label="Añadir PDF" title="Añadir PDF al final">
          <FilePlus2 size={16} aria-hidden="true" />
          <span className="hide-sm hide-md">Añadir PDF</span>
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={p.onDownload}
          disabled={p.saving || p.pageCount === 0}
          aria-label={p.saving ? "Preparando el PDF" : "Descargar PDF"}
        >
          <Download size={16} aria-hidden="true" />
          <span className="hide-sm">{p.saving ? "Preparando…" : "Descargar PDF"}</span>
        </button>
      </div>
    </header>
  );
}

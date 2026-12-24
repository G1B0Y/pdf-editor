import { useEffect, useRef, useState, type ReactNode } from "react";
import { Copy, FileOutput, RotateCcw, RotateCw, Trash2, X } from "lucide-react";
import { usePresence } from "../lib/presence";
import { Kbd } from "./IconButton";
import { pagesLabel } from "../lib/format";

/* ---------- Selection bar ---------- */

type BarProps = {
  count: number;
  onRotate: (d: 90 | -90) => void;
  onDuplicate: () => void;
  onExtract: () => void;
  onRemove: () => void;
  onClear: () => void;
};

export function SelectionBar({ count, onRotate, onDuplicate, onExtract, onRemove, onClear }: BarProps) {
  const last = useRef(count);
  if (count > 0) last.current = count;
  const { mounted, state } = usePresence(count > 0);
  if (!mounted) return null;
  const n = last.current;

  return (
    <div className="selbar" data-state={state} role="toolbar" aria-label="Acciones de las páginas seleccionadas">
      <span className="selbar-count" aria-live="polite">
        {n === 1 ? "1 página seleccionada" : `${n} páginas seleccionadas`}
      </span>
      <span className="selbar-sep" aria-hidden="true" />
      <button type="button" className="selbar-btn" onClick={() => onRotate(-90)}>
        <RotateCcw size={16} aria-hidden="true" /> Girar a la izquierda
      </button>
      <button type="button" className="selbar-btn" onClick={() => onRotate(90)}>
        <RotateCw size={16} aria-hidden="true" /> Girar a la derecha
      </button>
      <button type="button" className="selbar-btn" onClick={onDuplicate}>
        <Copy size={16} aria-hidden="true" /> Duplicar
      </button>
      <button type="button" className="selbar-btn" onClick={onExtract}>
        <FileOutput size={16} aria-hidden="true" /> Extraer
      </button>
      <button type="button" className="selbar-btn selbar-danger" onClick={onRemove}>
        <Trash2 size={16} aria-hidden="true" /> Eliminar
      </button>
      <button type="button" className="selbar-close" onClick={onClear} aria-label="Quitar la selección">
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

/* ---------- Toast ---------- */

export type ToastData = {
  id: number;
  message: string;
  tone?: "info" | "error";
  action?: { label: string; run: () => void };
  /** Stays until acted on or closed. */
  sticky?: boolean;
  /** The history step the action belongs to: the toast goes away once history moves on. */
  version?: number;
};

export function Toast({ toast, onDone }: { toast: ToastData | null; onDone: () => void }) {
  const last = useRef<ToastData | null>(toast);
  if (toast) last.current = toast;
  const { mounted, state } = usePresence(!!toast, 150);
  const paused = useRef(false);

  useEffect(() => {
    if (!toast || toast.sticky) return;
    const ms = toast.tone === "error" ? 9000 : toast.action ? 6000 : 3500;
    let left = ms;
    let start = Date.now();
    let t = setTimeout(onDone, left);
    const pause = () => {
      paused.current = true;
      clearTimeout(t);
      left -= Date.now() - start;
    };
    const resume = () => {
      paused.current = false;
      start = Date.now();
      t = setTimeout(onDone, Math.max(1200, left));
    };
    const el = document.getElementById("toast");
    el?.addEventListener("mouseenter", pause);
    el?.addEventListener("mouseleave", resume);
    el?.addEventListener("focusin", pause);
    el?.addEventListener("focusout", resume);
    return () => {
      clearTimeout(t);
      el?.removeEventListener("mouseenter", pause);
      el?.removeEventListener("mouseleave", resume);
      el?.removeEventListener("focusin", pause);
      el?.removeEventListener("focusout", resume);
    };
  }, [toast, onDone]);

  const t = last.current;
  return (
    <div className="toast-region" role="region" aria-label="Avisos">
      <div aria-live={t?.tone === "error" ? "assertive" : "polite"} className="sr-only">
        {toast?.message}
      </div>
      {mounted && t && (
        <div id="toast" className="toast" data-state={state} data-tone={t.tone ?? "info"}>
          <p>{t.message}</p>
          {t.action && (
            <button
              type="button"
              className="toast-action"
              onClick={() => {
                t.action!.run();
                onDone();
              }}
            >
              {t.action.label}
            </button>
          )}
          <button type="button" className="toast-close" onClick={onDone} aria-label="Cerrar aviso">
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}

/* ---------- Dialog ---------- */

type DialogProps = {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
};

/** Native <dialog>: focus stays inside, Escape closes, and focus returns where it was. */
export function Dialog({ open, title, onClose, children, footer, wide }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const { mounted, state } = usePresence(open, 150);
  /** Where focus was before the dialog opened: it goes back there when it closes. */
  const opener = useRef<HTMLElement | null>(null);
  /** A body taller than the dialog scrolls, and then it takes focus so the arrow keys scroll it. */
  const body = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(false);

  useEffect(() => {
    const el = body.current;
    if (!mounted || !el) return;
    const check = () => setScrolls(el.scrollHeight > el.clientHeight + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [mounted]);

  useEffect(() => {
    const d = ref.current;
    if (mounted && d && !d.open) {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      d.showModal();
    }
    if (!mounted) {
      // The dialog has faded out and left the page (the rest of the page is no longer inert).
      const el = opener.current;
      opener.current = null;
      if (el?.isConnected) el.focus({ preventScroll: true });
    }
  }, [mounted]);

  if (!mounted) return null;
  return (
    <dialog
      ref={ref}
      className={`dialog ${wide ? "dialog-wide" : ""}`}
      data-state={state}
      aria-labelledby="dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div
        ref={body}
        className="dialog-body"
        tabIndex={scrolls ? 0 : undefined}
        role={scrolls ? "group" : undefined}
        aria-labelledby={scrolls ? "dialog-title" : undefined}
      >
        <h2 id="dialog-title">{title}</h2>
        {children}
      </div>
      {footer && <div className="dialog-foot">{footer}</div>}
    </dialog>
  );
}

export function ShortcutsDialog({ open, onClose, mod }: { open: boolean; onClose: () => void; mod: string }) {
  const rows: Array<[string, string[][]]> = [
    ["Abrir un PDF", [[mod, "O"]]],
    ["Descargar el PDF", [[mod, "S"]]],
    ["Imprimir", [[mod, "P"]]],
    ["Presentación a pantalla completa", [["F5"]]],
    ["Buscar en el documento", [[mod, "F"]]],
    ["Copiar el texto seleccionado", [[mod, "C"]]],
    ["Deshacer", [[mod, "Z"]]],
    ["Rehacer", [[mod, "Shift", "Z"], [mod, "Y"]]],
    ["Seleccionar todas las páginas", [[mod, "A"]]],
    ["Seleccionar varias", [[mod, "clic"], ["Shift", "clic"]]],
    ["Girar a la derecha", [["R"]]],
    ["Girar a la izquierda", [["Shift", "R"]]],
    ["Mover la página", [["Alt", "↑"], ["Alt", "↓"]]],
    ["Eliminar la selección", [["Supr"]]],
    ["Acercar y alejar", [[mod, "+"], [mod, "−"]]],
    ["Cambiar entre Leer y Ordenar", [["G"]]],
    ["Seleccionar y mover", [["V"]]],
    ["Editar el texto del PDF", [["E"]]],
    ["Texto nuevo", [["T"]]],
    ["Resaltar, subrayar y tachar", [["H"], ["S"], ["X"]]],
    ["Censurar", [["B"]]],
    ["Nota", [["N"]]],
    ["Sello", [["L"]]],
    ["Enlace", [["K"]]],
    ["Dibujar", [["D"]]],
    ["Rectángulo y elipse", [["U"], ["O"]]],
    ["Flecha", [["A"]]],
    ["Polígono y llamada", [["P"], ["C"]]],
    ["Medir una distancia", [["M"]]],
    ["Terminar o soltar una figura de puntos", [["Enter"], ["Esc"]]],
    ["Imagen y firma", [["I"], ["F"]]],
    ["Mover una anotación", [["↑"], ["Shift", "↑"]]],
    ["Duplicar una anotación", [[mod, "D"]]],
    ["Editar un texto", [["Enter"], ["doble clic"]]],
    ["Quitar la selección", [["Esc"]]],
  ];
  return (
    <Dialog
      open={open}
      title="Atajos de teclado"
      onClose={onClose}
      wide
      footer={
        <button type="button" className="btn btn-primary" onClick={onClose}>
          Cerrar
        </button>
      }
    >
      <dl className="shortcuts">
        {rows.map(([label, combos]) => (
          <div key={label} className="shortcut-row">
            <dt>{label}</dt>
            <dd>
              {combos.map((c, i) => (
                <span key={i}>
                  {i > 0 && <span className="or">o</span>}
                  <Kbd keys={c} />
                </span>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}

export function CloseDialog({
  open,
  name,
  pages,
  kept,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  name: string;
  pages: number;
  /** The work is kept in the browser: closing loses nothing. */
  kept?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog
      open={open}
      title={`¿Cerrar ${name} sin descargar?`}
      onClose={onCancel}
      footer={
        <>
          <button type="button" className="btn btn-quiet" onClick={onCancel} autoFocus>
            Seguir editando
          </button>
          <button type="button" className="btn btn-danger" onClick={onConfirm}>
            Cerrar sin descargar
          </button>
        </>
      }
    >
      {kept ? (
        <p>
          Tu documento de {pagesLabel(pages)} tiene cambios que aún no descargaste. Quedan guardados en este navegador: puedes seguir
          desde la portada, en «Seguir donde lo dejaste». El archivo original no se modifica.
        </p>
      ) : (
        <p>
          Tu documento de {pagesLabel(pages)} tiene cambios que aún no descargaste y se pierden al cerrar. El archivo original no se
          modifica.
        </p>
      )}
    </Dialog>
  );
}

/** Asks for the password of a file that cannot be opened without one. */
export function PasswordDialog({
  request,
  onAnswer,
}: {
  request: { name: string; wrong: boolean } | null;
  onAnswer: (password: string | null) => void;
}) {
  const [value, setValue] = useState("");
  const [shown, setShown] = useState(request);
  if (request && request !== shown) {
    // A new question (or the same file after a wrong try) starts empty.
    setShown(request);
    setValue("");
  }
  const r = request ?? shown;
  return (
    <Dialog
      open={!!request}
      title={`«${r?.name ?? ""}» pide contraseña`}
      onClose={() => onAnswer(null)}
      footer={
        <>
          <button type="button" className="btn btn-quiet" onClick={() => onAnswer(null)}>
            Cancelar
          </button>
          <button type="submit" form="password-form" className="btn btn-primary" disabled={!value}>
            Abrir
          </button>
        </>
      }
    >
      <form
        id="password-form"
        className="pw-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (value) onAnswer(value);
        }}
      >
        <label className="pw-label" htmlFor="pdf-password">
          Contraseña del PDF
        </label>
        <input
          id="pdf-password"
          className="pw-input"
          type="password"
          autoComplete="off"
          autoFocus
          value={value}
          aria-invalid={r?.wrong || undefined}
          aria-describedby={r?.wrong ? "pdf-password-error" : undefined}
          onChange={(e) => setValue(e.target.value)}
        />
        {r?.wrong && (
          <p id="pdf-password-error" className="pw-error" role="alert">
            Esa contraseña no abre el archivo. Revisa mayúsculas y acentos y vuelve a escribirla.
          </p>
        )}
        <p className="pw-hint">La contraseña solo se usa en este equipo para abrir el archivo.</p>
      </form>
    </Dialog>
  );
}

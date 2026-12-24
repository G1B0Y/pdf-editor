import type { ReactNode } from "react";
import { FileUp, Files, MonitorDown } from "lucide-react";
import { Kbd } from "./IconButton";
import { modKey } from "../lib/presence";

type Props = {
  dragging: boolean;
  busy: string | null;
  onPick: () => void;
  /** The same steps for many PDFs at once. */
  onBatch: () => void;
  /** Offered when the browser can install Pliego as an app. */
  onInstall?: () => void;
  /** The work kept in the browser, to take it up again. */
  recent?: ReactNode;
};

export function Welcome({ dragging, busy, onPick, onBatch, onInstall, recent }: Props) {
  return (
    <main className="welcome" data-dragging={dragging} data-busy={!!busy}>
      <header className="welcome-bar">
        <Wordmark />
      </header>

      <section className="sheet-wrap" aria-labelledby="welcome-title">
        <CropMarks />
        <div className="sheet">
          <h1 id="welcome-title" className="sheet-title">
            {dragging ? "Suéltalo." : "Suelta un PDF sobre la mesa."}
          </h1>
          <p className="sheet-lede">
            Ordena sus páginas, anota, firma, rellena formularios y corrige su texto, también en
            escaneos. El archivo no sale de este equipo: todo pasa en tu navegador.
          </p>

          <div className="sheet-actions">
            <button type="button" className="btn btn-primary btn-lg" onClick={onPick} disabled={!!busy}>
              <FileUp size={18} strokeWidth={2} aria-hidden="true" />
              Elegir PDF
            </button>
            <span className="hint">
              o pulsa <Kbd keys={[modKey, "O"]} />
            </span>
          </div>

          <p className="sheet-status" role="status" aria-live="polite">
            {busy && (
              <>
                <span className="progress" aria-hidden="true" />
                {busy}
              </>
            )}
          </p>
        </div>
      </section>

      {recent}

      <footer className="welcome-foot">
        <p>Puedes soltar varios PDF o fotos a la vez: se unen en el orden en que los elijas.</p>
        <button type="button" className="btn btn-quiet" onClick={onBatch} disabled={!!busy}>
          <Files size={16} aria-hidden="true" />
          Procesar varios PDF por separado
        </button>
        {onInstall && (
          <button type="button" className="btn btn-quiet install-btn" onClick={onInstall}>
            <MonitorDown size={16} aria-hidden="true" />
            Instalar Pliego
          </button>
        )}
      </footer>
    </main>
  );
}

export function Wordmark() {
  return (
    <span className="wordmark">
      <svg width="22" height="22" viewBox="0 0 32 32" aria-hidden="true">
        <rect x="9" y="7" width="14" height="18" rx="1" fill="currentColor" />
        <path
          d="M4 9h4M9 4v4M28 23h-4M23 28v-4"
          stroke="var(--cyan)"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
      <span className="wordmark-name">Pliego</span>
    </span>
  );
}

/** The registration marks a printer cuts along; they close in on the sheet while a file hovers. */
export function CropMarks() {
  return (
    <span className="crop" aria-hidden="true">
      <i className="crop-tl" />
      <i className="crop-tr" />
      <i className="crop-bl" />
      <i className="crop-br" />
    </span>
  );
}

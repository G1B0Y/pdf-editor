import { useState } from "react";
import { FileText, X } from "lucide-react";
import type { SessionMeta } from "./db";

const pages = (n: number) => (n === 1 ? "1 página" : `${n} páginas`);

/** "hace 5 minutos", "ayer a las 18:40", "12 de marzo". */
export function whenLabel(ms: number, now = Date.now()) {
  const mins = Math.round((now - ms) / 60000);
  if (mins < 1) return "hace un momento";
  if (mins < 60) return mins === 1 ? "hace 1 minuto" : `hace ${mins} minutos`;
  const d = new Date(ms);
  const today = new Date(now);
  const time = d.toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" });
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(today) - day(d)) / 86400000);
  if (days === 0) return `hoy a las ${time}`;
  if (days === 1) return `ayer a las ${time}`;
  return d.toLocaleDateString("es", { day: "numeric", month: "long", ...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}) });
}

/** The work kept in this browser, to take it up again. */
export function Recent({
  list,
  keep,
  busy,
  onOpen,
  onRemove,
  onClear,
  onKeep,
}: {
  list: SessionMeta[];
  keep: boolean;
  busy: boolean;
  onOpen: (id: string) => void;
  onRemove: (id: string) => void;
  onClear: () => void;
  onKeep: (on: boolean) => void;
}) {
  /** What waits for a yes: one piece of work with changes, or all of it. */
  const [asking, setAsking] = useState<{ kind: "one"; id: string } | { kind: "all"; stop?: boolean } | null>(null);
  const unsaved = list.filter((s) => s.dirty).length;
  const clearAll = (stop?: boolean) => {
    setAsking(null);
    if (stop) onKeep(false);
    else onClear();
  };
  return (
    <section className="recent" {...(list.length ? { "aria-labelledby": "recent-title" } : { "aria-label": "Trabajo guardado en este navegador" })}>
      {list.length > 0 && (
        <>
          <h2 id="recent-title" className="recent-title">
            Seguir donde lo dejaste
          </h2>
          <ul className="recent-list">
            {list.map((s) => (
              <li key={s.id} className="recent-item">
                <button type="button" className="recent-open" disabled={busy} onClick={() => onOpen(s.id)}>
                  <FileText size={18} aria-hidden="true" className="recent-icon" />
                  <span className="recent-name">{s.name}</span>
                  <span className="recent-meta">
                    {pages(s.pages)}, {s.dirty ? "con cambios sin descargar" : "descargado"}, {whenLabel(s.updated)}
                  </span>
                </button>
                {asking?.kind === "one" && asking.id === s.id ? (
                  <span className="recent-ask" role="group" aria-label={`Quitar «${s.name}»`}>
                    <span>Tiene cambios sin descargar.</span>
                    <button
                      type="button"
                      className="btn btn-danger btn-small"
                      onClick={() => {
                        setAsking(null);
                        onRemove(s.id);
                      }}
                    >
                      Quitar
                    </button>
                    <button type="button" className="btn btn-quiet btn-small" onClick={() => setAsking(null)}>
                      Conservar
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    className="icon-btn recent-remove"
                    aria-label={`Quitar «${s.name}» de la lista`}
                    title="Quitar de la lista"
                    disabled={busy}
                    onClick={() => (s.dirty ? setAsking({ kind: "one", id: s.id }) : onRemove(s.id))}
                  >
                    <X size={16} aria-hidden="true" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {asking?.kind === "all" ? (
        <div className="recent-foot recent-ask" role="group" aria-label="Borrar el trabajo guardado">
          <span>
            {list.length === 1 ? "Se borrará el trabajo guardado" : `Se borrarán los ${list.length} trabajos guardados`}
            {unsaved ? (unsaved === 1 ? "; uno tiene cambios sin descargar." : `; ${unsaved} tienen cambios sin descargar.`) : "."}
          </span>
          <span className="recent-ask-actions">
            <button type="button" className="btn btn-danger btn-small" onClick={() => clearAll(asking.stop)}>
              Borrar
            </button>
            <button type="button" className="btn btn-quiet btn-small" onClick={() => setAsking(null)}>
              Conservar
            </button>
          </span>
        </div>
      ) : (
        <div className="recent-foot">
          <label className="f-check">
            <input
              type="checkbox"
              checked={keep}
              onChange={(e) => {
                // Not keeping work means deleting what is kept: asked first when there is some.
                if (!e.target.checked && list.length) setAsking({ kind: "all", stop: true });
                else onKeep(e.target.checked);
              }}
            />
            <span>Guardar mi trabajo en este navegador</span>
          </label>
          {list.length > 0 && (
            <button type="button" className="link-btn" onClick={() => setAsking({ kind: "all" })} disabled={busy}>
              Borrar todo
            </button>
          )}
        </div>
      )}
    </section>
  );
}

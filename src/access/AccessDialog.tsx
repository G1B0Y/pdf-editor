import { useEffect, useId, useState } from "react";
import { CircleCheck, Info, ScanText, TriangleAlert, Wand2 } from "lucide-react";
import { Dialog } from "../components/Overlays";
import { openPdf } from "../lib/pdf";
import type { Access } from "../pages/types";
import { accessChecks, allDone, type AccessFacts, type CheckState, type Figure } from "./check";

export const LANGS: Array<[string, string]> = [
  ["es", "Español"],
  ["en", "Inglés"],
  ["pt", "Portugués"],
  ["fr", "Francés"],
  ["it", "Italiano"],
  ["de", "Alemán"],
  ["ca", "Catalán"],
];

const ICON: Record<CheckState, typeof CircleCheck> = { ok: CircleCheck, auto: Wand2, todo: TriangleAlert, tip: Info };
const STATE_LABEL: Record<CheckState, string> = { ok: "Bien", auto: "Pliego lo arregla al descargar", todo: "Falta", tip: "Sugerencia" };

/** A box in PDF space, as [left, top, right, bottom] in the viewport. */
function viewRect(vp: { convertToViewportPoint: (x: number, y: number) => number[] }, [x0, y0, x1, y1]: number[]) {
  const [a, b] = vp.convertToViewportPoint(x0, y0);
  const [c, d] = vp.convertToViewportPoint(x1, y1);
  return [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
}

/** Small pictures of the document's images, cut from the pages they are on. */
async function figureThumbs(bytes: Uint8Array, figures: Figure[], signal: { live: boolean }) {
  const { proxy } = await openPdf(bytes);
  const out: Record<string, string> = {};
  try {
    for (const f of figures) {
      if (!signal.live) break;
      const page = await proxy.getPage(f.page + 1);
      const base = page.getViewport({ scale: 1 });
      const [x0, y0, x1, y1] = viewRect(base, f.bbox);
      const w = Math.abs(x1 - x0);
      const h = Math.abs(y1 - y0);
      // The picture at about 160 pixels on its longer side, without drawing a page too big for the browser.
      const scale = Math.min(320 / Math.max(w, h, 1), 4000 / Math.max(base.width, base.height));
      const vp = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(vp.width);
      canvas.height = Math.ceil(vp.height);
      await page.render({ canvas, viewport: vp }).promise;
      const [a, b, c, d] = viewRect(vp, f.bbox);
      const cut = document.createElement("canvas");
      cut.width = Math.max(1, Math.round(c - a));
      cut.height = Math.max(1, Math.round(d - b));
      cut.getContext("2d")?.drawImage(canvas, a, b, cut.width, cut.height, 0, 0, cut.width, cut.height);
      out[f.key] = cut.toDataURL("image/png");
    }
  } finally {
    await proxy.loadingTask.destroy();
  }
  return out;
}

/**
 * Checks what a screen reader needs from the document, and sets it right: title, language, a
 * description for each picture; Pliego tags the rest on download.
 */
export function AccessDialog({
  open,
  facts,
  bytes,
  current,
  title,
  ocrBusy,
  onOcr,
  onApply,
  onRemove,
  onClose,
}: {
  open: boolean;
  /** The document as it downloads, read; null while it is being built. */
  facts: AccessFacts | null;
  bytes: Uint8Array | null;
  /** What was chosen before, if anything. */
  current: Access | null;
  title: string;
  ocrBusy: boolean;
  onOcr: (pages: number[]) => void;
  onApply: (access: Access, title: string) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const uid = useId();
  const [name, setName] = useState(title);
  const [lang, setLang] = useState(current?.lang ?? "es");
  const [alts, setAlts] = useState<Access["alts"]>(current?.alts ?? {});
  const [thumbs, setThumbs] = useState<Record<string, string>>({});

  // Fresh each time it opens.
  useEffect(() => {
    if (!open) return;
    setName(title);
    setLang(current?.lang ?? "es");
    setAlts(current?.alts ?? {});
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open || !bytes || !facts?.figures.length) return;
    const signal = { live: true };
    figureThumbs(bytes, facts.figures, signal)
      .then((t) => signal.live && setThumbs(t))
      .catch((err) => console.warn("Pliego: picture previews failed", err));
    return () => {
      signal.live = false;
    };
  }, [open, bytes, facts]);

  const choice = { tag: true, title: name, lang, alts };
  const checks = facts ? accessChecks(facts, choice) : [];
  const done = allDone(checks);
  const setAlt = (key: string, v: string | null) => setAlts((a) => ({ ...a, [key]: v }));

  const footer = (
    <>
      {current && (
        <button type="button" className="btn btn-quiet f-left" onClick={onRemove}>
          Descargar sin etiquetas
        </button>
      )}
      <button type="button" className="btn btn-quiet" onClick={onClose}>
        Cancelar
      </button>
      <button type="button" className="btn btn-primary" disabled={!facts || !name.trim()} onClick={() => onApply({ lang, alts }, name.trim())}>
        Aplicar al descargar
      </button>
    </>
  );

  return (
    <Dialog open={open} title="Accesibilidad" wide onClose={onClose} footer={footer}>
      {!facts ? (
        <p className="access-wait" role="status">
          Revisando el documento…
        </p>
      ) : (
        <div className="access">
          <p className="access-lead" role="status">
            {done ? "Al descargar, el PDF se podrá leer con un lector de pantalla." : "Completa lo que falta para que el PDF se pueda leer con un lector de pantalla."}
          </p>
          <ul className="access-checks">
            {checks.map((c) => {
              const Icon = ICON[c.state];
              return (
                <li key={c.id} className="access-check" data-state={c.state}>
                  <Icon size={16} aria-hidden="true" className="access-icon" />
                  <span className="access-what">
                    <strong>{c.label}</strong>
                    <span className="sr-only">: {STATE_LABEL[c.state]}.</span> {c.detail}
                    {c.id === "text" && c.state === "todo" && (
                      <button type="button" className="link-btn access-ocr" disabled={ocrBusy} onClick={() => onOcr(facts.textless)}>
                        <ScanText size={14} aria-hidden="true" />
                        {ocrBusy ? "Reconociendo…" : "Reconocer el texto"}
                      </button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>

          <div className="access-doc">
            <label className="f-field">
              <span className="f-label">Título</span>
              <input className="f-input" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} aria-invalid={!name.trim()} />
            </label>
            <label className="f-field">
              <span className="f-label">Idioma del texto</span>
              <select className="f-input" value={lang} onChange={(e) => setLang(e.target.value)}>
                {LANGS.map(([code, label]) => (
                  <option key={code} value={code}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {facts.figures.length > 0 && (
            <section className="access-figures" aria-labelledby={`${uid}-fig`}>
              <h3 id={`${uid}-fig`} className="f-label">
                Imágenes
              </h3>
              <p className="f-hint">Di en una frase lo que muestra cada una. Las que solo adornan (fondos, líneas, logotipos repetidos) se marcan como decoración y el lector las salta.</p>
              <ol className="access-list">
                {facts.figures.map((f, i) => {
                  const v = alts[f.key];
                  const deco = v === null;
                  return (
                    <li key={f.key} className="access-figure">
                      <div className="access-thumb">{thumbs[f.key] ? <img src={thumbs[f.key]} alt="" /> : null}</div>
                      <div className="access-alt">
                        <label className="f-field">
                          <span className="f-label">
                            Imagen {i + 1}, página {f.page + 1}
                            {f.count > 1 && <span className="f-check-hint"> Aparece {f.count} veces.</span>}
                          </span>
                          <textarea className="f-input" rows={2} maxLength={400} value={v ?? ""} disabled={deco} placeholder={deco ? "Decoración" : "Qué muestra"} onChange={(e) => setAlt(f.key, e.target.value)} />
                        </label>
                        <label className="f-check">
                          <input type="checkbox" checked={deco} onChange={(e) => setAlt(f.key, e.target.checked ? null : "")} />
                          <span>Es decoración</span>
                        </label>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </section>
          )}
        </div>
      )}
    </Dialog>
  );
}

import { useEffect, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { Dialog } from "../components/Overlays";
import { simplify, smoothPath } from "./geometry";

export type SavedSignature = { id: string; paths: number[][][]; w: number; h: number; color: string };

const KEY = "pliego.signatures";

export function loadSignatures(): SavedSignature[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]");
  } catch {
    return [];
  }
}

function storeSignatures(list: SavedSignature[]) {
  localStorage.setItem(KEY, JSON.stringify(list));
}

const PAD_W = 520;
const PAD_H = 200;
const COLORS = [
  { value: "#1f1f1f", name: "Negro" },
  { value: "#1d3fa8", name: "Azul" },
];

type Props = { open: boolean; onClose: () => void; onPlace: (s: SavedSignature) => void };

/** Draw a signature once, keep it in this browser, place it wherever it is needed. */
export function SignatureDialog({ open, onClose, onPlace }: Props) {
  const [saved, setSaved] = useState<SavedSignature[]>([]);
  const [strokes, setStrokes] = useState<number[][][]>([]);
  const [color, setColor] = useState(COLORS[0].value);
  const drawing = useRef<number[][] | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [, force] = useState(0);

  useEffect(() => {
    if (open) {
      setSaved(loadSignatures());
      setStrokes([]);
    }
  }, [open]);

  function pt(e: React.PointerEvent) {
    const r = svg.current!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * PAD_W, ((e.clientY - r.top) / r.height) * PAD_H];
  }

  function save() {
    const all = strokes.map((s) => simplify(s, 1));
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    for (const s of all)
      for (const [x, y] of s) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
    const sig: SavedSignature = {
      id: `s${Date.now().toString(36)}`,
      paths: all.map((s) => s.map(([x, y]) => [x - x0, y - y0])),
      w: Math.max(1, x1 - x0),
      h: Math.max(1, y1 - y0),
      color,
    };
    const list = [sig, ...saved].slice(0, 6);
    storeSignatures(list);
    onPlace(sig);
  }

  function remove(id: string) {
    const list = saved.filter((s) => s.id !== id);
    storeSignatures(list);
    setSaved(list);
  }

  const live = drawing.current ? [...strokes, drawing.current] : strokes;

  return (
    <Dialog
      open={open}
      title="Firma"
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" className="btn btn-quiet" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary" disabled={!strokes.length} onClick={save}>
            Guardar y colocar
          </button>
        </>
      }
    >
      {saved.length > 0 && (
        <section className="sig-saved" aria-label="Firmas guardadas">
          <p className="sig-label">Elige una firma guardada en este navegador</p>
          <div className="sig-list">
            {saved.map((s) => (
              <div key={s.id} className="sig-item">
                <button type="button" className="sig-pick" onClick={() => onPlace(s)} aria-label="Colocar esta firma">
                  <svg viewBox={`-4 -4 ${s.w + 8} ${s.h + 8}`} aria-hidden="true">
                    <g fill="none" stroke={s.color} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round">
                      {s.paths.map((p, i) => (
                        <path key={i} d={smoothPath(p)} />
                      ))}
                    </g>
                  </svg>
                </button>
                <button type="button" className="sig-del" onClick={() => remove(s.id)} aria-label="Borrar esta firma guardada">
                  <Trash2 size={14} aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
          <p className="sig-label">O dibuja una nueva</p>
        </section>
      )}

      <div className="sig-pad-wrap">
        <svg
          ref={svg}
          className="sig-pad"
          viewBox={`0 0 ${PAD_W} ${PAD_H}`}
          role="img"
          aria-label="Área para dibujar la firma con el mouse, el dedo o un lápiz"
          onPointerDown={(e) => {
            (e.target as Element).setPointerCapture?.(e.pointerId);
            drawing.current = [pt(e)];
            force((n) => n + 1);
          }}
          onPointerMove={(e) => {
            if (!drawing.current) return;
            drawing.current.push(pt(e));
            force((n) => n + 1);
          }}
          onPointerUp={() => {
            const stroke = drawing.current;
            drawing.current = null;
            if (stroke) setStrokes((s) => [...s, stroke]);
          }}
        >
          <line x1="32" x2={PAD_W - 32} y1={PAD_H - 48} y2={PAD_H - 48} className="sig-baseline" />
          <g fill="none" stroke={color} strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round">
            {live.map((p, i) => (
              <path key={i} d={smoothPath(p)} />
            ))}
          </g>
        </svg>
        {!live.length && <p className="sig-placeholder">Firma aquí</p>}
      </div>

      <div className="sig-tools">
        <div className="swatches" role="radiogroup" aria-label="Color de la firma">
          {COLORS.map((c) => (
            <button
              key={c.value}
              type="button"
              role="radio"
              aria-checked={color === c.value}
              aria-label={c.name}
              title={c.name}
              className="swatch"
              style={{ "--c": c.value } as React.CSSProperties}
              onClick={() => setColor(c.value)}
            />
          ))}
        </div>
        <button type="button" className="btn btn-quiet" disabled={!strokes.length} onClick={() => setStrokes([])}>
          Borrar y empezar de nuevo
        </button>
      </div>
    </Dialog>
  );
}

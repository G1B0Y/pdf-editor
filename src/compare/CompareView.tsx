import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { IconButton } from "../components/IconButton";
import { displaySize, type PageSize } from "../lib/pdf";
import { sideText } from "./diff";
import { tally, type Comparison, type Mark } from "./compare";
import { looksDifferent, overlay } from "./overlay";

type Mode = "text" | "overlay";

const KIND: Record<"added" | "removed" | "changed", string> = { added: "Agregado", removed: "Quitado", changed: "Cambiado" };
const GAP = 16;

/** Draws a page on a white canvas at a scale (points to pixels). */
async function draw(proxy: PDFDocumentProxy, index: number, scale: number, canvas = document.createElement("canvas")) {
  const page = await proxy.getPage(index + 1);
  const viewport = page.getViewport({ scale });
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, viewport }).promise;
  return canvas;
}

/** Calls back once an element comes near the visible part of its scrolling column. */
function useNear(ref: React.RefObject<HTMLElement | null>, root: React.RefObject<HTMLElement | null>) {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || near) return;
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && setNear(true), { root: root.current, rootMargin: "600px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [near, ref, root]);
  return near;
}

const dpr = () => Math.min(window.devicePixelRatio || 1, 2);

function TextPage({
  proxy,
  index,
  size,
  width,
  marks,
  tone,
  current,
  root,
  label,
}: {
  proxy: PDFDocumentProxy;
  index: number;
  size: PageSize;
  width: number;
  marks: Mark[];
  tone: "a" | "b";
  current: number | null;
  root: React.RefObject<HTMLElement | null>;
  label: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const near = useNear(box, root);
  const seen = displaySize(size, 0);
  const k = width / seen.width;
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!near || !canvas.current || width < 10) return;
    let gone = false;
    const off = document.createElement("canvas");
    void draw(proxy, index, k * dpr(), off)
      .then(() => {
        if (gone || !canvas.current) return;
        canvas.current.width = off.width;
        canvas.current.height = off.height;
        canvas.current.getContext("2d")?.drawImage(off, 0, 0);
        setReady(true);
      })
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [near, proxy, index, k, width]);

  return (
    <div ref={box} className="cmp-page" data-page={index} style={{ width, height: seen.height * k }} aria-label={label} role="img">
      <canvas ref={canvas} data-ready={ready} />
      {marks.flatMap((m) =>
        m.rects.map((r, i) => (
          <span
            key={`${m.change}-${i}`}
            className="cmp-mark"
            data-tone={tone}
            data-change={m.change}
            data-current={m.change === current || undefined}
            style={{ left: r.x * k - 1, top: r.y * k - 1, width: r.w * k + 2, height: r.h * k + 2 }}
          />
        )),
      )}
    </div>
  );
}

function OverlayPage({
  c,
  index,
  width,
  root,
}: {
  c: Comparison;
  index: number;
  width: number;
  root: React.RefObject<HTMLElement | null>;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const near = useNear(box, root);
  const sa = c.a.sizes[index] ? displaySize(c.a.sizes[index], 0) : null;
  const sb = c.b.sizes[index] ? displaySize(c.b.sizes[index], 0) : null;
  const W = Math.max(sa?.width ?? 0, sb?.width ?? 0);
  const H = Math.max(sa?.height ?? 0, sb?.height ?? 0);
  const k = width / W;
  useEffect(() => {
    if (!near || !canvas.current || width < 10) return;
    let gone = false;
    const scale = k * dpr();
    void (async () => {
      const w = Math.floor(W * scale);
      const h = Math.floor(H * scale);
      const blank = () => {
        const x = document.createElement("canvas");
        x.width = w;
        x.height = h;
        const ctx = x.getContext("2d", { willReadFrequently: true })!;
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, w, h);
        return x;
      };
      // Both pages on canvases of one size, top-left aligned: a page missing on one side is blank there.
      const pa = blank();
      const pb = blank();
      if (sa) pa.getContext("2d")!.drawImage(await draw(c.a.proxy, index, scale), 0, 0);
      if (sb) pb.getContext("2d")!.drawImage(await draw(c.b.proxy, index, scale), 0, 0);
      if (gone || !canvas.current) return;
      const out = new ImageData(w, h);
      overlay(pa.getContext("2d")!.getImageData(0, 0, w, h).data, pb.getContext("2d")!.getImageData(0, 0, w, h).data, out.data);
      canvas.current.width = w;
      canvas.current.height = h;
      canvas.current.getContext("2d")!.putImageData(out, 0, 0);
      canvas.current.dataset.ready = "true";
    })().catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [near, index, k, width]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={box} className="cmp-page" data-page={index} style={{ width, height: H * k }} role="img" aria-label={`Página ${index + 1}, superpuesta`}>
      <canvas ref={canvas} />
    </div>
  );
}

/** Whether a pair of pages looks different, drawn small: for the list of pages that differ. */
async function pairDiffers(c: Comparison, index: number): Promise<boolean> {
  if (!c.a.sizes[index] || !c.b.sizes[index]) return true;
  const scale = 0.75;
  const [pa, pb] = await Promise.all([draw(c.a.proxy, index, scale), draw(c.b.proxy, index, scale)]);
  const w = Math.max(pa.width, pb.width);
  const h = Math.max(pa.height, pb.height);
  const read = (x: HTMLCanvasElement) => {
    const y = document.createElement("canvas");
    y.width = w;
    y.height = h;
    const ctx = y.getContext("2d", { willReadFrequently: true })!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(x, 0, 0);
    return ctx.getImageData(0, 0, w, h).data;
  };
  return looksDifferent(overlay(read(pa), read(pb), new Uint8ClampedArray(w * h * 4)));
}

/** How wide pages are drawn in a column: its width, less its padding. */
function useWidth(ref: React.RefObject<HTMLElement | null>, mode: Mode) {
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    // The columns come and go with the mode: measured again each time.
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(0, Math.min(900, el.clientWidth - 2 * GAP))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, mode]);
  return w;
}

/**
 * Two documents side by side: what the first had and the second has not in red, what the second
 * has new in green, with the list of changes to go from one to the next. Or laid one over the
 * other, for drawings.
 */
export function CompareView({ comparison: c, onClose }: { comparison: Comparison; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const colA = useRef<HTMLDivElement>(null);
  const colB = useRef<HTMLDivElement>(null);
  const colO = useRef<HTMLDivElement>(null);
  const noText = c.a.words === 0 && c.b.words === 0;
  const [mode, setMode] = useState<Mode>(noText ? "overlay" : "text");
  const [current, setCurrent] = useState<number | null>(c.changes.length ? 0 : null);
  const [visual, setVisual] = useState<Record<number, boolean>>({});
  const visualRef = useRef<Record<number, boolean>>({});
  const wA = useWidth(colA, mode);
  const wB = useWidth(colB, mode);
  const wO = useWidth(colO, mode);
  const counts = useMemo(() => tally(c.changes), [c.changes]);
  const pairs = Math.max(c.a.sizes.length, c.b.sizes.length);

  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal();
  }, []);

  /** Puts a change in the middle of each column. */
  const reveal = useCallback(
    (id: number, smooth = true) => {
      const ch = c.changes[id];
      if (!ch) return;
      const go = (col: HTMLDivElement | null, page: number, marks: Mark[][], size: PageSize | undefined, width: number) => {
        if (!col || !size) return;
        const el = col.querySelector<HTMLElement>(`[data-page="${page}"]`);
        if (!el) return;
        const k = width / displaySize(size, 0).width;
        const rect = marks[page]?.find((m) => m.change === id)?.rects[0];
        const y = el.offsetTop + (rect ? rect.y * k : 0) - col.clientHeight / 2 + (rect ? (rect.h * k) / 2 : col.clientHeight / 2 - GAP);
        col.scrollTo({ top: Math.max(0, y), behavior: smooth && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto" });
      };
      go(colA.current, ch.a.page, c.marksA, c.a.sizes[ch.a.page], wA);
      go(colB.current, ch.b.page, c.marksB, c.b.sizes[ch.b.page], wB);
    },
    [c, wA, wB],
  );

  // The first change is brought into view once the columns have their size.
  const shown = useRef(false);
  useEffect(() => {
    if (shown.current || mode !== "text" || !wA || !wB || current === null) return;
    shown.current = true;
    requestAnimationFrame(() => reveal(current, false));
  }, [wA, wB, mode, current, reveal]);

  const pick = (id: number) => {
    setCurrent(id);
    reveal(id);
    document.querySelector(`.cmp-item[data-change="${id}"]`)?.scrollIntoView({ block: "nearest" });
  };
  const step = (d: number) => {
    if (!c.changes.length) return;
    pick(current === null ? 0 : (current + d + c.changes.length) % c.changes.length);
  };

  // Overlaid, every pair of pages is checked once, in the background, for the list.
  useEffect(() => {
    if (mode !== "overlay") return;
    const run = { gone: false };
    void (async () => {
      for (let i = 0; i < pairs; i++) {
        if (run.gone) return;
        if (i in visualRef.current) continue;
        const diff = await pairDiffers(c, i).catch(() => false);
        if (run.gone) return;
        visualRef.current[i] = diff;
        setVisual({ ...visualRef.current });
      }
    })();
    return () => {
      run.gone = true;
    };
  }, [mode, pairs, c]);
  const differing = Object.entries(visual)
    .filter(([, v]) => v)
    .map(([k]) => Number(k))
    .sort((x, y) => x - y);
  const checked = Object.keys(visual).length;

  const summary = c.changes.length
    ? [
        counts.changed ? `${counts.changed} ${counts.changed === 1 ? "cambiado" : "cambiados"}` : "",
        counts.added ? `${counts.added} ${counts.added === 1 ? "agregado" : "agregados"}` : "",
        counts.removed ? `${counts.removed} ${counts.removed === 1 ? "quitado" : "quitados"}` : "",
      ]
        .filter(Boolean)
        .join(", ")
    : "";

  const pageLabel = (a: number, b: number) => (a === b ? `Página ${a + 1}` : `Páginas ${a + 1} y ${b + 1}`);

  return (
    <dialog
      ref={dialog}
      className="compare"
      aria-labelledby="cmp-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => {
        // Up and down go from change to change, unless a column has focus to scroll.
        if (mode !== "text" || e.altKey || e.ctrlKey || e.metaKey || (e.target as HTMLElement).closest?.(".cmp-scroll")) return;
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          step(e.key === "ArrowDown" ? 1 : -1);
        }
      }}
    >
      <header className="cmp-head">
        <h2 id="cmp-title">Comparar</h2>
        <div className="segmented" data-at={mode === "overlay" ? 1 : 0} role="radiogroup" aria-label="Cómo comparar">
          <button type="button" role="radio" aria-checked={mode === "text"} onClick={() => setMode("text")}>
            Texto
          </button>
          <button type="button" role="radio" aria-checked={mode === "overlay"} onClick={() => setMode("overlay")}>
            Superponer
          </button>
        </div>
        <button type="button" className="btn btn-quiet cmp-close" aria-label="Cerrar" onClick={onClose}>
          <X size={16} aria-hidden="true" />
          <span>Cerrar</span>
        </button>
      </header>

      <div className="cmp-body" data-mode={mode}>
        <aside className="cmp-side" aria-label={mode === "text" ? "Cambios" : "Páginas"}>
          {mode === "text" ? (
            <>
              <div className="cmp-sum">
                <p className="cmp-count" aria-live="polite">
                  {c.changes.length ? (c.changes.length === 1 ? "1 cambio" : `${c.changes.length} cambios`) : "Sin cambios en el texto"}
                </p>
                {summary && <p className="cmp-sub">{summary}</p>}
                {c.changes.length > 0 && (
                  <div className="cmp-steps">
                    <span className="cmp-sub">{current === null ? "" : `${current + 1} de ${c.changes.length}`}</span>
                    <IconButton label="Cambio anterior" shortcut={["↑"]} onClick={() => step(-1)}>
                      <ChevronUp size={16} aria-hidden="true" />
                    </IconButton>
                    <IconButton label="Cambio siguiente" shortcut={["↓"]} onClick={() => step(1)}>
                      <ChevronDown size={16} aria-hidden="true" />
                    </IconButton>
                  </div>
                )}
                {current !== null && c.changes[current] && (
                  <p className="cmp-now" aria-hidden="true">
                    {c.changes[current].a.words.length > 0 && <del>{sideText(c.changes[current].a, 48)}</del>}{" "}
                    {c.changes[current].b.words.length > 0 && <ins>{sideText(c.changes[current].b, 48)}</ins>}
                  </p>
                )}
              </div>
              {c.changes.length ? (
                <ol className="cmp-list">
                  {c.changes.map((ch) => (
                    <li key={ch.id}>
                      <button type="button" className="cmp-item" data-change={ch.id} data-kind={ch.kind} aria-current={ch.id === current || undefined} onClick={() => pick(ch.id)}>
                        <span className="cmp-item-head">
                          <span className="cmp-kind">{KIND[ch.kind]}</span>
                          <span className="cmp-where">{pageLabel(ch.a.page, ch.b.page)}</span>
                        </span>
                        {ch.a.words.length > 0 && <del>{sideText(ch.a)}</del>}
                        {ch.b.words.length > 0 && <ins>{sideText(ch.b)}</ins>}
                      </button>
                    </li>
                  ))}
                </ol>
              ) : (
                <div className="cmp-empty">
                  <p>{noText ? "Ninguno de los dos tiene texto que leer: son imágenes o escaneos." : "Los dos documentos dicen lo mismo, palabra por palabra."}</p>
                  <p className="cmp-sub">Para ver si cambió un dibujo, un plano o una firma, compáralos superpuestos.</p>
                  <button type="button" className="btn btn-quiet" onClick={() => setMode("overlay")}>
                    Superponer las páginas
                  </button>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="cmp-sum">
                <p className="cmp-count" aria-live="polite">
                  {checked < pairs ? "Revisando las páginas…" : differing.length ? (differing.length === 1 ? "1 página distinta" : `${differing.length} páginas distintas`) : "Las páginas se ven iguales"}
                </p>
                <p className="cmp-sub cmp-legend">
                  <span className="cmp-swatch" data-tone="a" /> Solo en «{c.a.name}»
                  <br />
                  <span className="cmp-swatch" data-tone="b" /> Solo en «{c.b.name}»
                </p>
              </div>
              {differing.length > 0 && (
                <ol className="cmp-list">
                  {differing.map((i) => (
                    <li key={i}>
                      <button
                        type="button"
                        className="cmp-item"
                        onClick={() => colO.current?.querySelector<HTMLElement>(`[data-page="${i}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" })}
                      >
                        <span className="cmp-item-head">
                          <span className="cmp-where">Página {i + 1}</span>
                        </span>
                        {i >= c.a.sizes.length ? `Solo está en «${c.b.name}»` : i >= c.b.sizes.length ? `Solo está en «${c.a.name}»` : "Hay diferencias"}
                      </button>
                    </li>
                  ))}
                </ol>
              )}
            </>
          )}
        </aside>

        {mode === "text" ? (
          <div className="cmp-cols">
            <section className="cmp-col" aria-label={`Antes: ${c.a.name}`}>
              <h3 className="cmp-col-head">
                <span className="cmp-swatch" data-tone="a" /> {c.a.name}
                <span className="cmp-sub">{c.a.sizes.length === 1 ? "1 página" : `${c.a.sizes.length} páginas`}</span>
              </h3>
              <div className="cmp-scroll" ref={colA} tabIndex={0}>
                {c.a.sizes.map((s, i) => (
                  <TextPage key={i} proxy={c.a.proxy} index={i} size={s} width={wA} marks={c.marksA[i]} tone="a" current={current} root={colA} label={`${c.a.name}, página ${i + 1}`} />
                ))}
              </div>
            </section>
            <section className="cmp-col" aria-label={`Después: ${c.b.name}`}>
              <h3 className="cmp-col-head">
                <span className="cmp-swatch" data-tone="b" /> {c.b.name}
                <span className="cmp-sub">{c.b.sizes.length === 1 ? "1 página" : `${c.b.sizes.length} páginas`}</span>
              </h3>
              <div className="cmp-scroll" ref={colB} tabIndex={0}>
                {c.b.sizes.map((s, i) => (
                  <TextPage key={i} proxy={c.b.proxy} index={i} size={s} width={wB} marks={c.marksB[i]} tone="b" current={current} root={colB} label={`${c.b.name}, página ${i + 1}`} />
                ))}
              </div>
            </section>
          </div>
        ) : (
          <div className="cmp-cols cmp-cols-one">
            <section className="cmp-col" aria-label="Páginas superpuestas">
              <div className="cmp-scroll" ref={colO} tabIndex={0}>
                {Array.from({ length: pairs }, (_, i) => (
                  <OverlayPage key={i} c={c} index={i} width={wO} root={colO} />
                ))}
              </div>
            </section>
          </div>
        )}
      </div>
    </dialog>
  );
}

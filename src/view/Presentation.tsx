import { useCallback, useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { openPdf } from "../lib/pdf";

/** Where a click or tap goes: the left third of the screen goes back, the rest goes on. */
export const stepFor = (x: number, width: number): 1 | -1 => (x < width / 3 ? -1 : 1);

/** The page after a key, or null when the key does nothing here. */
export function keyStep(key: string, shift: boolean, at: number, count: number): number | null {
  const next = ["ArrowRight", "ArrowDown", "PageDown", " ", "Enter", "n", "N"];
  const back = ["ArrowLeft", "ArrowUp", "PageUp", "Backspace", "p", "P"];
  let to: number;
  if (key === " " && shift) to = at - 1;
  else if (next.includes(key)) to = at + 1;
  else if (back.includes(key)) to = at - 1;
  else if (key === "Home") to = 0;
  else if (key === "End") to = count - 1;
  else return null;
  return Math.max(0, Math.min(count - 1, to));
}

/**
 * The document full screen, one page at a time, as it would print: for showing it in a meeting.
 * Arrow keys, space, a click or a swipe go from page to page; Escape ends it.
 */
export function Presentation({ build, start, onClose }: { build: () => Promise<Uint8Array>; start: number; onClose: (at: number) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [at, setAt] = useState(start);
  const [failed, setFailed] = useState(false);
  const [idle, setIdle] = useState(false);
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  const atRef = useRef(at);
  useEffect(() => {
    atRef.current = at;
  }, [at]);
  const closing = useRef(false);
  const wakeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const close = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    onClose(atRef.current);
  }, [onClose]);

  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal();
    // Full screen where the browser allows it; otherwise the dialog fills the window.
    d?.requestFullscreen?.().catch(() => undefined);
    // Leaving full screen (Esc, or the browser's own way) ends the presentation.
    const fsWas = { current: false };
    const onFs = () => {
      if (!document.fullscreenElement && fsWas.current) close();
      fsWas.current = !!document.fullscreenElement;
    };
    document.addEventListener("fullscreenchange", onFs);
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("fullscreenchange", onFs);
      window.removeEventListener("resize", onResize);
    };
  }, [close]);

  useEffect(() => {
    let gone = false;
    let opened: PDFDocumentProxy | null = null;
    build()
      .then((bytes) => openPdf(bytes))
      .then(({ proxy }) => {
        opened = proxy;
        if (gone) return void proxy.loadingTask.destroy();
        setAt((a) => Math.min(a, proxy.numPages - 1));
        setDoc(proxy);
      })
      .catch((err) => {
        console.error(err);
        if (!gone) setFailed(true);
      });
    return () => {
      gone = true;
      void opened?.loadingTask.destroy();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The page, as large as the screen allows, sharp on high-density screens.
  useEffect(() => {
    if (!doc || !canvas.current) return;
    let cancelled = false;
    let task: { cancel: () => void; promise: Promise<void> } | null = null;
    void (async () => {
      const page = await doc.getPage(at + 1);
      if (cancelled) return;
      const base = page.getViewport({ scale: 1 });
      const fit = Math.min(size.w / base.width, size.h / base.height);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = page.getViewport({ scale: fit * dpr });
      const off = document.createElement("canvas");
      off.width = Math.floor(viewport.width);
      off.height = Math.floor(viewport.height);
      const ctx = off.getContext("2d")!;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, off.width, off.height);
      task = page.render({ canvas: off, viewport });
      await task.promise;
      const c = canvas.current;
      if (cancelled || !c) return;
      c.width = off.width;
      c.height = off.height;
      c.style.width = `${Math.floor(base.width * fit)}px`;
      c.style.height = `${Math.floor(base.height * fit)}px`;
      c.getContext("2d")!.drawImage(off, 0, 0);
      c.dataset.page = String(at + 1);
    })().catch((err) => {
      if ((err as { name?: string })?.name !== "RenderingCancelledException") console.error(err);
    });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, at, size]);

  // The page number and the pointer fade away while nothing moves.
  useEffect(() => {
    setIdle(false);
    const t = setTimeout(() => setIdle(true), 1800);
    return () => clearTimeout(t);
  }, [at]);
  const wake = () => {
    setIdle(false);
    clearTimeout(wakeTimer.current);
    wakeTimer.current = setTimeout(() => setIdle(true), 1800);
  };

  const count = doc?.numPages ?? 0;
  const go = (to: number) => count && setAt(Math.max(0, Math.min(count - 1, to)));
  const swipe = useRef<{ x: number; y: number; t: number } | null>(null);

  return (
    <dialog
      ref={dialog}
      className="present"
      aria-label="Presentación"
      data-idle={idle}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") return;
        const to = keyStep(e.key, e.shiftKey, at, count);
        if (to === null) return;
        e.preventDefault();
        go(to);
      }}
      onPointerMove={wake}
      onPointerDown={(e) => {
        swipe.current = { x: e.clientX, y: e.clientY, t: Date.now() };
      }}
      onPointerUp={(e) => {
        const s = swipe.current;
        swipe.current = null;
        if (!s || (e.target as HTMLElement).closest("button")) return;
        const dx = e.clientX - s.x;
        const dy = e.clientY - s.y;
        // A swipe sideways turns the page that way; a tap, by where it lands.
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) go(at + (dx < 0 ? 1 : -1));
        else if (Math.abs(dx) < 10 && Math.abs(dy) < 10) go(at + stepFor(e.clientX, window.innerWidth));
      }}
    >
      {failed ? (
        <p className="present-msg">No se pudo preparar la presentación.</p>
      ) : !doc ? (
        <p className="present-msg">Preparando la presentación…</p>
      ) : (
        <canvas ref={canvas} className="present-page" role="img" aria-label={`Página ${at + 1} de ${count}`} />
      )}
      <div className="present-bar">
        <span className="present-count" aria-live="polite">
          {count ? `${at + 1} / ${count}` : ""}
        </span>
        <button type="button" className="present-exit" onClick={close}>
          Salir <kbd>Esc</kbd>
        </button>
      </div>
    </dialog>
  );
}

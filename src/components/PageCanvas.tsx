import { useContext, useEffect, useRef, useState } from "react";
import { LayersContext } from "../view/layerContext";
import type { SourceDoc } from "../store";
import { renderPage } from "../lib/pdf";

type Props = {
  doc: SourceDoc;
  index: number;
  /** Width in CSS pixels the page is drawn at. */
  width: number;
  /** Rotation the user added, drawn into the image (the desk). Thumbnails rotate with CSS instead. */
  rotation?: number;
  /** Keep the image after unmount, so thumbnails appear at once when the view changes. */
  cache?: boolean;
};

const bitmaps = new Map<string, ImageBitmap>();
const CACHE_LIMIT = 600;

function remember(key: string, bmp: ImageBitmap) {
  if (bitmaps.size >= CACHE_LIMIT) {
    const first = bitmaps.keys().next().value;
    if (first) {
      bitmaps.get(first)?.close();
      bitmaps.delete(first);
    }
  }
  bitmaps.set(key, bmp);
}

export function PageCanvas({ doc, index, width, rotation = 0, cache = false }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);
  const [ready, setReady] = useState(false);
  const drawnWidth = useRef(0);
  const layers = useContext(LayersContext)[doc.id];
  const key = `${doc.id}:${index}:${rotation}:${Math.round(width)}${layers ? `:${JSON.stringify(layers)}` : ""}`;

  // Only draw pages that are on screen or about to be.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), {
      rootMargin: "900px 0px",
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const cached = cache ? bitmaps.get(key) : undefined;
    if (cached) {
      canvas.width = cached.width;
      canvas.height = cached.height;
      canvas.getContext("2d")?.drawImage(cached, 0, 0);
      drawnWidth.current = width;
      setReady(true);
      return;
    }
    if (!visible) return;
    const ctrl = new AbortController();
    // While zooming, wait for the width to settle; the previous image stays, stretched, meanwhile.
    const delay = drawnWidth.current ? 140 : 0;
    const t = setTimeout(() => {
      renderPage(doc.proxy, index, canvas, width, rotation, ctrl.signal, layers)
        .then(async (ok) => {
          if (!ok) return;
          drawnWidth.current = width;
          setReady(true);
          if (cache && "createImageBitmap" in window) remember(key, await createImageBitmap(canvas));
        })
        .catch(() => setReady(true));
    }, delay);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [doc, index, width, rotation, visible, cache, key]); // eslint-disable-line react-hooks/exhaustive-deps

  return <canvas ref={ref} className="page-canvas" data-ready={ready} aria-hidden="true" />;
}

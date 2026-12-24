import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import type { PageRef, SourceDoc } from "../store";
import { pageView } from "../pages/geometry";
import { pageFacts } from "../pages/decor";
import { DecorLayer } from "../pages/DecorLayer";
import { BackLayer } from "../pages/BackLayer";
import type { Background } from "../pages/background";
import type { Bates, HeaderFooter, Watermark } from "../pages/types";
import { PageCanvas } from "./PageCanvas";
import { prefersReducedMotion } from "../lib/presence";
import type { Ann } from "../annotations/types";
import { AnnotationLayer, type FilePin, type LayerControl, type SearchMark } from "../annotations/AnnotationLayer";
import { FormLayer } from "../forms/FormLayer";
import type { FieldValue } from "../forms/fields";
import type { Box } from "../annotations/types";
import type { Fields, Ocr } from "../store";
import type { FieldDef } from "../forms/model";
import { DesignLayer, type DesignControl } from "../forms/DesignLayer";

export type FormControl = {
  values: Fields;
  computed: Record<string, string>;
  byPage: Map<string, FieldDef[]>;
  onChange: (key: string, value: FieldValue) => void;
  highlight: boolean;
  flagged: Set<string>;
  onSign: (pageId: string, box: Box) => void;
  /** Set while the form is being designed: fields are boxes to move instead of controls to fill. */
  design: DesignControl | null;
};

const NO_FIELDS: FieldDef[] = [];

type Props = {
  pages: PageRef[];
  docs: Record<string, SourceDoc>;
  /** CSS pixels per PDF point. */
  scale: number;
  selected: string[];
  dealKey: number;
  onCurrent: (id: string) => void;
  onWidth: (w: number) => void;
  onZoomStep: (dir: 1 | -1) => void;
  annsByPage: Map<string, Ann[]>;
  control: LayerControl;
  form: FormControl;
  /** Lines read by OCR, by "docId:index". */
  ocr: Ocr;
  fontsReady: boolean;
  /** Words found by the search, by page. */
  hits: Map<string, SearchMark[]>;
  /** The file's notes with no look of their own, by page. */
  pins?: Map<string, FilePin[]>;
  /** Header, footer and watermark of the whole document, shown as they will print. */
  decor: {
    header: HeaderFooter | null;
    watermark: Watermark | null;
    bates: Bates | null;
    file: string;
    date: string;
    /** A colour or picture behind every page, the pages in grey, and the numbers readers show. */
    background?: Background | null;
    gray?: boolean;
    labels?: string[] | null;
  };
  layout?: Layout;
  /** Pages drawn light on dark, for reading at night. */
  night?: boolean;
};

const EMPTY: Ann[] = [];

export type DeskHandle = { scrollTo: (id: string) => void };

/** One page after another, or two side by side (like an open book, with the cover alone or not). */
export type Layout = "single" | "spread" | "cover";

/** Which side of the spread a page goes on. */
export function spreadSide(layout: Layout, i: number): "left" | "right" | null {
  if (layout === "single") return null;
  const shifted = layout === "cover" ? i + 1 : i;
  return shifted % 2 === 0 ? "left" : "right";
}

export const Desk = forwardRef<DeskHandle, Props>(function Desk(
  { pages, docs, scale, selected, dealKey, onCurrent, onWidth, onZoomStep, annsByPage, control, form, ocr, fontsReady, hits, pins, decor, layout = "single", night = false },
  ref,
) {
  const scroller = useRef<HTMLDivElement>(null);
  const ratios = useRef(new Map<string, number>());

  useImperativeHandle(ref, () => ({
    scrollTo(id) {
      const el = scroller.current?.querySelector<HTMLElement>(`[data-page="${id}"]`);
      el?.scrollIntoView({ block: "start", behavior: prefersReducedMotion() ? "auto" : "smooth" });
    },
  }));

  // Report the desk width, for "fit to width" zoom.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => onWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [onWidth]);

  // The page taking the most room on screen is the current one.
  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) ratios.current.set((e.target as HTMLElement).dataset.page!, e.intersectionRatio);
        let best: string | null = null;
        let max = 0;
        for (const [id, r] of ratios.current) if (r > max) [best, max] = [id, r];
        if (best) onCurrent(best);
      },
      { root, threshold: [0, 0.1, 0.25, 0.5, 0.75, 1] },
    );
    root.querySelectorAll("[data-page]").forEach((el) => io.observe(el));
    const seen = ratios.current;
    return () => {
      io.disconnect();
      seen.clear();
    };
  }, [pages, onCurrent]);

  // Ctrl + wheel (and trackpad pinch) zooms the desk, not the whole interface.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let acc = 0;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      acc += e.deltaY;
      if (Math.abs(acc) > 40) {
        onZoomStep(acc < 0 ? 1 : -1);
        acc = 0;
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [onZoomStep]);

  const sel = new Set(selected);

  return (
    <div
      className="desk desk-read"
      ref={scroller}
      // In the tab order, so the pages can be scrolled from the keyboard.
      tabIndex={0}
      role="region"
      aria-label="Vista de lectura"
      data-tool={control.tool}
      data-design={!!form.design}
      data-night={night}
      onPointerDown={(e) => {
        // With the selection tool the page lets clicks through to its form fields; a click elsewhere drops the selection.
        const t = e.target as HTMLElement;
        if (control.tool === "select" && control.selectedId && !t.closest("[data-ann], [data-handle], .ann-editor, .propsbar"))
          control.dispatch({ type: "selectAnn", id: null });
      }}
    >
      <div className="desk-column" key={dealKey} data-layout={layout} data-gray={decor.gray || undefined}>
        {pages.map((p, i) => {
          const doc = docs[p.docId];
          const v = pageView(doc.sizes[p.index], p.rotation, p.crop);
          // The whole page is drawn; a crop shows only its part, the rest hidden by the paper's edge.
          const fw = Math.round(v.full.width * scale);
          const fh = Math.round(v.full.height * scale);
          const k = fw / v.full.width;
          const w = Math.round(v.seen.width * k);
          const h = Math.round(v.seen.height * k);
          const base = { width: v.base.width, height: v.base.height };
          const facts = decor.header ? pageFacts(decor.header, i, pages.length, decor.date, decor.file) : null;
          return (
            <figure
              key={p.id}
              className="sheet-page"
              data-page={p.id}
              data-selected={sel.has(p.id)}
              data-deal={i < 4}
              data-side={spreadSide(layout, i) ?? undefined}
              style={{ "--i": i } as React.CSSProperties}
            >
              <div className="paper paper-page" data-cropped={!!p.crop} style={{ width: w, height: h }}>
                <div className="paper-full" style={{ width: fw, height: fh, left: -Math.round(v.shown.x * k), top: -Math.round(v.shown.y * k) }}>
                <PageCanvas doc={doc} index={p.index} width={fw} rotation={p.rotation} />
                {decor.background && (
                  <BackLayer
                    background={decor.background}
                    left={Math.round(v.shown.x * k)}
                    top={Math.round(v.shown.y * k)}
                    width={w}
                    height={h}
                  />
                )}
                {!form.design && (
                  <FormLayer
                    fields={form.byPage.get(p.id) ?? NO_FIELDS}
                    W={base.width}
                    H={base.height}
                    scale={k}
                    rotation={p.rotation}
                    values={form.values}
                    computed={form.computed}
                    onChange={form.onChange}
                    active={control.tool === "select"}
                    highlight={form.highlight}
                    flagged={form.flagged}
                    onSign={(box) => form.onSign(p.id, box)}
                    anns={annsByPage.get(p.id) ?? EMPTY}
                  />
                )}
                <AnnotationLayer
                  pageId={p.id}
                  W={base.width}
                  H={base.height}
                  scale={k}
                  rotation={p.rotation}
                  anns={annsByPage.get(p.id) ?? EMPTY}
                  fontsReady={fontsReady}
                  control={control}
                  source={{ doc, index: p.index, ocr: ocr[`${p.docId}:${p.index}`] }}
                  searchHits={hits.get(p.id)}
                  pins={pins?.get(p.id)}
                />
                {form.design && (
                  <DesignLayer
                    pageId={p.id}
                    fields={form.byPage.get(p.id) ?? NO_FIELDS}
                    W={base.width}
                    H={base.height}
                    scale={k}
                    rotation={p.rotation}
                    control={form.design}
                  />
                )}
                </div>
                <DecorLayer
                  W={v.seen.width}
                  H={v.seen.height}
                  scale={k}
                  header={decor.header}
                  watermark={decor.watermark}
                  bates={decor.bates}
                  index={i}
                  facts={facts}
                  fontsReady={fontsReady}
                />
              </div>
              <figcaption className="page-num">
                {decor.labels && decor.labels[i] !== String(i + 1) ? (
                  <>
                    {decor.labels[i] || "Sin número"} <span className="of">(página {i + 1} de {pages.length})</span>
                  </>
                ) : (
                  <>
                    {i + 1} <span className="of">de {pages.length}</span>
                  </>
                )}
              </figcaption>
            </figure>
          );
        })}
      </div>
    </div>
  );
});

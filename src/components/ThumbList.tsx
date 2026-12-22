import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  rectSortingStrategy,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { Action, PageRef, SourceDoc } from "../store";
import { PageCanvas } from "./PageCanvas";
import { pageView } from "../pages/geometry";
import type { Ann } from "../annotations/types";
import { AnnotationLayer } from "../annotations/AnnotationLayer";
import { FormLayer } from "../forms/FormLayer";
import { useFormValues } from "../forms/context";

const EMPTY: Ann[] = [];

type Layout = "rail" | "grid";

type Props = {
  layout: Layout;
  pages: PageRef[];
  docs: Record<string, SourceDoc>;
  selected: string[];
  current: string | null;
  dealKey: number;
  dispatch: (a: Action) => void;
  onOpen: (id: string) => void;
  annsByPage: Map<string, Ann[]>;
  fontsReady: boolean;
};

const BOX = { rail: 128, grid: 184 } as const;
const DEAL_LIMIT = 18;

export function ThumbList({ layout, pages, docs, selected, current, dealKey, dispatch, onOpen, annsByPage, fontsReady }: Props) {
  const listRef = useRef<HTMLDivElement>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const ids = useMemo(() => pages.map((p) => p.id), [pages]);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const tabStop = focusId && ids.includes(focusId) ? focusId : (current ?? ids[0]);

  // In the side rail, keep the page being read in view.
  useEffect(() => {
    if (layout !== "rail" || !current) return;
    const el = listRef.current?.querySelector<HTMLElement>(`[data-id="${current}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [current, layout]);

  function focusAt(i: number, e: KeyboardEvent) {
    const id = ids[Math.max(0, Math.min(ids.length - 1, i))];
    if (!id) return;
    setFocusId(id);
    listRef.current?.querySelector<HTMLElement>(`[data-id="${id}"]`)?.focus();
    if (e.shiftKey) dispatch({ type: "select", id, mode: "range" });
  }

  function columns() {
    if (layout === "rail") return 1;
    const items = listRef.current?.querySelectorAll<HTMLElement>("[data-id]");
    if (!items?.length) return 1;
    const top = items[0].offsetTop;
    let n = 0;
    for (const it of items) {
      if (it.offsetTop !== top) break;
      n++;
    }
    return Math.max(1, n);
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const id = (document.activeElement as HTMLElement | null)?.dataset.id;
    if (!id) return;
    const i = ids.indexOf(id);
    const cols = columns();
    const back = e.key === "ArrowUp" || (layout === "grid" && e.key === "ArrowLeft");
    const fwd = e.key === "ArrowDown" || (layout === "grid" && e.key === "ArrowRight");

    if (e.altKey && (back || fwd)) {
      e.preventDefault();
      const targets = selectedSet.has(id) ? selected : [id];
      dispatch({ type: "move", ids: targets, delta: back ? -1 : 1 });
      requestAnimationFrame(() =>
        listRef.current?.querySelector<HTMLElement>(`[data-id="${id}"]`)?.focus(),
      );
      return;
    }
    const step = e.key === "ArrowUp" || e.key === "ArrowDown" ? cols : 1;
    if (back) {
      e.preventDefault();
      focusAt(i - step, e);
    } else if (fwd) {
      e.preventDefault();
      focusAt(i + step, e);
    } else if (e.key === "Home") {
      e.preventDefault();
      focusAt(0, e);
    } else if (e.key === "End") {
      e.preventDefault();
      focusAt(ids.length - 1, e);
    } else if (e.key === " ") {
      e.preventDefault();
      dispatch({ type: "select", id, mode: "toggle" });
    } else if (e.key === "Enter") {
      e.preventDefault();
      dispatch({ type: "select", id, mode: "single" });
      onOpen(id);
    }
  }

  function onClick(e: MouseEvent, id: string) {
    setFocusId(id);
    if (e.shiftKey) dispatch({ type: "select", id, mode: "range" });
    else if (e.metaKey || e.ctrlKey) dispatch({ type: "select", id, mode: "toggle" });
    else {
      dispatch({ type: "select", id, mode: "single" });
      if (layout === "rail") onOpen(id);
    }
  }

  function onDragStart(e: DragStartEvent) {
    setActiveId(String(e.active.id));
  }
  function onDragEnd(e: DragEndEvent) {
    setActiveId(null);
    if (e.over && e.active.id !== e.over.id) {
      dispatch({ type: "reorder", activeId: String(e.active.id), overId: String(e.over.id) });
    }
  }

  const active = activeId ? pages.find((p) => p.id === activeId) : null;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragCancel={() => setActiveId(null)}
      accessibility={{
        screenReaderInstructions: {
          draggable: "Para mover una página con el teclado, pulsa Alt y una flecha.",
        },
        announcements: {
          onDragStart: () => "Moviendo la página.",
          onDragOver: ({ over }) => (over ? `Sobre la página ${ids.indexOf(String(over.id)) + 1}.` : ""),
          onDragEnd: ({ over }) => (over ? `Página colocada en la posición ${ids.indexOf(String(over.id)) + 1}.` : "Página sin mover."),
          onDragCancel: () => "Movimiento cancelado.",
        },
      }}
    >
      <SortableContext items={ids} strategy={layout === "rail" ? verticalListSortingStrategy : rectSortingStrategy}>
        <div
          ref={listRef}
          role="listbox"
          aria-label="Páginas del documento"
          aria-multiselectable="true"
          aria-orientation={layout === "rail" ? "vertical" : undefined}
          className={`thumbs thumbs-${layout}`}
          onKeyDown={onKeyDown}
          key={dealKey}
        >
          {pages.map((p, i) => (
            <SortableThumb
              key={p.id}
              page={p}
              doc={docs[p.docId]}
              number={i + 1}
              box={BOX[layout]}
              selected={selectedSet.has(p.id)}
              current={layout === "rail" && p.id === current}
              tabbable={p.id === tabStop}
              deal={i < DEAL_LIMIT ? i : -1}
              onClick={(e) => onClick(e, p.id)}
              onDoubleClick={() => onOpen(p.id)}
              onFocus={() => setFocusId(p.id)}
              anns={annsByPage.get(p.id) ?? EMPTY}
              fontsReady={fontsReady}
            />
          ))}
        </div>
      </SortableContext>
      <DragOverlay dropAnimation={{ duration: 200, easing: "cubic-bezier(0.16, 1, 0.3, 1)" }}>
        {active && (
          <div className="thumb thumb-lifted" style={{ width: BOX[layout] + 16 }}>
            <Paper page={active} doc={docs[active.docId]} box={BOX[layout]} anns={annsByPage.get(active.id) ?? EMPTY} fontsReady={fontsReady} />
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}

type ThumbProps = {
  page: PageRef;
  doc: SourceDoc;
  number: number;
  box: number;
  selected: boolean;
  current: boolean;
  tabbable: boolean;
  deal: number;
  onClick: (e: MouseEvent) => void;
  onDoubleClick: () => void;
  onFocus: () => void;
  anns: Ann[];
  fontsReady: boolean;
};

function SortableThumb({ page, doc, number, box, selected, current, tabbable, deal, anns, fontsReady, ...handlers }: ThumbProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: page.id });
  const style = {
    transform: CSS.Translate.toString(transform),
    transition,
    width: box + 16,
    "--i": deal,
  } as React.CSSProperties;

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      role="option"
      aria-selected={selected}
      aria-roledescription={undefined}
      aria-describedby={undefined}
      aria-current={current ? "page" : undefined}
      aria-label={`Página ${number}${page.rotation ? `, girada ${page.rotation}°` : ""}`}
      tabIndex={tabbable ? 0 : -1}
      data-id={page.id}
      data-dragging={isDragging}
      data-deal={deal >= 0}
      className="thumb"
      {...handlers}
    >
      <Paper page={page} doc={doc} box={box} anns={anns} fontsReady={fontsReady} />
      <span className="thumb-num">{number}</span>
    </div>
  );
}

/** The page drawn once, upright, then turned with CSS so a rotation animates instead of redrawing. */
function Paper({ page, doc, box, anns, fontsReady }: { page: PageRef; doc: SourceDoc; box: number; anns: Ann[]; fontsReady: boolean }) {
  // Upright (the page's own rotation only); the user's rotation turns the whole paper with CSS.
  const { base: { width: w, height: h }, kept } = pageView(doc.sizes[page.index], 0, page.crop);
  const scale = (box - 8) / Math.max(kept.w, kept.h);
  const fw = Math.round(w * scale);
  const k = fw / w;
  const angle = useAngle(page.rotation);
  const form = useFormValues();
  const fields = form.byPage.get(page.id);

  return (
    // The picture of the page is for the eyes; the option's label names it.
    <span className="thumb-box" style={{ width: box, height: box }} aria-hidden="true">
      <span
        className="paper paper-thumb"
        data-cropped={!!page.crop}
        style={{ width: Math.round(kept.w * k), height: Math.round(kept.h * k), transform: `rotate(${angle}deg)` }}
      >
        <span className="paper-full" style={{ width: fw, height: Math.round(h * k), left: -Math.round(kept.x * k), top: -Math.round(kept.y * k) }}>
          <PageCanvas doc={doc} index={page.index} width={fw} cache />
          {fields?.length ? (
            <FormLayer fields={fields} W={w} H={h} scale={k} rotation={0} values={form.values} computed={form.computed} />
          ) : null}
          {anns.length > 0 && <AnnotationLayer pageId={page.id} W={w} H={h} scale={k} rotation={0} anns={anns} fontsReady={fontsReady} />}
        </span>
      </span>
    </span>
  );
}

/** Turns 270° → 0° into one more quarter turn forward instead of three back. */
function useAngle(rotation: number) {
  const prev = useRef({ rotation, angle: rotation });
  if (prev.current.rotation !== rotation) {
    let delta = rotation - prev.current.rotation;
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;
    prev.current = { rotation, angle: prev.current.angle + delta };
  }
  return prev.current.angle;
}

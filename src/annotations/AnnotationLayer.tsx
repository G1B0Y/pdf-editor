import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import type { Action } from "../store";
import { uid } from "../store";
import type { Ann, Box, TextAnn, Tool, ToolProps } from "./types";
import { LINE_HEIGHT } from "./types";
import { arrowHead, bbox, clampBox, fitTo, resizeBox, simplify, smoothPath, toPageSpace, translate, type Handle } from "./geometry";
import { cssFont, layoutText, screenMeasure } from "./text";

export type LayerControl = {
  tool: Tool;
  props: ToolProps;
  selectedId: string | null;
  dispatch: (a: Action) => void;
  /** Called after a shape is placed, to go back to the selection tool. */
  onPlaced: () => void;
};

type Props = {
  pageId: string;
  /** Page size in points, with the page's own rotation applied. */
  W: number;
  H: number;
  /** CSS pixels per point. */
  scale: number;
  /** The rotation the user added; the layer turns with the page. */
  rotation: number;
  anns: Ann[];
  fontsReady: boolean;
  control?: LayerControl;
};

type Drag =
  | { mode: "create"; ann: Ann; start: { x: number; y: number } }
  | { mode: "move"; ann: Ann; start: { x: number; y: number }; moved: boolean }
  | { mode: "resize"; ann: Ann; handle: Handle; start: { x: number; y: number }; box: Box }
  | { mode: "point"; ann: Ann; end: 1 | 2 };

type Editing = { ann: TextAnn; isNew: boolean };

export function AnnotationLayer({ pageId, W, H, scale, rotation, anns, fontsReady, control }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const tool = control?.tool ?? "select";

  // Show the annotation being dragged in its new place, the rest as stored.
  const shown = useMemo(() => {
    let list = anns;
    if (drag && drag.mode !== "create") list = anns.map((a) => (a.id === drag.ann.id ? drag.ann : a));
    if (drag?.mode === "create") list = [...anns, drag.ann];
    if (editing) list = list.filter((a) => a.id !== editing.ann.id);
    return list;
  }, [anns, drag, editing]);

  // Layout of text boxes (lines, size), recomputed once the fonts can be measured.
  const textLayout = useMemo(() => {
    const m = new Map<string, ReturnType<typeof layoutText>>();
    for (const a of shown) if (a.kind === "text") m.set(a.id, layoutText(a, screenMeasure(a)));
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, fontsReady]);

  const boxOf = (a: Ann) => {
    const t = textLayout.get(a.id);
    return bbox(a, t ? { w: t.width, h: t.height } : undefined);
  };

  // Focus the text box as soon as it exists, so no keystroke is lost to the tool shortcuts.
  useLayoutEffect(() => {
    if (editing) textareaRef.current?.focus({ preventScroll: true });
  }, [editing?.ann.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Double-click on a text box from outside (or Enter) asks to edit it.
  useEffect(() => {
    const el = ref.current;
    if (!el || !control) return;
    const onEdit = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      const a = anns.find((x) => x.id === id);
      if (a?.kind === "text") setEditing({ ann: a, isNew: false });
    };
    el.addEventListener("pliego:edit", onEdit);
    return () => el.removeEventListener("pliego:edit", onEdit);
  }, [anns, control]);

  function point(e: { clientX: number; clientY: number }) {
    const rect = ref.current!.parentElement!.getBoundingClientRect();
    return toPageSpace(e.clientX, e.clientY, rect, scale, rotation, W, H);
  }

  function commitEditing() {
    if (!editing || !control) return;
    const { ann, isNew } = editing;
    const text = ann.text.replace(/\s+$/, "");
    setEditing(null);
    if (isNew) {
      if (text.trim()) control.dispatch({ type: "addAnn", ann: { ...ann, text } });
      control.onPlaced();
      return;
    }
    const before = anns.find((a) => a.id === ann.id);
    if (!text.trim()) control.dispatch({ type: "removeAnn", id: ann.id });
    else if (before && JSON.stringify(before) !== JSON.stringify({ ...ann, text }))
      control.dispatch({ type: "updateAnn", ann: { ...ann, text } });
  }

  function onPointerDown(e: RPointerEvent<HTMLDivElement>) {
    if (!control || e.button !== 0) return;
    if (editing) {
      commitEditing();
      return;
    }
    const p = point(e);
    const target = e.target as HTMLElement;
    const handle = target.dataset.handle as Handle | "p1" | "p2" | undefined;
    const hitId = target.closest<HTMLElement>("[data-ann]")?.dataset.ann;

    if (tool === "select" || handle) {
      const id = hitId ?? (handle ? control.selectedId : null);
      const ann = id ? anns.find((a) => a.id === id) : null;
      if (!ann) {
        control.dispatch({ type: "selectAnn", id: null });
        return;
      }
      e.preventDefault();
      control.dispatch({ type: "selectAnn", id: ann.id });
      ref.current!.setPointerCapture(e.pointerId);
      if (handle === "p1" || handle === "p2") setDrag({ mode: "point", ann, end: handle === "p1" ? 1 : 2 });
      else if (handle) setDrag({ mode: "resize", ann, handle, start: p, box: boxOf(ann) });
      else setDrag({ mode: "move", ann, start: p, moved: false });
      return;
    }

    e.preventDefault();
    ref.current!.setPointerCapture(e.pointerId);
    const { props } = control;
    const base = { id: uid("a"), pageId };
    let ann: Ann | null = null;
    switch (tool) {
      case "rect":
      case "ellipse":
        ann = { ...base, kind: tool, x: p.x, y: p.y, w: 0, h: 0, color: props.color, width: props.width, fill: props.fill };
        break;
      case "highlight":
        ann = { ...base, kind: "highlight", x: p.x, y: p.y, w: 0, h: 0, color: props.marker };
        break;
      case "arrow":
        ann = { ...base, kind: "arrow", x1: p.x, y1: p.y, x2: p.x, y2: p.y, color: props.color, width: props.width };
        break;
      case "ink":
        ann = { ...base, kind: "ink", paths: [[[p.x, p.y]]], color: props.color, width: props.width };
        break;
      case "text":
        ann = {
          ...base,
          kind: "text",
          x: p.x,
          y: p.y,
          w: null,
          text: "",
          font: props.font,
          size: props.size,
          bold: props.bold,
          italic: props.italic,
          color: props.color,
        };
        break;
    }
    if (ann) setDrag({ mode: "create", ann, start: p });
  }

  function onPointerMove(e: RPointerEvent<HTMLDivElement>) {
    if (!drag) return;
    const p = point(e);
    if (drag.mode === "create") {
      const a = drag.ann;
      const s = drag.start;
      let next: Ann = a;
      if (a.kind === "ink") {
        const last = a.paths[0][a.paths[0].length - 1];
        if (Math.hypot(p.x - last[0], p.y - last[1]) < 0.6) return;
        next = { ...a, paths: [[...a.paths[0], [p.x, p.y]]] };
      } else if (a.kind === "arrow") {
        let { x, y } = p;
        if (e.shiftKey) {
          // Snap to 45° steps.
          const ang = Math.round(Math.atan2(y - s.y, x - s.x) / (Math.PI / 4)) * (Math.PI / 4);
          const len = Math.hypot(x - s.x, y - s.y);
          x = s.x + len * Math.cos(ang);
          y = s.y + len * Math.sin(ang);
        }
        next = { ...a, x2: x, y2: y };
      } else if (a.kind === "text") {
        next = { ...a, x: Math.min(s.x, p.x), y: s.y, w: Math.abs(p.x - s.x) > 12 ? Math.abs(p.x - s.x) : null };
      } else {
        let w = p.x - s.x;
        let h = p.y - s.y;
        if (e.shiftKey && a.kind !== "highlight") {
          const m = Math.max(Math.abs(w), Math.abs(h));
          w = Math.sign(w || 1) * m;
          h = Math.sign(h || 1) * m;
        }
        next = { ...a, x: Math.min(s.x, s.x + w), y: Math.min(s.y, s.y + h), w: Math.abs(w), h: Math.abs(h) } as Ann;
      }
      setDrag({ ...drag, ann: next });
    } else if (drag.mode === "move") {
      const orig = anns.find((a) => a.id === drag.ann.id)!;
      const dx = p.x - drag.start.x;
      const dy = p.y - drag.start.y;
      if (!drag.moved && Math.hypot(dx, dy) * scale < 3) return;
      const b = boxOf(orig);
      const c = clampBox({ ...b, x: b.x + dx, y: b.y + dy }, W, H);
      setDrag({ ...drag, ann: translate(orig, c.x - b.x, c.y - b.y), moved: true });
    } else if (drag.mode === "resize") {
      const orig = anns.find((a) => a.id === drag.ann.id)!;
      const keep = e.shiftKey !== (orig.kind === "image" || orig.kind === "ink");
      const box = resizeBox(drag.box, drag.handle, p.x - drag.start.x, p.y - drag.start.y, keep);
      setDrag({ ...drag, ann: fitTo(orig, drag.box, box) });
    } else if (drag.mode === "point") {
      const a = drag.ann;
      if (a.kind !== "arrow" && a.kind !== "line") return;
      setDrag({ ...drag, ann: drag.end === 1 ? { ...a, x1: p.x, y1: p.y } : { ...a, x2: p.x, y2: p.y } });
    }
  }

  function onPointerUp() {
    if (!drag || !control) return;
    const d = drag;
    setDrag(null);
    if (d.mode === "create") {
      const a = d.ann;
      if (a.kind === "text") {
        setEditing({ ann: { ...a, y: a.y - (a.size * LINE_HEIGHT) / 2 }, isNew: true });
        return;
      }
      if (a.kind === "ink") {
        const pts = simplify(a.paths[0]);
        control.dispatch({ type: "addAnn", ann: { ...a, paths: [pts] } });
        return;
      }
      const b = bbox(a);
      // A click without dragging places a shape of a sensible size.
      if (Math.max(b.w, b.h) * scale < 4) {
        if (a.kind === "arrow") {
          control.dispatch({ type: "addAnn", ann: { ...a, x2: a.x1 + 96, y2: a.y1 } });
        } else {
          const size = a.kind === "highlight" ? { w: 120, h: 16 } : { w: 96, h: 64 };
          control.dispatch({ type: "addAnn", ann: { ...a, ...size } as Ann });
        }
      } else control.dispatch({ type: "addAnn", ann: a });
      if (a.kind !== "highlight") control.onPlaced();
      return;
    }
    if (d.mode === "move" && !d.moved) return;
    control.dispatch({ type: "updateAnn", ann: d.ann });
  }

  function onDoubleClick(e: React.MouseEvent) {
    // While a drag holds pointer capture, the event targets the layer itself: use the selection then.
    const id = (e.target as HTMLElement).closest<HTMLElement>("[data-ann]")?.dataset.ann ?? control?.selectedId;
    const a = id && anns.find((x) => x.id === id);
    if (a && a.kind === "text" && control) setEditing({ ann: a, isNew: false });
  }

  const interactive = !!control;
  const sel = control?.selectedId ? shown.find((a) => a.id === control.selectedId) : null;
  const hs = 9 / scale;
  const hairline = 1.5 / scale;

  const transform = `translate(-50%, -50%) rotate(${rotation}deg) scale(${scale})`;
  const highlights = shown.filter((a) => a.kind === "highlight");

  return (
    <>
    {/* Highlights sit in their own layer, blended with the page itself (a transformed parent would isolate them). */}
    {highlights.length > 0 && (
      <div className="ann-overlay ann-marker" style={{ width: W, height: H, transform }} aria-hidden="true">
        {highlights.map((a) =>
          a.kind === "highlight" ? (
            <div key={a.id} className="ann-hl" style={{ left: a.x, top: a.y, width: a.w, height: a.h, background: a.color }} />
          ) : null,
        )}
      </div>
    )}
    <div
      ref={ref}
      className="ann-overlay"
      data-tool={interactive ? tool : undefined}
      data-interactive={interactive}
      style={{ width: W, height: H, transform }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => setDrag(null)}
      onDoubleClick={onDoubleClick}
      data-page-layer={pageId}
    >
      {shown.map((a) =>
        a.kind === "image" ? (
          <img key={a.id} className="ann-img" src={a.src} alt="" draggable={false} style={{ left: a.x, top: a.y, width: a.w, height: a.h }} />
        ) : null,
      )}

      <svg className="ann-svg" width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
        {shown.map((a) => {
          switch (a.kind) {
            case "rect":
              return (
                <rect
                  key={a.id}
                  x={a.x + (a.fill ? 0 : a.width / 2)}
                  y={a.y + (a.fill ? 0 : a.width / 2)}
                  width={Math.max(0, a.w - (a.fill ? 0 : a.width))}
                  height={Math.max(0, a.h - (a.fill ? 0 : a.width))}
                  fill={a.fill ? a.color : "none"}
                  stroke={a.fill ? "none" : a.color}
                  strokeWidth={a.width}
                />
              );
            case "ellipse":
              return (
                <ellipse
                  key={a.id}
                  cx={a.x + a.w / 2}
                  cy={a.y + a.h / 2}
                  rx={Math.max(0, a.w / 2 - (a.fill ? 0 : a.width / 2))}
                  ry={Math.max(0, a.h / 2 - (a.fill ? 0 : a.width / 2))}
                  fill={a.fill ? a.color : "none"}
                  stroke={a.fill ? "none" : a.color}
                  strokeWidth={a.width}
                />
              );
            case "arrow":
            case "line":
              return (
                <g key={a.id}>
                  <line x1={a.x1} y1={a.y1} x2={a.x2} y2={a.y2} stroke={a.color} strokeWidth={a.width} strokeLinecap="round" />
                  {a.kind === "arrow" && <path d={arrowHead(a.x1, a.y1, a.x2, a.y2, a.width)} fill={a.color} />}
                </g>
              );
            case "ink":
              return (
                <g key={a.id} fill="none" stroke={a.color} strokeWidth={a.width} strokeLinecap="round" strokeLinejoin="round">
                  {a.paths.map((p, i) => (
                    <path key={i} d={smoothPath(p)} />
                  ))}
                </g>
              );
            case "text": {
              const t = textLayout.get(a.id);
              if (!t) return null;
              return (
                <text
                  key={a.id}
                  fill={a.color}
                  style={{ font: cssFont(a) }}
                  xmlSpace="preserve"
                >
                  {t.lines.map((line, i) => (
                    <tspan key={i} x={a.x} y={a.y + t.baselines[i]}>
                      {line || " "}
                    </tspan>
                  ))}
                </text>
              );
            }
            default:
              return null;
          }
        })}
      </svg>

      {interactive && tool === "select" && (
        <div className="ann-hits">
          {shown.map((a) => {
            const b = boxOf(a);
            const pad = 4 / scale;
            return (
              <div
                key={a.id}
                data-ann={a.id}
                className="ann-hit"
                style={{ left: b.x - pad, top: b.y - pad, width: b.w + pad * 2, height: b.h + pad * 2 }}
              />
            );
          })}
        </div>
      )}

      {interactive && sel && !editing && (
        <Selection ann={sel} box={boxOf(sel)} hs={hs} line={hairline} dragging={!!drag} />
      )}

      {editing && (
        <TextEditor
          refEl={textareaRef}
          ann={editing.ann}
          line={hairline}
          onChange={(text) => setEditing({ ...editing, ann: { ...editing.ann, text } })}
          onDone={commitEditing}
        />
      )}
    </div>
    </>
  );
}

function Selection({ ann, box, hs, line, dragging }: { ann: Ann; box: Box; hs: number; line: number; dragging: boolean }) {
  if (ann.kind === "arrow" || ann.kind === "line") {
    return (
      <div className="ann-sel" data-dragging={dragging}>
        {(
          [
            ["p1", ann.x1, ann.y1],
            ["p2", ann.x2, ann.y2],
          ] as const
        ).map(([h, x, y]) => (
          <span key={h} data-handle={h} className="ann-handle" style={{ left: x - hs / 2, top: y - hs / 2, width: hs, height: hs, borderWidth: line }} />
        ))}
      </div>
    );
  }
  const handles: Handle[] = ann.kind === "text" ? ["w", "e"] : ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
  const pos = (h: Handle) => ({
    left: box.x + (h.includes("w") ? 0 : h.includes("e") ? box.w : box.w / 2) - hs / 2,
    top: box.y + (h.includes("n") ? 0 : h.includes("s") ? box.h : box.h / 2) - hs / 2,
  });
  return (
    <div className="ann-sel" data-dragging={dragging}>
      <span className="ann-frame" style={{ left: box.x, top: box.y, width: box.w, height: box.h, outlineWidth: line }} />
      {handles.map((h) => (
        <span
          key={h}
          data-handle={h}
          data-dir={h}
          className="ann-handle"
          style={{ ...pos(h), width: hs, height: hs, borderWidth: line }}
        />
      ))}
    </div>
  );
}

function TextEditor({
  refEl,
  ann,
  line,
  onChange,
  onDone,
}: {
  refEl: React.RefObject<HTMLTextAreaElement | null>;
  ann: TextAnn;
  line: number;
  onChange: (t: string) => void;
  onDone: () => void;
}) {
  const layout = layoutText({ ...ann, text: ann.text || " " }, screenMeasure(ann));
  const width = ann.w ?? Math.max(ann.size * 4, layout.width + ann.size);
  return (
    <textarea
      ref={refEl}
      autoFocus
      className="ann-editor"
      value={ann.text}
      aria-label="Texto"
      spellCheck
      onChange={(e) => onChange(e.target.value)}
      onBlur={onDone}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) {
          e.preventDefault();
          onDone();
        }
        e.stopPropagation();
      }}
      style={{
        left: ann.x,
        top: ann.y,
        width,
        height: layout.height,
        font: cssFont(ann),
        lineHeight: LINE_HEIGHT,
        color: ann.color,
        outlineWidth: line,
        outlineOffset: 2 * line,
      }}
    />
  );
}

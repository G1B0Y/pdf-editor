import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import type { Action, SourceDoc } from "../store";
import { uid } from "../store";
import { makeReplacement, pageTargets, type Target } from "../textedit/replace";
import type { TextLine } from "../textedit/lines";
import type { Ann, Box, TextAnn, Tool, ToolProps } from "./types";
import { LINE_HEIGHT } from "./types";
import { arrowHead, bbox, clampBox, coverBox, union, fitTo, resizeBox, simplify, smoothPath, toPageSpace, translate, type Handle } from "./geometry";
import { cssFont, layoutText, screenMeasure } from "./text";
import { canvasMeasure, glyphAt, glyphsFromLines, pageGlyphs, rangeRects, rangeText, wordAt, type Glyph } from "./highlightText";

export type LayerControl = {
  tool: Tool;
  props: ToolProps;
  selectedId: string | null;
  dispatch: (a: Action) => void;
  /** Called after a shape is placed, to go back to the selection tool. */
  onPlaced: () => void;
  /** Families of the fonts installed on this computer, if the user shared them. */
  localFonts: string[];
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
  /** Where the page comes from, to read its own text. */
  source?: { doc: SourceDoc; index: number; ocr?: TextLine[] };
};

type Drag =
  | { mode: "create"; ann: Ann; start: { x: number; y: number } }
  /** Highlighting the page's own text, from the character pressed on. */
  | { mode: "mark"; ann: Ann; start: { x: number; y: number }; anchor: number; moved: boolean }
  | { mode: "move"; ann: Ann; start: { x: number; y: number }; moved: boolean }
  | { mode: "resize"; ann: Ann; handle: Handle; start: { x: number; y: number }; box: Box }
  | { mode: "point"; ann: Ann; end: 1 | 2 };

type Editing = { ann: TextAnn; isNew: boolean };

export function AnnotationLayer({ pageId, W, H, scale, rotation, anns, fontsReady, control, source }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const tool = control?.tool ?? "select";
  const scope = control?.props.scope ?? "paragraph";
  const editText = tool === "edittext" && !!control && !!source;

  // The page's own lines, read once the edit-text tool is in use.
  const [targets, setTargets] = useState<Target[] | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  useEffect(() => {
    if (!editText || !source) return;
    let live = true;
    pageTargets(source.doc, source.index, scope, source.ocr).then(
      (t) => live && setTargets(t),
      () => live && setTargets([]),
    );
    return () => {
      live = false;
    };
  }, [editText, source?.doc, source?.index, source?.ocr, scope]); // eslint-disable-line react-hooks/exhaustive-deps

  // The page's characters, read once the highlighter is in use: it follows the text, also text read by OCR.
  const marking = tool === "highlight" && !!control && !!source;
  const [glyphs, setGlyphs] = useState<Glyph[] | null>(null);
  const [overText, setOverText] = useState(false);
  useEffect(() => {
    if (!marking || !source) return;
    let live = true;
    pageGlyphs(source.doc.id, source.doc.proxy, source.index).then(
      (g) => live && setGlyphs(source.ocr?.length ? [...g, ...glyphsFromLines(source.ocr, canvasMeasure)] : g),
      () => live && setGlyphs(source.ocr?.length ? glyphsFromLines(source.ocr, canvasMeasure) : []),
    );
    return () => {
      live = false;
    };
  }, [marking, source?.doc, source?.index, source?.ocr]); // eslint-disable-line react-hooks/exhaustive-deps

  // Text boxes that stand in for the page's own text, including the one being typed.
  const replacing = useMemo(() => {
    const list = anns.filter((a): a is TextAnn => a.kind === "text" && !!a.replace);
    if (editing?.ann.replace && !list.some((a) => a.id === editing.ann.id)) list.push(editing.ann);
    return list.map((a) => (editing && a.id === editing.ann.id ? editing.ann : drag && drag.ann.id === a.id ? (drag.ann as TextAnn) : a));
  }, [anns, editing, drag]);
  const replacedLines = useMemo(() => new Set(replacing.flatMap((a) => a.replace!.lines.map((l) => l.id))), [replacing]);

  // Show the annotation being dragged in its new place, the rest as stored.
  const shown = useMemo(() => {
    let list = anns;
    if (drag && drag.mode !== "create" && drag.mode !== "mark") list = anns.map((a) => (a.id === drag.ann.id ? drag.ann : a));
    if (drag?.mode === "create" || drag?.mode === "mark") list = [...anns, drag.ann];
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
    const b = bbox(a, t ? { w: t.width, h: t.height } : undefined);
    // Text taken out and left empty: the box is where the old text was.
    if (a.kind === "text" && a.replace && !a.text.trim()) return union(a.replace.lines.map(coverBox));
    return b;
  };
  /** Where a click picks the annotation: its box, and for replacements also the old text's place. */
  const hitOf = (a: Ann) => (a.kind === "text" && a.replace ? union([boxOf(a), ...a.replace.lines.map(coverBox)]) : boxOf(a));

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
    if (isNew && ann.replace) {
      // Unchanged text needs no replacement; empty text takes the old one out.
      if (text !== ann.replace.original) {
        control.dispatch({ type: "addAnn", ann: { ...ann, text } });
        control.dispatch({ type: "selectAnn", id: null });
      }
      return;
    }
    if (isNew) {
      if (text.trim()) control.dispatch({ type: "addAnn", ann: { ...ann, text } });
      control.onPlaced();
      return;
    }
    const before = anns.find((a) => a.id === ann.id);
    if (!text.trim() && !ann.replace) control.dispatch({ type: "removeAnn", id: ann.id });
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

    if (tool === "edittext" && !handle) {
      e.preventDefault();
      const existing = hitId ? anns.find((a) => a.id === hitId) : null;
      if (existing?.kind === "text") {
        control.dispatch({ type: "selectAnn", id: existing.id });
        setEditing({ ann: existing, isNew: false });
        return;
      }
      const tid = target.closest<HTMLElement>("[data-target]")?.dataset.target;
      const t = tid && targets?.find((x) => x.id === tid);
      control.dispatch({ type: "selectAnn", id: null });
      if (!t || !source || opening) return;
      setOpening(t.id);
      makeReplacement(source.doc, source.index, source.doc.sizes[source.index].rotate, pageId, t, control.localFonts)
        .then((ann) => setEditing({ ann, isNew: true }))
        .finally(() => setOpening(null));
      return;
    }

    if (tool === "select" || handle) {
      const id = hitId ?? (handle ? control.selectedId : null);
      const ann = id ? anns.find((a) => a.id === id) : null;
      if (!ann) {
        control.dispatch({ type: "selectAnn", id: null });
        return;
      }
      e.preventDefault();
      control.dispatch({ type: "selectAnn", id: ann.id });
      // Highlighted text belongs where the text is: it is selected, not moved.
      if (ann.kind === "highlight" && ann.rects) return;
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
    // On text, the highlighter marks characters; away from it, it draws a free box.
    const anchor = tool === "highlight" && glyphs ? glyphAt(glyphs, p.x, p.y, true) : -1;
    if (anchor >= 0 && glyphs) {
      const ann = marked({ ...base, kind: "highlight", x: 0, y: 0, w: 0, h: 0, color: props.marker }, glyphs, anchor, anchor);
      setDrag({ mode: "mark", ann, start: p, anchor, moved: false });
      return;
    }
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
    if (!drag) {
      // The cursor says whether a press will mark text or draw a box.
      if (marking && glyphs) {
        const p = point(e);
        const over = glyphAt(glyphs, p.x, p.y, true) >= 0;
        if (over !== overText) setOverText(over);
      }
      return;
    }
    const p = point(e);
    if (drag.mode === "mark") {
      if (!glyphs || drag.ann.kind !== "highlight") return;
      if (!drag.moved && Math.hypot(p.x - drag.start.x, p.y - drag.start.y) * scale < 3) return;
      const end = glyphAt(glyphs, p.x, p.y);
      setDrag({ ...drag, moved: true, ann: marked(drag.ann, glyphs, drag.anchor, end) });
      return;
    }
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
        // A flat stroke of the highlighter marks a line's height, as a real marker would.
        if (next.kind === "highlight" && next.h * scale < 6) next = { ...next, y: s.y - 7, h: 14 };
      }
      setDrag({ ...drag, ann: next });
    } else if (drag.mode === "move") {
      const orig = anns.find((a) => a.id === drag.ann.id);
      // Gone while dragging (undone with the keyboard, for instance): stop the drag.
      if (!orig) return setDrag(null);
      const dx = p.x - drag.start.x;
      const dy = p.y - drag.start.y;
      if (!drag.moved && Math.hypot(dx, dy) * scale < 3) return;
      const b = boxOf(orig);
      const c = clampBox({ ...b, x: b.x + dx, y: b.y + dy }, W, H);
      setDrag({ ...drag, ann: translate(orig, c.x - b.x, c.y - b.y), moved: true });
    } else if (drag.mode === "resize") {
      const orig = anns.find((a) => a.id === drag.ann.id);
      if (!orig) return setDrag(null);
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
    if (d.mode === "mark") {
      if (d.ann.kind !== "highlight" || !glyphs) return;
      // A click without dragging marks the word under it.
      const ann = d.moved ? d.ann : marked(d.ann, glyphs, ...wordAt(glyphs, d.anchor));
      if (ann.kind === "highlight" && ann.rects?.length) control.dispatch({ type: "addAnn", ann });
      return;
    }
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
    if (!anns.some((a) => a.id === d.ann.id)) return;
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
    {/* Patches over the page's own text where a replacement stands in for it. */}
    {replacing.length > 0 && (
      <div className="ann-overlay ann-covers" style={{ width: W, height: H, transform }} aria-hidden="true">
        {replacing.flatMap((a) =>
          a.replace!.lines.map((l) => {
            const b = coverBox(l);
            return <div key={a.id + l.id} className="ann-cover" style={{ left: b.x, top: b.y, width: b.w, height: b.h, background: a.replace!.bg }} />;
          }),
        )}
      </div>
    )}
    {/* Highlights sit in their own layer, blended with the page itself (a transformed parent would isolate them). */}
    {highlights.length > 0 && (
      <div className="ann-overlay ann-marker" style={{ width: W, height: H, transform }} aria-hidden="true">
        {highlights.map((a) =>
          a.kind === "highlight" ? (
            a.rects ? (
              a.rects.map((r, i) => (
                <div key={a.id + i} className="ann-hl" style={{ left: r.x, top: r.y, width: r.w, height: r.h, background: a.color }} />
              ))
            ) : (
              <div key={a.id} className="ann-hl" style={{ left: a.x, top: a.y, width: a.w, height: a.h, background: a.color }} />
            )
          ) : null,
        )}
      </div>
    )}
    <div
      ref={ref}
      className="ann-overlay"
      data-tool={interactive ? tool : undefined}
      data-over-text={marking && overText}
      data-interactive={interactive}
      style={{ width: W, height: H, transform }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => setDrag(null)}
      onDoubleClick={onDoubleClick}
      data-page-layer={interactive ? pageId : undefined}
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

      {editText && targets && (
        <div className="ann-targets" data-scope={scope}>
          {targets
            .filter((t) => !t.lines.some((l) => replacedLines.has(l.id)))
            .map((t) => {
              const b = union(t.lines.map(coverBox));
              return (
                <div
                  key={t.id}
                  data-target={t.id}
                  data-opening={opening === t.id}
                  className="ann-target"
                  title={t.text}
                  style={{ left: b.x, top: b.y, width: b.w, height: b.h, borderWidth: hairline }}
                />
              );
            })}
        </div>
      )}

      {interactive && (tool === "select" || editText) && (
        <div className="ann-hits">
          {(editText ? shown.filter((a) => a.kind === "text" && a.replace) : shown).map((a) => {
            const pad = 4 / scale;
            // Highlighted text is picked on its lines, not on the whole area they span.
            if (a.kind === "highlight" && a.rects)
              return a.rects.map((r, i) => (
                <div
                  key={a.id + i}
                  data-ann={a.id}
                  className="ann-hit"
                  data-kind="marked"
                  title={a.text}
                  style={{ left: r.x - pad, top: r.y - pad, width: r.w + pad * 2, height: r.h + pad * 2 }}
                />
              ));
            const b = hitOf(a);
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

/** A highlight over the characters from i to j: a box per line, and the outer box around them. */
function marked(a: Ann, glyphs: Glyph[], i: number, j: number): Ann {
  if (a.kind !== "highlight") return a;
  const rects = rangeRects(glyphs, i, j);
  if (!rects.length) return { ...a, rects: [] };
  return { ...a, ...union(rects), rects, text: rangeText(glyphs, i, j) };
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
  if (ann.kind === "highlight" && ann.rects) {
    // It follows the text: no handles, a frame around each line.
    return (
      <div className="ann-sel" data-dragging={dragging}>
        {ann.rects.map((r, i) => (
          <span key={i} className="ann-frame" style={{ left: r.x, top: r.y, width: r.w, height: r.h, outlineWidth: line }} />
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
      data-replace={!!ann.replace}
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
        lineHeight: ann.leading ?? LINE_HEIGHT,
        color: ann.color,
        outlineWidth: line,
        outlineOffset: 2 * line,
      }}
    />
  );
}

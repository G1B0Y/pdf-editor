import { useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { CalendarDays, ChevronDown, List, PenLine, Type } from "lucide-react";
import type { Box } from "../annotations/types";
import { clampBox, resizeBox, toPageSpace, unrotate, type Handle } from "../annotations/geometry";
import { defaultSize, type FieldDef, type FieldTool } from "./model";

export type DesignControl = {
  tool: FieldTool | "select";
  selectedId: string | null;
  onSelect: (id: string | null, pageId?: string) => void;
  /** A field moved or resized: the new box. */
  onBox: (field: FieldDef, box: Box) => void;
  /** A new field drawn with a field tool. */
  onCreate: (pageId: string, tool: FieldTool, box: Box) => void;
};

type Props = {
  pageId: string;
  fields: FieldDef[];
  W: number;
  H: number;
  scale: number;
  rotation: number;
  control: DesignControl;
};

type Drag =
  | { mode: "move"; id: string; start: { x: number; y: number }; orig: Box; moved: boolean }
  | { mode: "resize"; id: string; handle: Handle; start: { x: number; y: number }; orig: Box }
  | { mode: "draw"; start: { x: number; y: number }; box: Box };

const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

/** Every field of the page as a box to pick, move and resize; with a field tool, a place to draw new ones. */
export function DesignLayer({ pageId, fields, W, H, scale, rotation, control }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [live, setLive] = useState<Box | null>(null);
  const transform = `translate(-50%, -50%) rotate(${rotation}deg) scale(${scale})`;
  const hs = 9 / scale;
  const line = 1.5 / scale;

  function point(e: { clientX: number; clientY: number }) {
    const rect = ref.current!.parentElement!.getBoundingClientRect();
    return toPageSpace(e.clientX, e.clientY, rect, scale, rotation, W, H);
  }

  function onPointerDown(e: RPointerEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    const t = e.target as HTMLElement;
    const p = point(e);
    const handle = t.dataset.handle as Handle | undefined;
    const id = t.closest<HTMLElement>("[data-def]")?.dataset.def;
    if (handle && control.selectedId) {
      const f = fields.find((x) => x.id === control.selectedId);
      if (!f) return;
      e.preventDefault();
      ref.current!.setPointerCapture(e.pointerId);
      setDrag({ mode: "resize", id: f.id, handle, start: p, orig: f.box });
      setLive(f.box);
      return;
    }
    if (control.tool !== "select") {
      e.preventDefault();
      ref.current!.setPointerCapture(e.pointerId);
      const box = { x: p.x, y: p.y, w: 0, h: 0 };
      setDrag({ mode: "draw", start: p, box });
      setLive(box);
      return;
    }
    if (id) {
      const f = fields.find((x) => x.id === id)!;
      e.preventDefault();
      control.onSelect(id, pageId);
      ref.current!.setPointerCapture(e.pointerId);
      setDrag({ mode: "move", id, start: p, orig: f.box, moved: false });
      setLive(f.box);
      return;
    }
    control.onSelect(null);
  }

  function onPointerMove(e: RPointerEvent<HTMLDivElement>) {
    if (!drag) return;
    const p = point(e);
    const dx = p.x - drag.start.x;
    const dy = p.y - drag.start.y;
    if (drag.mode === "move") {
      if (!drag.moved && Math.hypot(dx * scale, dy * scale) < 3) return;
      if (!drag.moved) setDrag({ ...drag, moved: true });
      setLive(clampBox({ ...drag.orig, x: drag.orig.x + dx, y: drag.orig.y + dy }, W, H));
    } else if (drag.mode === "resize") {
      setLive(resizeBox(drag.orig, drag.handle, dx, dy, false));
    } else {
      setLive({ x: Math.min(p.x, drag.start.x), y: Math.min(p.y, drag.start.y), w: Math.abs(dx), h: Math.abs(dy) });
    }
  }

  function onPointerUp() {
    if (!drag) return;
    const box = live;
    setDrag(null);
    setLive(null);
    if (!box) return;
    if (drag.mode === "draw") {
      const tool = control.tool as FieldTool;
      const size = defaultSize(tool);
      // A click (or a tiny drag) places a field of the usual size with its corner at the click.
      const small = box.w * scale < 6 && box.h * scale < 6;
      const square = tool === "checkbox" || tool === "radio";
      let b = small ? { x: drag.start.x, y: drag.start.y, ...size } : box;
      if (square && !small) {
        const s = Math.max(8, Math.min(b.w, b.h));
        b = { ...b, w: s, h: s };
      }
      b = { ...b, w: Math.max(b.w, 8), h: Math.max(b.h, 8) };
      control.onCreate(pageId, tool, round(clampBox(b, W, H)));
      return;
    }
    const f = fields.find((x) => x.id === drag.id);
    if (!f) return;
    if (drag.mode === "move" && !drag.moved) return;
    control.onBox(f, round(box));
  }

  return (
    <div
      ref={ref}
      className="design-layer"
      data-tool={control.tool}
      style={{ width: W, height: H, transform }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        setDrag(null);
        setLive(null);
      }}
    >
      {fields.map((f) => {
        const selected = f.id === control.selectedId;
        const b = (drag && "id" in drag && drag.id === f.id && live) || f.box;
        return (
          <div
            key={f.id}
            className="df"
            data-def={f.id}
            data-kind={f.kind}
            data-selected={selected}
            data-own={!!f.origin}
            style={{ left: b.x, top: b.y, width: b.w, height: b.h, outlineWidth: selected ? line * 1.4 : line }}
            title={f.name}
          >
            <FieldGlyph f={f} />
            {f.kind !== "checkbox" && f.kind !== "radio" && (
              <span className="df-name" style={{ fontSize: Math.min(11, Math.max(6, (f.turn % 180 ? b.w : b.h) * 0.45)) }}>
                {f.name}
              </span>
            )}
          </div>
        );
      })}
      {drag?.mode === "draw" && live && <div className="df df-new" style={{ left: live.x, top: live.y, width: live.w, height: live.h, outlineWidth: line }} />}
      {(() => {
        const f = fields.find((x) => x.id === control.selectedId);
        if (!f || drag?.mode === "move") return null;
        const b = (drag?.mode === "resize" && live) || f.box;
        // A small box gets corner handles only, a tick-sized one just the lower right: the others would hide it.
        const small = Math.min(b.w, b.h) * scale < 24;
        const tiny = Math.max(b.w, b.h) * scale < 24;
        const shown = tiny ? (["se"] as Handle[]) : small ? (["nw", "ne", "se", "sw"] as Handle[]) : HANDLES;
        return shown.map((h) => (
          <span
            key={h}
            data-handle={h}
            data-dir={h}
            className="ann-handle"
            style={{
              left: b.x + (h.includes("w") ? 0 : h.includes("e") ? b.w : b.w / 2) - hs / 2,
              top: b.y + (h.includes("n") ? 0 : h.includes("s") ? b.h : b.h / 2) - hs / 2,
              width: hs,
              height: hs,
              borderWidth: line,
            }}
          />
        ));
      })()}
    </div>
  );
}

function FieldGlyph({ f }: { f: FieldDef }) {
  const s = Math.max(6, Math.min(14, Math.min(f.box.w, f.box.h) * 0.6));
  if (f.kind === "checkbox") return <span className="df-mark" style={{ fontSize: Math.min(f.box.w, f.box.h) * 0.8 }} aria-hidden="true">✓</span>;
  if (f.kind === "radio") return <span className="df-mark df-dot" aria-hidden="true" />;
  const Icon = f.kind === "signature" ? PenLine : f.kind === "combo" ? ChevronDown : f.kind === "list" ? List : f.format?.type === "date" ? CalendarDays : Type;
  return <Icon className="df-icon" size={s} strokeWidth={2} aria-hidden="true" />;
}

const round = (b: Box): Box => ({ x: r1(b.x), y: r1(b.y), w: r1(b.w), h: r1(b.h) });
const r1 = (n: number) => Math.round(n * 10) / 10;

/** A step of the arrow keys, turned into page space. */
export function nudge(key: string, big: boolean, rotation: number): [number, number] | null {
  const step = big ? 10 : 1;
  const d: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
  const v = d[key];
  if (!v) return null;
  const [x, y] = unrotate(v[0], v[1], rotation);
  return [x, y];
}

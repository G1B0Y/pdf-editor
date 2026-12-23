import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import type { Action, SourceDoc } from "../store";
import { uid } from "../store";
import { makeReplacement, pageTargets, type Target } from "../textedit/replace";
import type { TextLine } from "../textedit/lines";
import type { Ann, Box, CalloutAnn, ImageAnn, LinkAnn, MarkKind, MeasureAnn, NoteAnn, PolyAnn, StampAnn, TextAnn, TextSel, Tool, ToolProps } from "./types";
import { LINE_HEIGHT, MARK_KINDS, MEASURE_TOOLS, NOTE_SIZE, REDACT_COLOR, hasPoints, isMark, isPointTool, isRemovedImage, onText } from "./types";
import { calloutKnee, cloudBump, cloudPath, endTicks, polyPath, type Pt } from "./shapes";
import type { PageImage } from "../imageedit/content";
import { coverBox as imageCoverBox, imagesOf, openImage } from "../imageedit/picture";
import { safeUrl, type FileLink } from "../links/links";
import { linksOf, sameRect } from "../links/pageLinks";
import {
  arrowHead,
  bbox,
  clampBox,
  coverBox,
  union,
  fitTo,
  markLine,
  measureLabelBox,
  resizeBox,
  simplify,
  smoothPath,
  toPageSpace,
  translate,
  STRIKE_AT,
  UNDERLINE_AT,
  type Handle,
} from "./geometry";
import { stampColor, stampDate, stampFrame, stampLayout, stampSize } from "./stamps";
import { CALLOUT_INK, calloutHeight, calloutText, cssFont, layoutText, screenMeasure } from "./text";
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
  /** Text chosen with the selection tool, on whichever page it is. */
  textSel: TextSel | null;
  onTextSel: (s: TextSel | null) => void;
  /** A note was placed or opened: its text is written in the comments panel. */
  onOpenNote: (id: string) => void;
  /** Name written on new notes. */
  author: string;
  /** A link was drawn (to say where it leads) or asked to be changed. */
  onEditLink: (ann: LinkAnn, isNew: boolean) => void;
  /** Shows a page of the document (a link to it was followed). */
  onGoToPage: (pageId: string) => void;
  /** The page of the document that is page `index` of file `docId`, if it is still there. */
  pageIdFor: (docId: string, index: number) => string | null;
  /** How a page of the document is called, for a link's tooltip ("página 3"). */
  pageLabel: (pageId: string) => string | null;
};

/** A place the search found on this page; the current one stands out. */
export type SearchMark = { rects: Box[]; current: boolean; tone?: "read" | "comment" };

const isMarkTool = (t: Tool): t is MarkKind => (MARK_KINDS as readonly string[]).includes(t);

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
  searchHits?: SearchMark[];
  /** The file's notes with no look of their own. */
  pins?: FilePin[];
};

type Drag =
  | { mode: "create"; ann: Ann; start: { x: number; y: number } }
  /** Marking the page's own text, from the character pressed on. */
  | { mode: "mark"; ann: Ann; start: { x: number; y: number }; anchor: number; moved: boolean }
  /** Choosing the page's text with the selection tool. */
  | { mode: "textsel"; start: { x: number; y: number }; anchor: number; moved: boolean }
  | { mode: "move"; ann: Ann; start: { x: number; y: number }; moved: boolean }
  | { mode: "resize"; ann: Ann; handle: Handle; start: { x: number; y: number }; box: Box }
  | { mode: "point"; ann: Ann; end: 1 | 2 }
  /** One corner of a shape of many points, or the tip of a callout's line. */
  | { mode: "vertex"; ann: Ann; i: number }
  | { mode: "tip"; ann: Ann };

/** A shape being drawn point by point: the points placed so far, and where the pointer is. */
type Drawing = { ann: PolyAnn | MeasureAnn; hover: Pt | null };

/** Shapes that close back to their first point. */
const closes = (a: PolyAnn | MeasureAnn) => a.kind === "polygon" || a.kind === "cloud" || (a.kind === "measure" && a.mode === "area");
/** The fewest points a shape needs. */
const fewest = (a: PolyAnn | MeasureAnn) => (closes(a) ? 3 : 2);

/** Snaps a point to the nearest 45° step from another, for straight and square lines. */
function snap45(from: Pt, p: { x: number; y: number }) {
  const ang = Math.round(Math.atan2(p.y - from[1], p.x - from[0]) / (Math.PI / 4)) * (Math.PI / 4);
  const len = Math.hypot(p.x - from[0], p.y - from[1]);
  return { x: from[0] + len * Math.cos(ang), y: from[1] + len * Math.sin(ang) };
}

type Editing = { ann: TextAnn; isNew: boolean };

export function AnnotationLayer({ pageId, W, H, scale, rotation, anns, fontsReady, control, source, searchHits, pins }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [drawing, setDrawing] = useState<Drawing | null>(null);
  /** A callout whose words are being written. */
  const [writing, setWriting] = useState<{ ann: CalloutAnn; isNew: boolean } | null>(null);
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

  // The page's own pictures, read once the edit tool is in use: each can be taken up to move or change.
  const [images, setImages] = useState<PageImage[] | null>(null);
  const [openingImage, setOpeningImage] = useState<number | null>(null);
  useEffect(() => {
    if (!editText || !source) return;
    let live = true;
    // A picture that fills the page is its background or a scan: its text is what is edited, not the picture.
    const page = W * H;
    imagesOf(source.doc, source.index).then((list) => live && setImages(list.filter((i) => i.box.w * i.box.h < page * 0.8)));
    return () => {
      live = false;
    };
  }, [editText, source?.doc, source?.index]); // eslint-disable-line react-hooks/exhaustive-deps

  // The page's characters, for marking text and choosing it: read once the page is near the screen,
  // so a long document does not read all its pages at once. Text read by OCR counts too.
  const marking = isMarkTool(tool) && !!control && !!source;
  const wantsText = !!control && !!source && (marking || tool === "select" || tool === "link");
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || !control) return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting), { rootMargin: "400px" });
    io.observe(el);
    return () => io.disconnect();
  }, [control]); // eslint-disable-line react-hooks/exhaustive-deps
  const [glyphs, setGlyphs] = useState<Glyph[] | null>(null);
  const [overText, setOverText] = useState(false);
  const loadText = wantsText && visible;
  useEffect(() => {
    if (!loadText || !source) return;
    let live = true;
    pageGlyphs(source.doc.id, source.doc.proxy, source.index).then(
      (g) => live && setGlyphs(source.ocr?.length ? [...g, ...glyphsFromLines(source.ocr, canvasMeasure)] : g),
      () => live && setGlyphs(source.ocr?.length ? glyphsFromLines(source.ocr, canvasMeasure) : []),
    );
    return () => {
      live = false;
    };
  }, [loadText, source?.doc, source?.index, source?.ocr]); // eslint-disable-line react-hooks/exhaustive-deps

  // The file's own links on this page, read once it is near the screen.
  const [fileLinks, setFileLinks] = useState<FileLink[] | null>(null);
  const loadLinks = !!control && !!source && visible;
  useEffect(() => {
    if (!loadLinks || !source) return;
    let live = true;
    linksOf(source.doc, source.index).then((l) => live && setFileLinks(l));
    return () => {
      live = false;
    };
  }, [loadLinks, source?.doc, source?.index]); // eslint-disable-line react-hooks/exhaustive-deps

  // Text boxes that stand in for the page's own text, including the one being typed.
  const replacing = useMemo(() => {
    const list = anns.filter((a): a is TextAnn => a.kind === "text" && !!a.replace);
    if (editing?.ann.replace && !list.some((a) => a.id === editing.ann.id)) list.push(editing.ann);
    return list.map((a) => (editing && a.id === editing.ann.id ? editing.ann : drag && "ann" in drag && drag.ann.id === a.id ? (drag.ann as TextAnn) : a));
  }, [anns, editing, drag]);
  const replacedLines = useMemo(() => new Set(replacing.flatMap((a) => a.replace!.lines.map((l) => l.id))), [replacing]);

  // Show the annotation being dragged in its new place, the rest as stored.
  const shown = useMemo(() => {
    let list = anns;
    if (drag && (drag.mode === "move" || drag.mode === "resize" || drag.mode === "point" || drag.mode === "vertex" || drag.mode === "tip"))
      list = anns.map((a) => (a.id === drag.ann.id ? drag.ann : a));
    if (drag?.mode === "create" || drag?.mode === "mark") list = [...anns, drag.ann];
    if (editing) list = list.filter((a) => a.id !== editing.ann.id);
    // A callout being written shows as it is typed.
    if (writing) list = [...list.filter((a) => a.id !== writing.ann.id), writing.ann];
    // A picture of the page that was taken out shows nothing (its old place is covered).
    return list.filter((a) => !isRemovedImage(a));
  }, [anns, drag, editing, writing]);

  // Pictures of the page taken up to edit: their old place shows the page without them.
  const lifted = useMemo(() => anns.filter((a): a is ImageAnn => a.kind === "image" && !!a.origin), [anns]);
  const liftedN = useMemo(() => new Set(lifted.map((a) => a.origin!.n)), [lifted]);
  // The file's links not taken up to change: they stay as the file has them.
  const freeLinks = useMemo(() => {
    const taken = anns.flatMap((a) => (a.kind === "link" && a.origin ? [a.origin.rect] : []));
    return (fileLinks ?? []).filter((l) => !taken.some((r) => sameRect(r, l.rect)));
  }, [anns, fileLinks]);

  /** Where a link leads, to follow it and to say so. */
  const linkTarget = (l: { url?: string; page?: string | number }) => {
    if (l.url) return safeUrl(l.url) ? { href: l.url, label: l.url.replace(/^mailto:/, "") } : null;
    if (l.page === undefined || !control) return null;
    const pid = typeof l.page === "number" ? (source ? control.pageIdFor(source.doc.id, l.page) : null) : l.page;
    const label = pid ? control.pageLabel(pid) : null;
    return pid && label ? { page: pid, label: `Ir a la ${label}` } : null;
  };

  // Layout of text boxes (lines, size), recomputed once the fonts can be measured.
  const textLayout = useMemo(() => {
    const m = new Map<string, ReturnType<typeof layoutText>>();
    for (const a of shown) {
      if (a.kind === "text") m.set(a.id, layoutText(a, screenMeasure(a)));
      else if (a.kind === "callout") {
        const t = calloutText(a);
        m.set(a.id, layoutText(t, screenMeasure(t)));
      }
    }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, fontsReady]);

  const boxOf = (a: Ann) => {
    const t = textLayout.get(a.id);
    // A callout's frame is as tall as its text; the box takes in its line's tip too.
    if (a.kind === "callout") return bbox({ ...a, h: t ? t.height + 8 : a.h });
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
      if (a?.kind === "callout") setWriting({ ann: a, isNew: false });
    };
    el.addEventListener("pliego:edit", onEdit);
    return () => el.removeEventListener("pliego:edit", onEdit);
  }, [anns, control]);

  // With the selection tool the layer lets presses through to form fields, so it hears the pointer
  // from the page underneath: over the page's text it takes presses, to choose that text.
  const choosing = tool === "select" && !!control;
  const pointRef = useRef(point);
  pointRef.current = point;
  /** Where the pointer last was over this page: the text may be read after it got there. */
  const lastPointer = useRef<{ clientX: number; clientY: number } | null>(null);
  useEffect(() => {
    const paper = ref.current?.parentElement;
    if (!choosing || !paper) return;
    const check = () => {
      const e = lastPointer.current;
      if (!e || !glyphs) return setOverText(false);
      const p = pointRef.current(e);
      setOverText(glyphAt(glyphs, p.x, p.y, true) >= 0);
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      lastPointer.current = { clientX: e.clientX, clientY: e.clientY };
      check();
    };
    const leave = () => {
      lastPointer.current = null;
      setOverText(false);
    };
    check();
    paper.addEventListener("pointermove", move);
    paper.addEventListener("pointerleave", leave);
    return () => {
      paper.removeEventListener("pointermove", move);
      paper.removeEventListener("pointerleave", leave);
    };
  }, [choosing, glyphs]);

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

  function commitWriting() {
    if (!writing || !control) return;
    const { ann, isNew } = writing;
    const text = ann.text.replace(/\s+$/, "");
    setWriting(null);
    const t = calloutText({ ...ann, text });
    const done = { ...ann, text, h: calloutHeight({ ...ann, text }, screenMeasure(t)) };
    if (isNew) {
      if (text.trim()) {
        control.dispatch({ type: "addAnn", ann: done });
        control.onPlaced();
      }
      return;
    }
    if (!text.trim()) control.dispatch({ type: "removeAnn", id: ann.id });
    else control.dispatch({ type: "updateAnn", ann: done });
  }

  /** Ends the shape being drawn: placed if it has enough points, dropped if not. */
  function finishDrawing(d: Drawing | null = drawing) {
    setDrawing(null);
    if (!d || !control) return;
    // A double click lands twice on the same spot: those points count once.
    const pts: Pt[] = [];
    for (const q of d.ann.points) {
      const last = pts[pts.length - 1];
      if (!last || Math.hypot(q[0] - last[0], q[1] - last[1]) * scale > 3) pts.push(q);
    }
    if (pts.length < fewest(d.ann)) return;
    control.dispatch({ type: "addAnn", ann: { ...d.ann, points: pts } as Ann });
    control.onPlaced();
  }

  // While a shape is drawn: Enter ends it, Escape drops it, Backspace takes back the last point.
  useEffect(() => {
    if (!drawing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter") finishDrawing();
      else if (e.key === "Escape") setDrawing(null);
      else if (e.key === "Backspace" || e.key === "Delete") {
        const pts = drawing.ann.points.slice(0, -1);
        setDrawing(pts.length ? { ...drawing, ann: { ...drawing.ann, points: pts } } : null);
      } else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  // Another tool drops the shape half drawn.
  useEffect(() => {
    setDrawing(null);
  }, [tool]);

  function onPointerDown(e: RPointerEvent<HTMLDivElement>) {
    if (!control || e.button !== 0) return;
    if (editing) {
      commitEditing();
      return;
    }
    if (writing) {
      commitWriting();
      return;
    }
    const p = point(e);
    const target = e.target as HTMLElement;
    const handle = target.dataset.handle as Handle | "p1" | "p2" | "tip" | `v${number}` | undefined;
    const hitId = target.closest<HTMLElement>("[data-ann]")?.dataset.ann;

    // A link of the page, followed with the selection tool: the browser does it.
    if (tool === "select" && target.closest(".ann-link")) return;
    const existing = hitId ? anns.find((a) => a.id === hitId) : null;
    // Pictures in the edit tool, links in the link tool: picked and moved as with the selection tool.
    const passThrough = (tool === "edittext" && existing?.kind === "image") || (tool === "link" && existing?.kind === "link");
    if (tool === "link" && !handle && !passThrough) {
      const fl = target.closest<HTMLElement>("[data-file-link]")?.dataset.fileLink;
      const link = fl != null ? freeLinks[Number(fl)] : undefined;
      if (link && source) {
        e.preventDefault();
        const pid = link.page !== undefined ? control.pageIdFor(source.doc.id, link.page) : null;
        const ann: LinkAnn = {
          id: uid("a"),
          pageId,
          kind: "link",
          ...link.box,
          ...(link.url ? { url: link.url } : {}),
          ...(pid ? { page: pid } : {}),
          origin: { rect: link.rect },
        };
        control.dispatch({ type: "addAnn", ann });
        return;
      }
    }
    if (tool === "edittext" && !handle && !passThrough) {
      e.preventDefault();
      if (existing?.kind === "text") {
        control.dispatch({ type: "selectAnn", id: existing.id });
        setEditing({ ann: existing, isNew: false });
        return;
      }
      const iid = target.closest<HTMLElement>("[data-image]")?.dataset.image;
      const img = iid != null ? images?.find((x) => x.n === Number(iid)) : undefined;
      if (img && source) {
        control.dispatch({ type: "selectAnn", id: null });
        if (openingImage != null) return;
        setOpeningImage(img.n);
        openImage(source.doc, source.index, img)
          .then((o) => {
            const ann: ImageAnn = {
              id: uid("a"),
              pageId,
              kind: "image",
              ...img.box,
              src: o.src,
              mime: o.mime,
              origin: { n: img.n, box: img.box, under: o.under },
            };
            control.dispatch({ type: "addAnn", ann });
          })
          .catch((err) => console.warn(err))
          .finally(() => setOpeningImage(null));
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

    if (tool === "select" || handle || passThrough) {
      const id = hitId ?? (handle ? control.selectedId : null);
      const ann = id ? anns.find((a) => a.id === id) : null;
      if (!ann) {
        control.dispatch({ type: "selectAnn", id: null });
        // On the page's text, a press starts choosing it, as in a reader. A finger scrolls the page instead.
        const anchor = glyphs && e.pointerType !== "touch" ? glyphAt(glyphs, p.x, p.y, true) : -1;
        if (control.textSel) control.onTextSel(null);
        if (anchor >= 0) {
          e.preventDefault();
          ref.current!.setPointerCapture(e.pointerId);
          setDrag({ mode: "textsel", start: p, anchor, moved: false });
        }
        return;
      }
      if (control.textSel) control.onTextSel(null);
      e.preventDefault();
      control.dispatch({ type: "selectAnn", id: ann.id });
      // Marked text belongs where the text is: it is selected, not moved.
      if (onText(ann)) return;
      ref.current!.setPointerCapture(e.pointerId);
      if (handle === "p1" || handle === "p2") setDrag({ mode: "point", ann, end: handle === "p1" ? 1 : 2 });
      else if (handle === "tip") setDrag({ mode: "tip", ann });
      else if (handle?.startsWith("v")) setDrag({ mode: "vertex", ann, i: Number(handle.slice(1)) });
      else if (handle) setDrag({ mode: "resize", ann, handle: handle as Handle, start: p, box: boxOf(ann) });
      else setDrag({ mode: "move", ann, start: p, moved: false });
      return;
    }

    e.preventDefault();
    const { props } = control;
    const base = { id: uid("a"), pageId };
    if (isPointTool(tool)) {
      // Point after point: the first click starts it, a click on the first point (or a double click) ends it.
      if (drawing) {
        const pts = drawing.ann.points;
        const first = pts[0];
        const q = e.shiftKey ? snap45(pts[pts.length - 1], p) : p;
        if (closes(drawing.ann) && pts.length >= 3 && Math.hypot(p.x - first[0], p.y - first[1]) * scale < 10) return finishDrawing();
        setDrawing({ ...drawing, ann: { ...drawing.ann, points: [...pts, [q.x, q.y]] } });
        return;
      }
      const measure = MEASURE_TOOLS[tool];
      const ann: PolyAnn | MeasureAnn = measure
        ? { ...base, kind: "measure", mode: measure, points: [[p.x, p.y]], color: props.color, width: props.width, scale: props.scale }
        : { ...base, kind: tool as PolyAnn["kind"], points: [[p.x, p.y]], color: props.color, width: props.width, fill: props.fill };
      control.dispatch({ type: "selectAnn", id: null });
      setDrawing({ ann, hover: null });
      return;
    }
    ref.current!.setPointerCapture(e.pointerId);
    // On text, the marking tools follow its characters; away from it, only the highlighter draws (a free box).
    if (isMarkTool(tool)) {
      const anchor = glyphs ? glyphAt(glyphs, p.x, p.y, true) : -1;
      if (anchor >= 0 && glyphs) {
        const color = tool === "highlight" ? props.marker : tool === "redact" ? REDACT_COLOR : props.color;
        const ann = marked({ ...base, kind: tool, x: 0, y: 0, w: 0, h: 0, color }, glyphs, anchor, anchor);
        setDrag({ mode: "mark", ann, start: p, anchor, moved: false });
        return;
      }
      // The highlighter and redaction also take a free box: over a picture, a scan, anything.
      if (tool !== "highlight" && tool !== "redact") return;
    }
    if (tool === "note") {
      const note: NoteAnn = {
        ...base,
        kind: "note",
        ...clampBox({ x: p.x - NOTE_SIZE / 2, y: p.y - NOTE_SIZE / 2, w: NOTE_SIZE, h: NOTE_SIZE }, W, H),
        text: "",
        color: props.note,
        author: control.author,
        date: new Date().toISOString(),
      };
      delete (note as Partial<Box>).w;
      delete (note as Partial<Box>).h;
      control.dispatch({ type: "addAnn", ann: note });
      control.onPlaced();
      control.onOpenNote(note.id);
      return;
    }
    if (tool === "stamp") {
      const label = props.stamp.trim() || "Aprobado";
      const date = props.stampDate ? stampDate() : undefined;
      const size = stampSize(label, date, (t, sz) => screenMeasure({ font: "sans", size: sz, bold: true, italic: false })(t));
      const stamp: StampAnn = {
        ...base,
        kind: "stamp",
        label,
        date,
        color: stampColor(label, props.color === "#ffffff" ? "#c62828" : props.color),
        ...clampBox({ x: p.x - size.w / 2, y: p.y - size.h / 2, ...size }, W, H),
      };
      control.dispatch({ type: "addAnn", ann: stamp });
      control.onPlaced();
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
      case "redact":
        ann = { ...base, kind: "redact", x: p.x, y: p.y, w: 0, h: 0, color: REDACT_COLOR };
        break;
      case "link":
        ann = { ...base, kind: "link", x: p.x, y: p.y, w: 0, h: 0 };
        break;
      case "arrow":
      case "line":
        ann = { ...base, kind: tool, x1: p.x, y1: p.y, x2: p.x, y2: p.y, color: props.color, width: props.width };
        break;
      case "distance":
        ann = { ...base, kind: "measure", mode: "distance", points: [[p.x, p.y], [p.x, p.y]], color: props.color, width: props.width, scale: props.scale };
        break;
      case "callout":
        // Pressed where the line points; dragged to where the words go.
        ann = { ...base, kind: "callout", x: p.x, y: p.y, w: 160, h: props.size * LINE_HEIGHT + 8, tip: [p.x, p.y], text: "", size: Math.min(props.size, 24), color: props.color === "#ffffff" ? "#c62828" : props.color };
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
    if (drawing) {
      const p = point(e);
      const pts = drawing.ann.points;
      const q = e.shiftKey ? snap45(pts[pts.length - 1], p) : p;
      setDrawing({ ...drawing, hover: [q.x, q.y] });
      return;
    }
    if (!drag) {
      // The cursor says whether a press will mark or choose text, or draw a box.
      if (glyphs && (marking || tool === "select")) {
        const p = point(e);
        const over = glyphAt(glyphs, p.x, p.y, true) >= 0;
        if (over !== overText) setOverText(over);
      }
      return;
    }
    const p = point(e);
    if (drag.mode === "vertex" || drag.mode === "tip") {
      const orig = anns.find((a) => a.id === drag.ann.id);
      if (!orig) return setDrag(null);
      if (drag.mode === "tip" && orig.kind === "callout") setDrag({ ...drag, ann: { ...orig, tip: [p.x, p.y] } });
      if (drag.mode === "vertex" && hasPoints(orig)) {
        const pts = orig.points.map((q) => [...q]);
        const prev = pts[drag.i - 1] ?? (closes(orig) ? pts[pts.length - 1] : undefined);
        const q = e.shiftKey && prev ? snap45(prev, p) : p;
        pts[drag.i] = [q.x, q.y];
        setDrag({ ...drag, ann: { ...orig, points: pts } });
      }
      return;
    }
    if (drag.mode === "textsel") {
      if (!glyphs || !control) return;
      if (!drag.moved && Math.hypot(p.x - drag.start.x, p.y - drag.start.y) * scale < 3) return;
      const end = glyphAt(glyphs, p.x, p.y);
      if (!drag.moved) setDrag({ ...drag, moved: true });
      const sel = textSelection(glyphs, drag.anchor, end);
      control.onTextSel(sel.rects.length ? { ...sel, pageId } : null);
      return;
    }
    if (drag.mode === "mark") {
      if (!glyphs || !isMark(drag.ann)) return;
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
      } else if (a.kind === "measure") {
        const q = e.shiftKey ? snap45(a.points[0], p) : p;
        next = { ...a, points: [a.points[0], [q.x, q.y]] };
      } else if (a.kind === "callout") {
        // The box goes where the pointer is, beside it in the direction dragged.
        const left = p.x < s.x;
        next = { ...a, x: left ? p.x - a.w : p.x, y: p.y - a.h / 2 };
      } else if (a.kind === "arrow" || a.kind === "line") {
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
        if (e.shiftKey && a.kind !== "highlight" && a.kind !== "redact") {
          const m = Math.max(Math.abs(w), Math.abs(h));
          w = Math.sign(w || 1) * m;
          h = Math.sign(h || 1) * m;
        }
        next = { ...a, x: Math.min(s.x, s.x + w), y: Math.min(s.y, s.y + h), w: Math.abs(w), h: Math.abs(h) } as Ann;
        // A flat stroke of the highlighter marks a line's height, as a real marker would.
        if ((next.kind === "highlight" || next.kind === "redact") && next.h * scale < 6) next = { ...next, y: s.y - 7, h: 14 };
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
      const keep = e.shiftKey !== (orig.kind === "image" || orig.kind === "ink" || orig.kind === "stamp");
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
    if (d.mode === "textsel") return;
    if (d.mode === "mark") {
      if (!isMark(d.ann) || !glyphs) return;
      // A click without dragging marks the word under it.
      const ann = d.moved ? d.ann : marked(d.ann, glyphs, ...wordAt(glyphs, d.anchor));
      if (isMark(ann) && ann.rects?.length) control.dispatch({ type: "addAnn", ann });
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
      if (a.kind === "callout") {
        // A click without dragging puts the words up and to the right of the point.
        const moved = Math.hypot(a.x - a.tip[0], a.y - a.tip[1]) * scale > 4;
        const placed = moved ? a : { ...a, x: a.tip[0] + 36, y: a.tip[1] - 36 - a.h };
        setWriting({ ann: { ...placed, ...clampBox({ x: placed.x, y: placed.y, w: placed.w, h: placed.h }, W, H) }, isNew: true });
        return;
      }
      if (a.kind === "measure") {
        const [p0, p1] = a.points;
        const tiny = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) * scale < 4;
        control.dispatch({ type: "addAnn", ann: tiny ? { ...a, points: [p0, [p0[0] + 96, p0[1]]] } : a });
        control.onPlaced();
        return;
      }
      const b = bbox(a);
      if (a.kind === "link") {
        // A click links the word under it; a drag, the box drawn.
        let box: Box = b;
        if (Math.max(b.w, b.h) * scale < 4) {
          const i = glyphs ? glyphAt(glyphs, b.x, b.y, true) : -1;
          box = i >= 0 && glyphs ? union(rangeRects(glyphs, ...wordAt(glyphs, i))) : clampBox({ x: b.x - 60, y: b.y - 8, w: 120, h: 16 }, W, H);
        }
        control.onEditLink({ ...a, ...box }, true);
        return;
      }
      // A click without dragging places a shape of a sensible size.
      if (Math.max(b.w, b.h) * scale < 4) {
        if (a.kind === "arrow" || a.kind === "line") {
          control.dispatch({ type: "addAnn", ann: { ...a, x2: a.x1 + 96, y2: a.y1 } });
        } else {
          const size = a.kind === "highlight" || a.kind === "redact" ? { w: 120, h: 16 } : { w: 96, h: 64 };
          control.dispatch({ type: "addAnn", ann: { ...a, ...size } as Ann });
        }
      } else control.dispatch({ type: "addAnn", ann: a });
      if (a.kind !== "highlight" && a.kind !== "redact") control.onPlaced();
      return;
    }
    if (d.mode === "move" && !d.moved) return;
    if (!anns.some((a) => a.id === d.ann.id)) return;
    control.dispatch({ type: "updateAnn", ann: d.ann });
  }

  function onDoubleClick(e: React.MouseEvent) {
    if (!control) return;
    // A double click ends the shape being drawn (its two presses left the same point twice, counted once).
    if (drawing) return finishDrawing();
    // While a drag holds pointer capture, the event targets the layer itself: use the selection then.
    const hit = (e.target as HTMLElement).closest<HTMLElement>("[data-ann]")?.dataset.ann;
    const id = hit ?? control.selectedId;
    const a = id && anns.find((x) => x.id === id);
    if (a && a.kind === "text") return setEditing({ ann: a, isNew: false });
    if (a && a.kind === "callout") return setWriting({ ann: a, isNew: false });
    if (a && a.kind === "note") return control.onOpenNote(a.id);
    // A double click on the page's text chooses the word, as in a reader.
    if (!hit && tool === "select" && glyphs) {
      const p = point(e);
      const i = glyphAt(glyphs, p.x, p.y, true);
      if (i >= 0) {
        const sel = textSelection(glyphs, ...wordAt(glyphs, i));
        control.onTextSel(sel.rects.length ? { ...sel, pageId } : null);
      }
    }
  }

  const interactive = !!control;
  const sel = control?.selectedId ? shown.find((a) => a.id === control.selectedId) : null;
  const hs = 9 / scale;
  const hairline = 1.5 / scale;

  const transform = `translate(-50%, -50%) rotate(${rotation}deg) scale(${scale})`;
  const highlights = shown.filter((a) => a.kind === "highlight");

  return (
    <>
    {/* The page as it is without its pictures that were taken up: shown where they were. */}
    {lifted.length > 0 && (
      <div className="ann-overlay ann-covers" style={{ width: W, height: H, transform }} aria-hidden="true">
        {lifted.map((a) => {
          const b = imageCoverBox(a.origin!.box);
          const style = { left: b.x, top: b.y, width: b.w, height: b.h };
          return a.origin!.under ? (
            <img key={a.id} className="ann-cover" src={a.origin!.under} alt="" draggable={false} style={style} />
          ) : (
            <div key={a.id} className="ann-cover" style={{ ...style, background: "#fff" }} />
          );
        })}
      </div>
    )}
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
    {/* Words the search found: all of them tinted, the current one framed. */}
    {searchHits && searchHits.length > 0 && (
      <div className="ann-overlay ann-found" style={{ width: W, height: H, transform }} aria-hidden="true">
        {searchHits.flatMap((h, i) =>
          h.rects.map((r, j) => (
            <div
              key={`${i}-${j}`}
              className="search-hit"
              data-current={h.current}
              data-tone={h.tone}
              style={{ left: r.x - 1, top: r.y - 1, width: r.w + 2, height: r.h + 2 }}
            />
          )),
        )}
      </div>
    )}
    {/* Text chosen with the selection tool, tinted like a selection in any reader. */}
    {control?.textSel?.pageId === pageId && (
      <div className="ann-overlay ann-textsel" style={{ width: W, height: H, transform }} aria-hidden="true">
        {control.textSel.rects.map((r, i) => (
          <div key={i} className="ann-sel-text" style={{ left: r.x, top: r.y, width: r.w, height: r.h }} />
        ))}
      </div>
    )}
    <div
      ref={ref}
      className="ann-overlay"
      data-tool={interactive ? tool : undefined}
      data-over-text={(marking || choosing) && (overText || drag?.mode === "textsel")}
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
        ) : a.kind === "note" ? (
          <NoteIcon key={a.id} note={a} />
        ) : null,
      )}
      {pins?.map((p) => <PinIcon key={p.key} x={p.x} y={p.y} color={p.color} title={p.title} />)}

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
            case "polygon":
            case "polyline":
            case "cloud":
              return <PolyShape key={a.id} a={a} />;
            case "measure":
              return <Measurement key={a.id} a={a} />;
            case "callout": {
              const t = textLayout.get(a.id);
              if (!t) return null;
              const h = t.height + 8;
              const knee = calloutKnee({ x: a.x, y: a.y, w: a.w, h }, a.tip);
              const inner = calloutText(a);
              return (
                <g key={a.id} className="ann-callout">
                  <line x1={a.tip[0]} y1={a.tip[1]} x2={knee[0]} y2={knee[1]} stroke={a.color} strokeWidth={1.25} />
                  <circle cx={a.tip[0]} cy={a.tip[1]} r={2} fill={a.color} />
                  <rect x={a.x} y={a.y} width={a.w} height={h} fill="#fff" stroke={a.color} strokeWidth={1.25} />
                  {!(writing && writing.ann.id === a.id) && (
                    <text fill={CALLOUT_INK} style={{ font: cssFont(inner) }} xmlSpace="preserve">
                      {t.lines.map((line, i) => (
                        <tspan key={i} x={inner.x} y={inner.y + t.baselines[i]}>
                          {line || " "}
                        </tspan>
                      ))}
                    </text>
                  )}
                </g>
              );
            }
            case "ink":
              return (
                <g key={a.id} fill="none" stroke={a.color} strokeWidth={a.width} strokeLinecap="round" strokeLinejoin="round">
                  {a.paths.map((p, i) => (
                    <path key={i} d={smoothPath(p)} />
                  ))}
                </g>
              );
            case "redact":
              return (
                <g key={a.id} className="ann-redact" fill={a.color}>
                  {(a.rects ?? [{ x: a.x, y: a.y, w: a.w, h: a.h }]).map((r, i) => (
                    <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} />
                  ))}
                </g>
              );
            case "underline":
            case "strike":
              return (
                <g key={a.id} stroke={a.color} strokeLinecap="butt">
                  {(a.rects ?? [{ x: a.x, y: a.y, w: a.w, h: a.h }]).map((r, i) => {
                    const l = markLine(r, a.dir, a.kind === "underline" ? UNDERLINE_AT : STRIKE_AT);
                    return <line key={i} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} strokeWidth={l.thickness} />;
                  })}
                </g>
              );
            case "stamp": {
              const l = stampLayout(a);
              return (
                <g key={a.id} className="ann-stamp" fill={a.color}>
                  <path d={stampFrame(a)} fill="none" stroke={a.color} strokeWidth={l.border} />
                  <text x={a.x + a.w / 2} y={a.y + l.labelBaseline} textAnchor="middle" style={{ font: `700 ${l.label}px "Pliego Sans"` }}>
                    {a.label.toUpperCase()}
                  </text>
                  {a.date && (
                    <text x={a.x + a.w / 2} y={a.y + l.dateBaseline} textAnchor="middle" style={{ font: `700 ${l.date}px "Pliego Sans"` }}>
                      {a.date}
                    </text>
                  )}
                </g>
              );
            }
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
        {drawing && (
          <g className="ann-drawing">
            {drawing.ann.kind === "measure" ? (
              <Measurement a={{ ...drawing.ann, points: drawing.hover ? [...drawing.ann.points, drawing.hover] : drawing.ann.points }} preview />
            ) : (
              <PolyShape a={{ ...drawing.ann, points: drawing.hover ? [...drawing.ann.points, drawing.hover] : drawing.ann.points }} preview />
            )}
            {closes(drawing.ann) && drawing.ann.points.length >= 3 && (
              <circle
                className="ann-close-target"
                cx={drawing.ann.points[0][0]}
                cy={drawing.ann.points[0][1]}
                r={6 / scale}
                strokeWidth={1.5 / scale}
              />
            )}
          </g>
        )}
      </svg>

      {/* Links: followed with the selection tool, shown and picked with the link tool. */}
      {interactive && tool === "select" && (
        <div className="ann-links">
          {[
            ...freeLinks.map((l, i) => ({ key: `f${i}`, box: l.box, t: linkTarget(l) })),
            ...shown.flatMap((a) => (a.kind === "link" ? [{ key: a.id, box: bbox(a), t: linkTarget(a) }] : [])),
          ].map(({ key, box, t }) =>
            t ? (
              <a
                key={key}
                className="ann-link"
                href={"href" in t ? t.href : `#${t.page}`}
                target={"href" in t ? "_blank" : undefined}
                rel={"href" in t ? "noopener noreferrer" : undefined}
                title={t.label}
                aria-label={t.label}
                draggable={false}
                onClick={
                  "page" in t
                    ? (e) => {
                        e.preventDefault();
                        control!.onGoToPage(t.page!);
                      }
                    : undefined
                }
                style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
              />
            ) : null,
          )}
        </div>
      )}
      {interactive && tool === "link" && (
        <div className="ann-targets ann-link-targets">
          {freeLinks.map((l, i) => (
            <div
              key={i}
              data-file-link={i}
              className="ann-target ann-link-target"
              title={linkTarget(l)?.label ?? "Enlace"}
              style={{ left: l.box.x, top: l.box.y, width: l.box.w, height: l.box.h, borderWidth: hairline }}
            />
          ))}
          {shown.map((a) =>
            a.kind === "link" ? (
              <div key={a.id} className="ann-linkbox" style={{ left: a.x, top: a.y, width: a.w, height: a.h, borderWidth: hairline }} />
            ) : null,
          )}
        </div>
      )}

      {editText && images && (
        <div className="ann-targets ann-image-targets">
          {images
            .filter((img) => !liftedN.has(img.n))
            .map((img) => (
              <div
                key={img.n}
                data-image={img.n}
                data-opening={openingImage === img.n}
                className="ann-target ann-image-target"
                title="Imagen: púlsala para moverla, cambiar su tamaño, reemplazarla o quitarla"
                style={{ left: img.box.x, top: img.box.y, width: img.box.w, height: img.box.h, borderWidth: hairline }}
              />
            ))}
        </div>
      )}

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

      {interactive && (tool === "select" || editText || tool === "link") && (
        <div className="ann-hits">
          {(editText
            ? shown.filter((a) => (a.kind === "text" && a.replace) || a.kind === "image")
            : tool === "link"
              ? shown.filter((a) => a.kind === "link")
              : shown.filter((a) => a.kind !== "link")
          ).map((a) => {
            const pad = 4 / scale;
            // Marked text is picked on its lines, not on the whole area they span.
            if (onText(a))
              return a.rects.map((r, i) => (
                <div
                  key={a.id + i}
                  data-ann={a.id}
                  className="ann-hit"
                  data-kind="marked"
                  title={a.text}
                  data-mark={a.kind}
                  style={{ left: r.x - pad, top: r.y - pad, width: r.w + pad * 2, height: r.h + pad * 2 }}
                />
              ));
            const b = hitOf(a);
            return (
              <div
                key={a.id}
                data-ann={a.id}
                data-kind={a.kind === "image" ? "image" : undefined}
                className="ann-hit"
                style={{ left: b.x - pad, top: b.y - pad, width: b.w + pad * 2, height: b.h + pad * 2 }}
              />
            );
          })}
        </div>
      )}

      {interactive && sel && !editing && !writing && (
        <Selection ann={sel} box={boxOf(sel)} hs={hs} line={hairline} dragging={!!drag} frameH={(textLayout.get(sel.id)?.height ?? 0) + 8} />
      )}

      {writing && (
        <CalloutEditor
          ann={writing.ann}
          line={hairline}
          onChange={(text) => setWriting({ ...writing, ann: { ...writing.ann, text } })}
          onDone={commitWriting}
        />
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

/** A mark over the characters from i to j: a box per line, and the outer box around them. */
function marked(a: Ann, glyphs: Glyph[], i: number, j: number): Ann {
  if (!isMark(a)) return a;
  const sel = textSelection(glyphs, i, j);
  if (!sel.rects.length) return { ...a, rects: [] };
  const dir = sel.dir[0] === 1 ? undefined : sel.dir;
  return { ...a, ...union(sel.rects), rects: sel.rects, text: sel.text, ...(dir ? { dir } : {}) };
}

/** The characters from i to j, as boxes per line, their words and the way they run. */
function textSelection(glyphs: Glyph[], i: number, j: number): Omit<TextSel, "pageId"> & { pageId: string } {
  const g = glyphs[Math.min(i, j)];
  return { pageId: "", rects: rangeRects(glyphs, i, j), text: rangeText(glyphs, i, j), dir: [g?.ux ?? 1, g?.uy ?? 0] };
}

/** A note on the page: a folded sheet in the note's colour, its text shown on hover. */
function NoteIcon({ note }: { note: NoteAnn }) {
  return (
    <PinIcon
      x={note.x}
      y={note.y}
      color={note.color}
      empty={!note.text.trim()}
      title={note.text ? `${note.author ? note.author + ": " : ""}${note.text}` : "Nota vacía"}
    />
  );
}

/** A note of the file that brings no look of its own, drawn the way Pliego draws its notes. */
export type FilePin = { key: string; x: number; y: number; color: string; title: string };

function PinIcon({ x, y, color, title, empty = false }: { x: number; y: number; color: string; title: string; empty?: boolean }) {
  return (
    <div className="ann-note" data-empty={empty} title={title} style={{ left: x, top: y, width: NOTE_SIZE, height: NOTE_SIZE, color }}>
      <svg viewBox="0 0 20 20" width={NOTE_SIZE} height={NOTE_SIZE} aria-hidden="true">
        <path d="M3 2.5h14a1 1 0 0 1 1 1v9.5l-5 5H3a1 1 0 0 1-1-1v-13.5a1 1 0 0 1 1-1z" fill="currentColor" />
        <path d="M13 18v-4a1 1 0 0 1 1-1h4" fill="none" stroke="rgba(0,0,0,.35)" strokeWidth="1" />
        <path d="M5.5 7h9M5.5 10h9M5.5 13h5" stroke="rgba(0,0,0,.45)" strokeWidth="1.2" strokeLinecap="round" />
      </svg>
    </div>
  );
}

function Selection({ ann, box, hs, line, dragging, frameH }: { ann: Ann; box: Box; hs: number; line: number; dragging: boolean; frameH: number }) {
  if (hasPoints(ann)) {
    // Each corner can be moved; the frame shows what is chosen.
    return (
      <div className="ann-sel" data-dragging={dragging}>
        <span className="ann-frame" style={{ left: box.x, top: box.y, width: box.w, height: box.h, outlineWidth: line }} />
        {ann.points.map(([x, y], i) => (
          <span key={i} data-handle={`v${i}`} className="ann-handle ann-vertex" style={{ left: x - hs / 2, top: y - hs / 2, width: hs, height: hs, borderWidth: line }} />
        ))}
      </div>
    );
  }
  if (ann.kind === "callout") {
    const h = frameH;
    return (
      <div className="ann-sel" data-dragging={dragging}>
        <span className="ann-frame" style={{ left: box.x, top: box.y, width: box.w, height: box.h, outlineWidth: line }} />
        {(["w", "e"] as const).map((hd) => (
          <span
            key={hd}
            data-handle={hd}
            data-dir={hd}
            className="ann-handle"
            style={{ left: ann.x + (hd === "w" ? 0 : ann.w) - hs / 2, top: ann.y + h / 2 - hs / 2, width: hs, height: hs, borderWidth: line }}
          />
        ))}
        <span data-handle="tip" className="ann-handle ann-vertex" style={{ left: ann.tip[0] - hs / 2, top: ann.tip[1] - hs / 2, width: hs, height: hs, borderWidth: line }} />
      </div>
    );
  }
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
  if (onText(ann)) {
    // It follows the text: no handles, a frame around each line.
    return (
      <div className="ann-sel" data-dragging={dragging}>
        {ann.rects.map((r, i) => (
          <span key={i} className="ann-frame" style={{ left: r.x, top: r.y, width: r.w, height: r.h, outlineWidth: line }} />
        ))}
      </div>
    );
  }
  // A note keeps its size; text only gets wider or narrower.
  const handles: Handle[] = ann.kind === "note" ? [] : ann.kind === "text" ? ["w", "e"] : ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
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

/** A polygon, an open line of many points, or a cloud. */
function PolyShape({ a, preview }: { a: PolyAnn; preview?: boolean }) {
  const closed = a.kind !== "polyline" && !preview;
  const d = a.kind === "cloud" && !preview && a.points.length > 2 ? cloudPath(a.points, cloudBump(a.width)) : polyPath(a.points, closed);
  const filled = a.fill && a.kind !== "polyline" && !preview;
  return (
    <path
      d={d}
      fill={filled ? a.color : "none"}
      fillOpacity={filled ? 0.35 : undefined}
      stroke={a.color}
      strokeWidth={a.width}
      strokeLinejoin="round"
      strokeLinecap="round"
      strokeDasharray={preview ? `${a.width * 3} ${a.width * 2}` : undefined}
    />
  );
}

/** A measurement: its line or shape, the bars at the ends of a distance, and what it measures. */
function Measurement({ a, preview }: { a: MeasureAnn; preview?: boolean }) {
  if (a.points.length < 2) return null;
  const area = a.mode === "area";
  const d = polyPath(a.points, area && !preview);
  const l = measureLabelBox(a);
  const cx = l.x + l.w / 2;
  const cy = l.y + l.h / 2;
  const w = l.text.length * l.size * 0.56 + 8;
  return (
    <g className="ann-measure">
      <path d={d} fill={area ? a.color : "none"} fillOpacity={area ? 0.15 : undefined} stroke={a.color} strokeWidth={a.width} strokeLinejoin="round" strokeLinecap="round" />
      {a.mode === "distance" && <path d={endTicks(a.points, Math.max(4, a.width * 3))} stroke={a.color} strokeWidth={a.width} />}
      <g transform={`rotate(${l.angle} ${cx} ${cy})`}>
        <rect x={cx - w / 2} y={cy - (l.size * 1.5) / 2} width={w} height={l.size * 1.5} rx={2} fill="#fff" fillOpacity={0.9} stroke={a.color} strokeWidth={0.75} />
        <text x={cx} y={cy + l.size * 0.36} textAnchor="middle" fill={a.color} style={{ font: `600 ${l.size}px "Pliego Sans"` }}>
          {l.text}
        </text>
      </g>
    </g>
  );
}

/** Writing a callout's words, in its frame. */
function CalloutEditor({ ann, line, onChange, onDone }: { ann: CalloutAnn; line: number; onChange: (t: string) => void; onDone: () => void }) {
  const t = calloutText(ann);
  const layout = layoutText(t, screenMeasure(t));
  return (
    <textarea
      autoFocus
      className="ann-editor ann-callout-editor"
      value={ann.text}
      aria-label="Texto de la llamada"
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
        left: t.x,
        top: t.y,
        width: t.w!,
        height: layout.height,
        font: cssFont(t),
        lineHeight: LINE_HEIGHT,
        color: CALLOUT_INK,
        outlineWidth: line,
        outlineOffset: 2 * line,
      }}
    />
  );
}

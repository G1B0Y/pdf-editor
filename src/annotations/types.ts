import { PAPER_SCALE, type MeasureMode, type Scale } from "./shapes";
/**
 * Annotations live in "page space": the page as it looks with its own /Rotate applied,
 * in PDF points, origin at the top-left. The user's extra rotation turns them with the page.
 */

/** "sans", "serif" and "mono" ship with Pliego; "local:<family>" is a font installed on this computer. */
export type FontFamily = string;
export type BuiltinFont = "sans" | "serif" | "mono";

/** An answer in a comment's conversation. */
export type Reply = { id: string; author: string; /** ISO 8601. */ date: string; text: string };

/** Where a comment stands in a review, as Acrobat and other readers name it. */
export type ReviewState = "none" | "accepted" | "rejected" | "cancelled" | "completed";
export type Review = { state: ReviewState; author: string; /** ISO 8601. */ date: string };

/** The conversation on a comment: answers, its review status, and a private check mark. */
/** What someone wrote about a shape, a line or marked text, when it came with words (comments brought in from other readers). */
export type Said = { text: string; author: string; /** ISO 8601. */ date: string };
export type Thread = { comment?: Said; replies?: Reply[]; review?: Review; checked?: boolean };

type Base = { id: string; pageId: string } & Thread;
export type Box = { x: number; y: number; w: number; h: number };

export type TextAnn = Base & {
  kind: "text";
  x: number;
  y: number;
  /** null: the box is as wide as its longest line and never wraps. */
  w: number | null;
  text: string;
  font: FontFamily;
  size: number;
  bold: boolean;
  italic: boolean;
  color: string;
  /** Line height as a multiple of the size; LINE_HEIGHT when absent. */
  leading?: number;
  /** Set when this text stands in for text of the original page. */
  replace?: Replace;
};

/** A line of the original page, in page space: where its baseline runs and how big its type is. */
export type SourceLine = { id: string; x0: number; x1: number; y: number; size: number };

export type Replace = {
  lines: SourceLine[];
  /** The colour behind the original text, to cover what cannot be taken out of the page. */
  bg: string;
  /** The original text, to tell whether anything changed. */
  original: string;
};

export type ShapeAnn = Base & Box & {
  kind: "rect" | "ellipse";
  color: string;
  width: number;
  fill: boolean;
};

/**
 * Marks on the page's text: highlighted, underlined or struck through; or redacted
 * (the text and anything under it is taken out of the file, and a box covers the place).
 */
export type MarkKind = "highlight" | "underline" | "strike" | "redact";

export type MarkerAnn = Base &
  Box & {
    kind: MarkKind;
    color: string;
    /** Marked text: one box per line, inside the outer box. Absent for a free box drawn where there is no text. */
    rects?: Box[];
    /** The words marked, when it follows the text. */
    text?: string;
    /** Which way the marked text runs on the page (a unit vector); left to right when absent. */
    dir?: [number, number];
  };

/** A comment pinned to a point of the page, shown as a small note. */
export type NoteAnn = Base & {
  kind: "note";
  /** Top-left corner of the note's icon. */
  x: number;
  y: number;
  text: string;
  color: string;
  author: string;
  /** When it was written, ISO 8601. */
  date: string;
  /** The page's words it refers to, when it was made from selected text. */
  quote?: string;
};

/** A rubber stamp: a word in a frame, and the date if wanted. */
export type StampAnn = Base &
  Box & {
    kind: "stamp";
    label: string;
    color: string;
    /** The date as printed under the word. */
    date?: string;
  };

export type LineAnn = Base & {
  kind: "arrow" | "line";
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  width: number;
};

export type InkAnn = Base & {
  kind: "ink";
  /** Strokes, each a list of [x, y] points in page space. */
  paths: number[][][];
  color: string;
  width: number;
};

export type ImageAnn = Base & Box & {
  kind: "image";
  src: string;
  mime: "image/png" | "image/jpeg";
  /** Set when this is a picture of the page itself, taken up to be moved, resized, replaced or taken out. */
  origin?: ImageOrigin;
};

/** Where a picture of the page came from, and what became of it. */
export type ImageOrigin = {
  /** Which of the pictures the page draws it is, in drawing order. */
  n: number;
  /** Where it was, in page space. */
  box: Box;
  /** What the page shows under it (a picture of that box without it), to fill its old place on screen. */
  under: string | null;
  /** Taken out of the page. */
  removed?: boolean;
  /** Another picture stands in its place (the annotation's own): the old one goes. */
  replaced?: boolean;
};

/** A picture of the page that was taken out: kept only so the change can be undone. */
export const isRemovedImage = (a: Ann) => (a.kind === "image" || a.kind === "link") && !!a.origin?.removed;

/** A link: an area of the page that leads to a web address, an e-mail or a page of the document. */
export type LinkAnn = Base &
  Box & {
    kind: "link";
    /** A web address, or "mailto:" and an e-mail. */
    url?: string;
    /** A page of this document, by its id. */
    page?: string;
    /** Set when this stands for a link the file had: its rectangle there, and whether it was taken out. */
    origin?: { rect: [number, number, number, number]; removed?: boolean };
  };

/**
 * Straight sides through points: open (a polyline), closed (a polygon), or closed with round bumps
 * (a cloud, the mark that circles a change on a plan).
 */
export type PolyAnn = Base & {
  kind: "polygon" | "polyline" | "cloud";
  points: number[][];
  color: string;
  width: number;
  fill: boolean;
};

/** A text box with a line pointing at what it is about. The box grows downwards with its text. */
export type CalloutAnn = Base &
  Box & {
    kind: "callout";
    /** Where the line points. */
    tip: [number, number];
    text: string;
    size: number;
    color: string;
  };

/** A measurement on the page: a distance between two points, the length of a path, or the area inside a shape. */
export type MeasureAnn = Base & {
  kind: "measure";
  mode: MeasureMode;
  points: number[][];
  color: string;
  width: number;
  /** What a length on the paper stands for, when it was measured. */
  scale: Scale;
};

export type Ann = TextAnn | ShapeAnn | MarkerAnn | LineAnn | InkAnn | ImageAnn | NoteAnn | StampAnn | LinkAnn | PolyAnn | CalloutAnn | MeasureAnn;

/** Annotations drawn through points, which can be moved one by one. */
export const hasPoints = (a: Ann): a is PolyAnn | MeasureAnn => a.kind === "polygon" || a.kind === "polyline" || a.kind === "cloud" || a.kind === "measure";
export type AnnKind = Ann["kind"];

export type Tool =
  | "select"
  | "line"
  | "polygon"
  | "polyline"
  | "cloud"
  | "callout"
  | "distance"
  | "perimeter"
  | "area"
  | "edittext"
  | "text"
  | "highlight"
  | "underline"
  | "strike"
  | "redact"
  | "note"
  | "ink"
  | "rect"
  | "ellipse"
  | "arrow"
  | "image"
  | "signature"
  | "stamp"
  | "link";

/** Text of the page chosen with the selection tool, to copy or mark. */
export type TextSel = { pageId: string; rects: Box[]; text: string; dir: [number, number] };

/** Redaction boxes are black: what the downloaded file shows where the text was. */
export const REDACT_COLOR = "#000000";

export const MARK_KINDS: readonly MarkKind[] = ["highlight", "underline", "strike", "redact"];
export const isMark = (a: Ann): a is MarkerAnn => (MARK_KINDS as readonly string[]).includes(a.kind);
/** A mark that follows the page's text: it stays where its text is. */
export const onText = (a: Ann): a is MarkerAnn & { rects: Box[] } => isMark(a) && !!a.rects;

export type ToolProps = {
  color: string;
  marker: string;
  width: number;
  font: FontFamily;
  size: number;
  bold: boolean;
  italic: boolean;
  fill: boolean;
  /** What a click picks when editing the page's own text. */
  scope: "line" | "paragraph";
  /** The stamp about to be placed, and whether it carries today's date. */
  stamp: string;
  stampDate: boolean;
  /** Colour of new notes. */
  note: string;
  /** The scale new measurements use. */
  scale: Scale;
};

export const DEFAULT_PROPS: ToolProps = {
  color: "#1f1f1f",
  marker: "#ffe14d",
  width: 2,
  font: "sans",
  size: 14,
  bold: false,
  italic: false,
  fill: false,
  scope: "paragraph",
  stamp: "Aprobado",
  stampDate: true,
  note: "#f5c400",
  scale: PAPER_SCALE,
};

/** Stamps ready to use, each in the colour its meaning usually has. */
export const STAMPS = [
  { label: "Aprobado", color: "#2e7d32" },
  { label: "Recibido", color: "#2e7d32" },
  { label: "Pagado", color: "#2e7d32" },
  { label: "Revisado", color: "#1d4ed8" },
  { label: "Borrador", color: "#1d4ed8" },
  { label: "Copia", color: "#1d4ed8" },
  { label: "Rechazado", color: "#c62828" },
  { label: "Urgente", color: "#c62828" },
  { label: "Confidencial", color: "#c62828" },
];

export const NOTE_COLORS = [
  { value: "#f5c400", name: "Amarillo" },
  { value: "#3aa655", name: "Verde" },
  { value: "#2f80ed", name: "Azul" },
  { value: "#e0457b", name: "Rosa" },
];

/** Size of a note's icon on the page, in points. */
export const NOTE_SIZE = 20;

export const INK_COLORS = [
  { value: "#1f1f1f", name: "Negro" },
  { value: "#1d4ed8", name: "Azul" },
  { value: "#c62828", name: "Rojo" },
  { value: "#2e7d32", name: "Verde" },
  { value: "#ffffff", name: "Blanco" },
];

export const MARKER_COLORS = [
  { value: "#ffe14d", name: "Amarillo" },
  { value: "#a6ef8f", name: "Verde" },
  { value: "#ffa8cf", name: "Rosa" },
  { value: "#9fd8ff", name: "Celeste" },
];

export const WIDTHS = [
  { value: 1, name: "Fino" },
  { value: 2, name: "Medio" },
  { value: 4, name: "Grueso" },
];

export const FONT_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 64, 72];

export const FONTS: Record<BuiltinFont, { name: string; css: string; file: string; ascent: number; descent: number }> = {
  // Metrics are the hhea values of each Liberation face, used for both screen and PDF.
  sans: { name: "Sans", css: "Pliego Sans", file: "LiberationSans", ascent: 0.905, descent: 0.212 },
  serif: { name: "Serif", css: "Pliego Serif", file: "LiberationSerif", ascent: 0.891, descent: 0.216 },
  mono: { name: "Mono", css: "Pliego Mono", file: "LiberationMono", ascent: 0.833, descent: 0.3 },
};

export const LINE_HEIGHT = 1.2;

export const TOOL_KEYS: Record<string, Tool> = {
  v: "select",
  e: "edittext",
  t: "text",
  h: "highlight",
  s: "underline",
  x: "strike",
  b: "redact",
  n: "note",
  d: "ink",
  u: "rect",
  o: "ellipse",
  a: "arrow",
  i: "image",
  f: "signature",
  l: "stamp",
  k: "link",
  p: "polygon",
  m: "distance",
  c: "callout",
};

/** Tools drawn by clicking point after point, finished with a double click, Enter, or a click on the first point. */
export const POINT_TOOLS = ["polygon", "polyline", "cloud", "perimeter", "area"] as const;
export type PointTool = (typeof POINT_TOOLS)[number];
export const isPointTool = (t: Tool): t is PointTool => (POINT_TOOLS as readonly string[]).includes(t);
/** The measuring tools, and what each measures. */
export const MEASURE_TOOLS: Partial<Record<Tool, MeasureMode>> = { distance: "distance", perimeter: "perimeter", area: "area" };

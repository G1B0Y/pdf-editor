/**
 * Annotations live in "page space": the page as it looks with its own /Rotate applied,
 * in PDF points, origin at the top-left. The user's extra rotation turns them with the page.
 */

/** "sans", "serif" and "mono" ship with Pliego; "local:<family>" is a font installed on this computer. */
export type FontFamily = string;
export type BuiltinFont = "sans" | "serif" | "mono";

type Base = { id: string; pageId: string };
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

export type MarkerAnn = Base &
  Box & {
    kind: "highlight";
    color: string;
    /** Highlighted text: one box per line, inside the outer box. Absent for a free box drawn where there is no text. */
    rects?: Box[];
    /** The words highlighted, when it follows the text. */
    text?: string;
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
};

export type Ann = TextAnn | ShapeAnn | MarkerAnn | LineAnn | InkAnn | ImageAnn;
export type AnnKind = Ann["kind"];

export type Tool = "select" | "edittext" | "text" | "highlight" | "ink" | "rect" | "ellipse" | "arrow" | "image" | "signature";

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
};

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
  d: "ink",
  u: "rect",
  o: "ellipse",
  a: "arrow",
  i: "image",
  f: "signature",
};

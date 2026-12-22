import type { Cleanup } from "../security/sanitize";
import type { Box } from "../annotations/types";
import { EMPTY_FORM, type FormDesign } from "../forms/model";
import type { OptimizeLevel } from "../convert/optimize";

/** Where a line of a header or footer sits on the page. */
export type Slot = "tl" | "tc" | "tr" | "bl" | "bc" | "br";
export const SLOTS: Slot[] = ["tl", "tc", "tr", "bl", "bc", "br"];

/**
 * Text written at the top and bottom of every page. Words in braces are filled in per page:
 * {n} the page number, {total} the number of pages, {fecha} today, {archivo} the file's name.
 */
export type HeaderFooter = {
  slots: Record<Slot, string>;
  /** Points. */
  size: number;
  color: string;
  font: "sans" | "serif";
  /** Distance from the edge of the page, in points. */
  margin: number;
  /** The number the first counted page gets. */
  start: number;
  /** The first page (a cover) gets nothing and is not counted. */
  skipFirst: boolean;
};

export type Watermark = {
  text: string;
  size: number;
  color: string;
  /** 0 to 1. */
  opacity: number;
  /** Degrees, counter-clockwise as seen: 0 lies flat, 45 runs up the page. */
  angle: number;
};

/** An entry of the PDF's table of contents (its bookmarks), pointing at a page. */
export type Bookmark = { id: string; title: string; pageId: string; level: number };

export type Meta = { title: string; author: string; subject: string; keywords: string };

/** What can be done with a protected file without its owner password. */
export type Permissions = {
  print: "high" | "low" | "none";
  copy: boolean;
  edit: boolean;
  annotate: boolean;
  fillForms: boolean;
  assemble: boolean;
};

export const ALL_PERMISSIONS: Permissions = { print: "high", copy: true, edit: true, annotate: true, fillForms: true, assemble: true };

/**
 * How the downloaded file is protected: a password to open it, limits on what can be done with it,
 * or both. Kept in memory only, never stored.
 */
export type Security = {
  /** Asked to open the file; empty: it opens without one. */
  userPassword: string;
  /** Lifts the limits; empty: none can lift them. */
  ownerPassword: string;
  /** Null: no limits. */
  permissions: Permissions | null;
};

/** What belongs to the document as a whole rather than to one page. */
export type DocSettings = {
  header: HeaderFooter | null;
  watermark: Watermark | null;
  bookmarks: Bookmark[];
  meta: Meta;
  security: Security | null;
  /** Hidden data taken out on download. */
  cleanup: Cleanup | null;
  /** Form fields designed here, and the file's own fields they replace. */
  form: FormDesign;
  /** How much lighter the downloaded file is made; null: as it is. */
  optimize: OptimizeLevel | null;
};

export const EMPTY_META: Meta = { title: "", author: "", subject: "", keywords: "" };

export const EMPTY_SETTINGS: DocSettings = { header: null, watermark: null, bookmarks: [], meta: EMPTY_META, security: null, cleanup: null, form: EMPTY_FORM, optimize: null };

export const DEFAULT_HEADER: HeaderFooter = {
  slots: { tl: "", tc: "", tr: "", bl: "", bc: "{n}", br: "" },
  size: 10,
  color: "#3a3f4b",
  font: "sans",
  margin: 28,
  start: 1,
  skipFirst: false,
};

export const DEFAULT_WATERMARK: Watermark = { text: "BORRADOR", size: 72, color: "#c62828", opacity: 0.18, angle: 45 };

/** A bookmark as read from a file: by page index, before its pages get ids. */
export type SourceBookmark = { title: string; index: number; level: number };

/** A crop of a page: the part kept, in page space (points, top-left origin, the page's own rotation applied). */
export type Crop = Box;

import type { PDFDocumentProxy } from "pdfjs-dist";
import type { PDFDocument } from "pdf-lib";
import type { PageSize } from "./lib/pdf";
import type { Ann } from "./annotations/types";
import type { FieldValue } from "./forms/fields";
import type { TextLine } from "./textedit/lines";

export type SourceDoc = {
  id: string;
  name: string;
  bytes: Uint8Array;
  /** The password the file was opened with, if it needed one. */
  password?: string;
  proxy: PDFDocumentProxy;
  sizes: PageSize[];
  /** pdf-lib's parse of the same bytes, started in the background when the file opens. */
  lib: Promise<PDFDocument>;
};

/** One page as it sits in the document being built: where it comes from and how far it was turned. */
export type PageRef = {
  id: string;
  docId: string;
  index: number;
  rotation: number;
};

/** Everything undo and redo step through. */
/** Form values the user changed, by field key (document and field name). */
export type Fields = Record<string, FieldValue>;

/** Text read by OCR from scanned pages, by "docId:index". */
export type Ocr = Record<string, TextLine[]>;

export type Snapshot = { pages: PageRef[]; anns: Ann[]; fields: Fields; ocr: Ocr };

export type State = {
  docs: Record<string, SourceDoc>;
  pages: PageRef[];
  /** Annotations of every page, in drawing order. Those of removed pages stay, so undo brings them back. */
  anns: Ann[];
  fields: Fields;
  ocr: Ocr;
  past: Snapshot[];
  future: Snapshot[];
  selected: string[];
  anchor: string | null;
  /** The selected annotation, if any. */
  annSel: string | null;
  /** What was there when the file opened or was last downloaded. */
  saved: Snapshot;
  /** Counts every step of history (edits, undo, redo), so an offer to undo knows if it still applies. */
  version: number;
};

/** Changes exist if pages or annotations differ from the saved ones; undoing back to them clears it. */
export const isDirty = (s: State) => s.pages !== s.saved.pages || s.anns !== s.saved.anns || s.fields !== s.saved.fields || s.ocr !== s.saved.ocr;

// The saved snapshot shares the very same (empty) values: nothing open means nothing unsaved.
const EMPTY: Snapshot = { pages: [], anns: [], fields: {}, ocr: {} };

export const initialState: State = {
  docs: {},
  ...EMPTY,
  past: [],
  future: [],
  selected: [],
  anchor: null,
  annSel: null,
  saved: EMPTY,
  version: 0,
};

export type Action =
  | { type: "add"; docs: SourceDoc[]; at?: number }
  | { type: "reorder"; activeId: string; overId: string }
  | { type: "move"; ids: string[]; delta: -1 | 1 }
  | { type: "rotate"; ids: string[]; delta: 90 | -90 }
  | { type: "remove"; ids: string[] }
  | { type: "undo"; ifVersion?: number }
  | { type: "redo" }
  | { type: "select"; id: string; mode: "single" | "toggle" | "range" }
  | { type: "selectAll" }
  | { type: "clearSelection" }
  | { type: "saved" }
  | { type: "addAnn"; ann: Ann }
  /** Several annotations as one step: undone together. */
  | { type: "addAnns"; anns: Ann[] }
  | { type: "updateAnn"; ann: Ann }
  | { type: "removeAnn"; id: string }
  | { type: "selectAnn"; id: string | null }
  | { type: "setField"; key: string; value: FieldValue }
  | { type: "setOcr"; entries: Ocr }
  | { type: "close" };

const HISTORY_LIMIT = 100;
let seq = 0;
export const uid = (p: string) => `${p}${(++seq).toString(36)}${Date.now().toString(36).slice(-4)}`;

const snap = (s: State): Snapshot => ({ pages: s.pages, anns: s.anns, fields: s.fields, ocr: s.ocr });

function commit(state: State, pages: PageRef[], extra: Partial<State> = {}): State {
  return {
    ...state,
    ...extra,
    pages,
    past: [...state.past, snap(state)].slice(-HISTORY_LIMIT),
    future: [],
    version: state.version + 1,
  };
}

export function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "add": {
      const docs = { ...state.docs };
      const added: PageRef[] = [];
      for (const d of action.docs) {
        docs[d.id] = d;
        d.sizes.forEach((_, index) => added.push({ id: uid("p"), docId: d.id, index, rotation: 0 }));
      }
      const at = action.at ?? state.pages.length;
      const pages = [...state.pages.slice(0, at), ...added, ...state.pages.slice(at)];
      // The very first file is a starting point, not an edit: nothing to undo or download yet.
      if (state.pages.length === 0) {
        return { ...state, docs, pages, past: [], future: [], version: state.version + 1, saved: { pages, anns: state.anns, fields: state.fields, ocr: state.ocr }, selected: [], anchor: null };
      }
      return commit({ ...state, docs }, pages, { selected: added.map((p) => p.id), anchor: added[0]?.id ?? null });
    }
    case "reorder": {
      const from = state.pages.findIndex((p) => p.id === action.activeId);
      const to = state.pages.findIndex((p) => p.id === action.overId);
      if (from < 0 || to < 0 || from === to) return state;
      const pages = [...state.pages];
      const [item] = pages.splice(from, 1);
      pages.splice(to, 0, item);
      return commit(state, pages);
    }
    case "move": {
      const set = new Set(action.ids);
      const pages = [...state.pages];
      const order = action.delta < 0 ? pages.map((_, i) => i) : pages.map((_, i) => pages.length - 1 - i);
      let changed = false;
      for (const i of order) {
        const j = i + action.delta;
        if (!set.has(pages[i].id) || j < 0 || j >= pages.length || set.has(pages[j].id)) continue;
        [pages[i], pages[j]] = [pages[j], pages[i]];
        changed = true;
      }
      return changed ? commit(state, pages) : state;
    }
    case "rotate": {
      const set = new Set(action.ids);
      if (set.size === 0) return state;
      const pages = state.pages.map((p) =>
        set.has(p.id) ? { ...p, rotation: (p.rotation + action.delta + 360) % 360 } : p,
      );
      return commit(state, pages);
    }
    case "remove": {
      const set = new Set(action.ids);
      const pages = state.pages.filter((p) => !set.has(p.id));
      if (pages.length === state.pages.length) return state;
      return commit(state, pages, { selected: [], anchor: null });
    }
    case "undo": {
      const prev = state.past.at(-1);
      if (!prev || (action.ifVersion !== undefined && action.ifVersion !== state.version)) return state;
      const ids = new Set(prev.pages.map((p) => p.id));
      return {
        ...state,
        ...prev,
        past: state.past.slice(0, -1),
        future: [snap(state), ...state.future],
        version: state.version + 1,
        selected: state.selected.filter((id) => ids.has(id)),
        annSel: prev.anns.some((a) => a.id === state.annSel) ? state.annSel : null,
      };
    }
    case "redo": {
      const next = state.future[0];
      if (!next) return state;
      const ids = new Set(next.pages.map((p) => p.id));
      return {
        ...state,
        ...next,
        past: [...state.past, snap(state)],
        future: state.future.slice(1),
        version: state.version + 1,
        selected: state.selected.filter((id) => ids.has(id)),
        annSel: next.anns.some((a) => a.id === state.annSel) ? state.annSel : null,
      };
    }
    case "addAnn":
      return commit(state, state.pages, { anns: [...state.anns, action.ann], annSel: action.ann.id, selected: [] });
    case "addAnns":
      if (!action.anns.length) return state;
      return commit(state, state.pages, { anns: [...state.anns, ...action.anns], annSel: null, selected: [] });
    case "updateAnn": {
      const i = state.anns.findIndex((a) => a.id === action.ann.id);
      if (i < 0) return state;
      const anns = [...state.anns];
      anns[i] = action.ann;
      return commit(state, state.pages, { anns });
    }
    case "removeAnn": {
      if (!state.anns.some((a) => a.id === action.id)) return state;
      return commit(state, state.pages, {
        anns: state.anns.filter((a) => a.id !== action.id),
        annSel: state.annSel === action.id ? null : state.annSel,
      });
    }
    case "setField": {
      const before = state.fields[action.key];
      if (JSON.stringify(before) === JSON.stringify(action.value)) return state;
      return commit(state, state.pages, { fields: { ...state.fields, [action.key]: action.value } });
    }
    case "setOcr":
      if (!Object.keys(action.entries).length) return state;
      return commit(state, state.pages, { ocr: { ...state.ocr, ...action.entries } });
    case "selectAnn":
      return state.annSel === action.id ? state : { ...state, annSel: action.id, selected: action.id ? [] : state.selected };
    case "select": {
      const { id, mode } = action;
      if (!state.pages.some((p) => p.id === id)) return state;
      if (mode === "single") return { ...state, selected: [id], anchor: id, annSel: null };
      if (mode === "toggle") {
        const has = state.selected.includes(id);
        return {
          ...state,
          selected: has ? state.selected.filter((s) => s !== id) : [...state.selected, id],
          anchor: id,
        };
      }
      const b = state.pages.findIndex((p) => p.id === id);
      if (b < 0) return state;
      // The anchor may belong to a page an undo took away: the range then starts at the click.
      const found = state.pages.findIndex((p) => p.id === state.anchor);
      const a = found < 0 ? b : found;
      const [lo, hi] = a < b ? [a, b] : [b, a];
      return { ...state, selected: state.pages.slice(lo, hi + 1).map((p) => p.id) };
    }
    case "selectAll":
      return { ...state, selected: state.pages.map((p) => p.id) };
    case "clearSelection":
      return state.selected.length ? { ...state, selected: [], anchor: null } : state;
    case "saved":
      return { ...state, saved: snap(state) };
    case "close":
      return initialState;
  }
}

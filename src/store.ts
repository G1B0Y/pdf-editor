import type { PDFDocumentProxy } from "pdfjs-dist";
import type { PDFDocument } from "pdf-lib";
import type { PageSize } from "./lib/pdf";

export type SourceDoc = {
  id: string;
  name: string;
  bytes: Uint8Array;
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

export type State = {
  docs: Record<string, SourceDoc>;
  pages: PageRef[];
  past: PageRef[][];
  future: PageRef[][];
  selected: string[];
  anchor: string | null;
  /** The page list as it was when the file opened or was last downloaded. */
  saved: PageRef[];
};

/** Changes exist if the pages differ from the saved list; undoing back to it clears them. */
export const isDirty = (s: State) => s.pages !== s.saved;

export const initialState: State = {
  docs: {},
  pages: [],
  past: [],
  future: [],
  selected: [],
  anchor: null,
  saved: [],
};

export type Action =
  | { type: "add"; docs: SourceDoc[]; at?: number }
  | { type: "reorder"; activeId: string; overId: string }
  | { type: "move"; ids: string[]; delta: -1 | 1 }
  | { type: "rotate"; ids: string[]; delta: 90 | -90 }
  | { type: "remove"; ids: string[] }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "select"; id: string; mode: "single" | "toggle" | "range" }
  | { type: "selectAll" }
  | { type: "clearSelection" }
  | { type: "saved" }
  | { type: "close" };

const HISTORY_LIMIT = 100;
let seq = 0;
export const uid = (p: string) => `${p}${(++seq).toString(36)}${Date.now().toString(36).slice(-4)}`;

function commit(state: State, pages: PageRef[], extra: Partial<State> = {}): State {
  return {
    ...state,
    ...extra,
    pages,
    past: [...state.past, state.pages].slice(-HISTORY_LIMIT),
    future: [],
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
        return { ...state, docs, pages, past: [], future: [], saved: pages, selected: [], anchor: null };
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
      if (!prev) return state;
      const ids = new Set(prev.map((p) => p.id));
      return {
        ...state,
        pages: prev,
        past: state.past.slice(0, -1),
        future: [state.pages, ...state.future],
        selected: state.selected.filter((id) => ids.has(id)),
      };
    }
    case "redo": {
      const nextPages = state.future[0];
      if (!nextPages) return state;
      const ids = new Set(nextPages.map((p) => p.id));
      return {
        ...state,
        pages: nextPages,
        past: [...state.past, state.pages],
        future: state.future.slice(1),
        selected: state.selected.filter((id) => ids.has(id)),
      };
    }
    case "select": {
      const { id, mode } = action;
      if (mode === "single") return { ...state, selected: [id], anchor: id };
      if (mode === "toggle") {
        const has = state.selected.includes(id);
        return {
          ...state,
          selected: has ? state.selected.filter((s) => s !== id) : [...state.selected, id],
          anchor: id,
        };
      }
      const a = state.pages.findIndex((p) => p.id === (state.anchor ?? id));
      const b = state.pages.findIndex((p) => p.id === id);
      const [lo, hi] = a < b ? [a, b] : [b, a];
      return { ...state, selected: state.pages.slice(lo, hi + 1).map((p) => p.id) };
    }
    case "selectAll":
      return { ...state, selected: state.pages.map((p) => p.id) };
    case "clearSelection":
      return state.selected.length ? { ...state, selected: [], anchor: null } : state;
    case "saved":
      return { ...state, saved: state.pages };
    case "close":
      return initialState;
  }
}

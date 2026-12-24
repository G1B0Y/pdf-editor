import type { PDFDocumentProxy } from "pdfjs-dist";
import type { PDFDocument } from "pdf-lib";
import type { PageSize } from "./lib/pdf";
import { interleave } from "./pages/interleave";
import { isPlain, rangesFromLabels } from "./pages/labels";
import type { Ann, Thread } from "./annotations/types";
import type { FieldValue } from "./forms/fields";
import type { FormDesign } from "./forms/model";
import type { TextLine } from "./textedit/lines";
import { EMPTY_SETTINGS, type Bookmark, type Crop, type DocSettings, type Meta, type SourceBookmark } from "./pages/types";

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
  /** The file's own bookmarks and properties, read when it opens. */
  outline?: SourceBookmark[];
  info?: Partial<Meta>;
  /** A page Pliego made itself: it names nothing and is never a scan. */
  blank?: boolean;
  /** The numbers the file shows for its pages (i, ii, 1, 2…), if it has its own. */
  labels?: string[];
};

/** One page as it sits in the document being built: where it comes from and how far it was turned. */
export type PageRef = {
  id: string;
  docId: string;
  index: number;
  rotation: number;
  /** The part of the page kept, if it was cropped. */
  crop?: Crop;
};

/** Everything undo and redo step through. */
/** Form values the user changed, by field key (document and field name). */
export type Fields = Record<string, FieldValue>;

/** Text read by OCR from scanned pages, by "docId:index". */
export type Ocr = Record<string, TextLine[]>;

export type Snapshot = { pages: PageRef[]; anns: Ann[]; fields: Fields; ocr: Ocr; doc: DocSettings };

export type State = {
  docs: Record<string, SourceDoc>;
  pages: PageRef[];
  /** Annotations of every page, in drawing order. Those of removed pages stay, so undo brings them back. */
  anns: Ann[];
  fields: Fields;
  ocr: Ocr;
  /** Header and footer, watermark, bookmarks and properties of the whole document. */
  doc: DocSettings;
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
export const isDirty = (s: State) =>
  s.pages !== s.saved.pages || s.anns !== s.saved.anns || s.fields !== s.saved.fields || s.ocr !== s.saved.ocr || s.doc !== s.saved.doc;

// The saved snapshot shares the very same (empty) values: nothing open means nothing unsaved.
const EMPTY: Snapshot = { pages: [], anns: [], fields: {}, ocr: {}, doc: EMPTY_SETTINGS };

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
  /** Copies of pages, each right after its original, with their annotations. */
  | { type: "duplicate"; ids: string[] }
  /** A crop for each page named; null takes it away. */
  | { type: "crop"; crops: Record<string, Crop | null> }
  | { type: "setDoc"; patch: Partial<DocSettings> }
  /**
   * Pages that now show another file's page in their place (a cleaned scan, a page swapped in),
   * keeping their place, turn, crop, annotations and bookmarks. Edits to pictures of the old page go.
   */
  | { type: "replacePages"; docs: SourceDoc[]; map: Record<string, { docId: string; index: number }> }
  /**
   * Fronts and backs scanned apart, put one after the other: the backs are the second half of the
   * document, or the pages of files added now; `reverse` when they were scanned from the last.
   */
  | { type: "interleave"; docs?: SourceDoc[]; reverse: boolean }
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
  /** Several annotations changed in one step (one undo). */
  | { type: "updateAnns"; anns: Ann[] }
  /** Comments brought in from a file: new ones, answers to Pliego's and to the file's own, as one step. */
  | { type: "importComments"; anns: Ann[]; updated: Ann[]; threads: Record<string, Thread> }
  | { type: "removeAnn"; id: string }
  /** A picture of the page goes back to how the file had it: the edit is dropped. */
  | { type: "restoreImage"; id: string }
  | { type: "selectAnn"; id: string | null }
  | { type: "setField"; key: string; value: FieldValue }
  /** Several values as one step (imported data, a cleared form). */
  | { type: "setFields"; values: Fields }
  /** The designed fields, and values that move with them (a renamed field keeps its answer), as one step. */
  | { type: "setForm"; form: FormDesign; values?: Fields }
  | { type: "setOcr"; entries: Ocr }
  | { type: "close" }
  /** Work kept in the browser, taken up again: its files and where the editing stood, history included. */
  | { type: "restore"; docs: SourceDoc[]; snapshot: Snapshot; past: Snapshot[]; future: Snapshot[]; saved: Snapshot };

const HISTORY_LIMIT = 100;
let seq = 0;
export const uid = (p: string) => `${p}${(++seq).toString(36)}${Date.now().toString(36).slice(-4)}`;

const snap = (s: State): Snapshot => ({ pages: s.pages, anns: s.anns, fields: s.fields, ocr: s.ocr, doc: s.doc });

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
      const marks: Bookmark[] = [];
      for (const d of action.docs) {
        docs[d.id] = d;
        const ids = d.sizes.map(() => uid("p"));
        ids.forEach((id, index) => added.push({ id, docId: d.id, index, rotation: 0 }));
        // The file's own bookmarks come along, pointing at its pages.
        for (const b of d.outline ?? []) if (ids[b.index]) marks.push({ id: uid("b"), title: b.title, pageId: ids[b.index], level: b.level });
      }
      const at = action.at ?? state.pages.length;
      const pages = [...state.pages.slice(0, at), ...added, ...state.pages.slice(at)];
      // Bookmarks of pages put in the middle go in the middle too, in page order.
      const order = new Map(pages.map((p, i) => [p.id, i]));
      const before = state.doc.bookmarks.filter((b) => (order.get(b.pageId) ?? Infinity) < at);
      const after = state.doc.bookmarks.filter((b) => !before.includes(b));
      const bookmarks = marks.length ? [...before, ...marks, ...after] : state.doc.bookmarks;
      // The very first file is a starting point, not an edit: nothing to undo or download yet.
      if (state.pages.length === 0) {
        const info = action.docs[0]?.info ?? {};
        // A file that needed a password to open keeps asking for it.
        const pw = action.docs[0]?.password;
        const security = pw ? { userPassword: pw, ownerPassword: "", permissions: null } : state.doc.security;
        // Its own page numbers (i, ii, then 1, 2…) go on with it.
        const own = action.docs.length === 1 ? action.docs[0].labels : undefined;
        const labels = own && own.length === action.docs[0].sizes.length && !isPlain(own) ? rangesFromLabels(own) : state.doc.labels;
        const doc: DocSettings = { ...state.doc, bookmarks, meta: { ...state.doc.meta, ...info }, security, ...(labels ? { labels } : {}) };
        return {
          ...state,
          docs,
          pages,
          doc,
          past: [],
          future: [],
          version: state.version + 1,
          saved: { pages, anns: state.anns, fields: state.fields, ocr: state.ocr, doc },
          selected: [],
          anchor: null,
        };
      }
      return commit({ ...state, docs }, pages, {
        selected: added.map((p) => p.id),
        anchor: added[0]?.id ?? null,
        doc: bookmarks === state.doc.bookmarks ? state.doc : { ...state.doc, bookmarks },
      });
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
    case "replacePages": {
      const docs = { ...state.docs };
      for (const d of action.docs) docs[d.id] = d;
      if (!state.pages.some((p) => action.map[p.id])) return state;
      const pages = state.pages.map((p) => (action.map[p.id] ? { ...p, docId: action.map[p.id].docId, index: action.map[p.id].index } : p));
      const anns = state.anns.filter((a) => !(action.map[a.pageId] && (a.kind === "image" || a.kind === "link") && a.origin));
      return commit({ ...state, docs }, pages, anns.length !== state.anns.length ? { anns } : {});
    }
    case "interleave": {
      const docs = { ...state.docs };
      let fronts = state.pages;
      let backs: PageRef[] = [];
      if (action.docs?.length) {
        for (const d of action.docs) {
          docs[d.id] = d;
          d.sizes.forEach((_, index) => backs.push({ id: uid("p"), docId: d.id, index, rotation: 0 }));
        }
      } else {
        const half = Math.ceil(state.pages.length / 2);
        fronts = state.pages.slice(0, half);
        backs = state.pages.slice(half);
      }
      if (!backs.length) return state;
      const pages = interleave(fronts, backs, action.reverse);
      if (pages.every((p, i) => p === state.pages[i]) && pages.length === state.pages.length) return state;
      return commit({ ...state, docs }, pages, { selected: [], anchor: null });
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
    case "duplicate": {
      const set = new Set(action.ids);
      if (!state.pages.some((p) => set.has(p.id))) return state;
      const pages: PageRef[] = [];
      const anns: Ann[] = [];
      const copies: string[] = [];
      for (const p of state.pages) {
        pages.push(p);
        if (!set.has(p.id)) continue;
        const copy = { ...p, id: uid("p") };
        pages.push(copy);
        copies.push(copy.id);
        for (const a of state.anns) if (a.pageId === p.id) anns.push({ ...a, id: uid("a"), pageId: copy.id } as Ann);
      }
      return commit(state, pages, { anns: anns.length ? [...state.anns, ...anns] : state.anns, selected: copies, anchor: copies[0] });
    }
    case "crop": {
      let changed = false;
      const pages = state.pages.map((p) => {
        if (!(p.id in action.crops)) return p;
        const crop = action.crops[p.id];
        if (!crop && !p.crop) return p;
        changed = true;
        const next = { ...p };
        if (crop) next.crop = crop;
        else delete next.crop;
        return next;
      });
      return changed ? commit(state, pages) : state;
    }
    case "setDoc": {
      const doc = { ...state.doc, ...action.patch };
      if ((Object.keys(action.patch) as (keyof DocSettings)[]).every((k) => JSON.stringify(doc[k]) === JSON.stringify(state.doc[k]))) return state;
      return commit(state, state.pages, { doc });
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
    case "importComments": {
      if (!action.anns.length && !action.updated.length && !Object.keys(action.threads).length) return state;
      const byId = new Map(action.updated.map((a) => [a.id, a]));
      const threads = Object.keys(action.threads).length ? { ...state.doc.threads, ...action.threads } : state.doc.threads;
      return commit(state, state.pages, {
        anns: [...state.anns.map((a) => byId.get(a.id) ?? a), ...action.anns],
        doc: threads === state.doc.threads ? state.doc : { ...state.doc, threads },
        annSel: null,
        selected: [],
      });
    }
    case "updateAnns": {
      const byId = new Map(action.anns.map((a) => [a.id, a]));
      if (!state.anns.some((a) => byId.has(a.id))) return state;
      return commit(state, state.pages, { anns: state.anns.map((a) => byId.get(a.id) ?? a) });
    }
    case "removeAnn": {
      const gone = state.anns.find((a) => a.id === action.id);
      if (!gone) return state;
      // A picture of the page itself stays on record as taken out: the file must lose it too.
      if ((gone.kind === "image" || gone.kind === "link") && gone.origin) {
        if (gone.origin.removed) return state;
        return commit(state, state.pages, {
          anns: state.anns.map((a) =>
            a.id === gone.id ? ({ ...gone, origin: { ...gone.origin!, removed: true, ...(gone.kind === "image" ? { replaced: false } : {}) } } as Ann) : a,
          ),
          annSel: state.annSel === action.id ? null : state.annSel,
        });
      }
      return commit(state, state.pages, {
        anns: state.anns.filter((a) => a.id !== action.id),
        annSel: state.annSel === action.id ? null : state.annSel,
      });
    }
    case "restoreImage": {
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
    case "setFields": {
      const changed = Object.entries(action.values).filter(([k, v]) => JSON.stringify(state.fields[k]) !== JSON.stringify(v));
      if (!changed.length) return state;
      return commit(state, state.pages, { fields: { ...state.fields, ...Object.fromEntries(changed) } });
    }
    case "setForm": {
      const fields = action.values ? { ...state.fields, ...action.values } : state.fields;
      if (JSON.stringify(action.form) === JSON.stringify(state.doc.form) && fields === state.fields) return state;
      return commit(state, state.pages, { doc: { ...state.doc, form: action.form }, fields });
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
    case "restore":
      return {
        ...initialState,
        docs: Object.fromEntries(action.docs.map((d) => [d.id, d])),
        ...action.snapshot,
        past: action.past,
        future: action.future,
        saved: action.saved,
        version: 1,
      };
  }
}

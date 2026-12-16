import { describe, expect, it } from "vitest";
import { initialState, isDirty, reducer, type Action, type SourceDoc, type State } from "../../src/store";
import type { Ann } from "../../src/annotations/types";

const doc = (id: string, pages: number): SourceDoc =>
  ({ id, name: `${id}.pdf`, bytes: new Uint8Array(), proxy: {} as never, lib: Promise.resolve({} as never), sizes: Array.from({ length: pages }, () => ({ width: 595, height: 842, rotate: 0 })) }) as SourceDoc;

const run = (s: State, ...actions: Action[]) => actions.reduce(reducer, s);
const opened = (pages = 4) => run(initialState, { type: "add", docs: [doc("a", pages)] });
const ids = (s: State) => s.pages.map((p) => p.index);
const rect = (id: string, pageId: string): Ann => ({ id, pageId, kind: "rect", x: 10, y: 10, w: 50, h: 20, color: "#000000", width: 2, fill: false });

describe("store", () => {
  it("starts clean, and the first file is not an edit", () => {
    expect(isDirty(initialState)).toBe(false);
    const s = opened();
    expect(s.pages).toHaveLength(4);
    expect(s.past).toHaveLength(0);
    expect(isDirty(s)).toBe(false);
  });

  it("adds a second file at the end, selected, as an undoable edit", () => {
    const s = run(opened(2), { type: "add", docs: [doc("b", 3)] });
    expect(s.pages.map((p) => p.docId)).toEqual(["a", "a", "b", "b", "b"]);
    expect(s.selected).toEqual(s.pages.slice(2).map((p) => p.id));
    expect(isDirty(s)).toBe(true);
    const u = reducer(s, { type: "undo" });
    expect(u.pages).toHaveLength(2);
    expect(u.selected).toEqual([]);
    expect(isDirty(u)).toBe(false);
  });

  it("reorders, and ignores moves onto itself or unknown pages", () => {
    const s = opened();
    const [p0, , , p3] = s.pages;
    expect(ids(reducer(s, { type: "reorder", activeId: p0.id, overId: p3.id }))).toEqual([1, 2, 3, 0]);
    expect(reducer(s, { type: "reorder", activeId: p0.id, overId: p0.id })).toBe(s);
    expect(reducer(s, { type: "reorder", activeId: "nope", overId: p3.id })).toBe(s);
  });

  it("moves a block of pages without passing the ends", () => {
    const s = opened();
    const [p0, p1, p2] = s.pages;
    expect(ids(reducer(s, { type: "move", ids: [p1.id, p2.id], delta: -1 }))).toEqual([1, 2, 0, 3]);
    expect(ids(reducer(s, { type: "move", ids: [p1.id, p2.id], delta: 1 }))).toEqual([0, 3, 1, 2]);
    expect(reducer(s, { type: "move", ids: [p0.id], delta: -1 })).toBe(s);
  });

  it("rotates both ways and wraps around", () => {
    const s = opened(1);
    const id = s.pages[0].id;
    const left = reducer(s, { type: "rotate", ids: [id], delta: -90 });
    expect(left.pages[0].rotation).toBe(270);
    const full = run(s, ...Array.from({ length: 4 }, () => ({ type: "rotate", ids: [id], delta: 90 }) as Action));
    expect(full.pages[0].rotation).toBe(0);
    expect(reducer(s, { type: "rotate", ids: [], delta: 90 })).toBe(s);
  });

  it("removes pages but keeps their annotations for undo", () => {
    let s = opened(2);
    const p = s.pages[0];
    s = run(s, { type: "addAnn", ann: rect("r1", p.id) }, { type: "remove", ids: [p.id] });
    expect(s.pages).toHaveLength(1);
    expect(s.anns).toHaveLength(1);
    s = reducer(s, { type: "undo" });
    expect(s.pages[0].id).toBe(p.id);
    expect(reducer(s, { type: "remove", ids: ["nope"] })).toBe(s);
  });

  it("undoes and redoes, and a new edit drops the redo branch", () => {
    let s = opened(3);
    const [a, b] = s.pages;
    s = run(s, { type: "rotate", ids: [a.id], delta: 90 }, { type: "rotate", ids: [b.id], delta: 90 });
    s = run(s, { type: "undo" }, { type: "undo" });
    expect(s.pages.every((p) => p.rotation === 0)).toBe(true);
    expect(isDirty(s)).toBe(false);
    s = reducer(s, { type: "redo" });
    expect(s.pages[0].rotation).toBe(90);
    s = reducer(s, { type: "remove", ids: [b.id] });
    expect(s.future).toHaveLength(0);
    expect(reducer(s, { type: "redo" })).toBe(s);
    // Undo past the start does nothing.
    const start = opened(1);
    expect(reducer(start, { type: "undo" })).toBe(start);
  });

  it("an undo tied to a version (the toast's Deshacer) does nothing once something else changed", () => {
    const start = opened();
    const removed = run(start, { type: "remove", ids: [start.pages[0].id] });
    const v = removed.version;
    // Undo right away: works.
    expect(run(removed, { type: "undo", ifVersion: v }).pages).toHaveLength(4);
    // Another edit first: the old toast's undo must not take back the newer edit.
    const later = run(removed, { type: "rotate", ids: [removed.pages[0].id], delta: 90 });
    expect(later.version).toBeGreaterThan(v);
    expect(run(later, { type: "undo", ifVersion: v })).toBe(later);
    // Undo and redo also move the version on.
    const undone = run(removed, { type: "undo" });
    expect(run(undone, { type: "redo" }).version).toBeGreaterThan(undone.version);
  });

  it("keeps at most 100 steps of history", () => {
    let s = opened(1);
    const id = s.pages[0].id;
    for (let i = 0; i < 130; i++) s = reducer(s, { type: "rotate", ids: [id], delta: 90 });
    expect(s.past).toHaveLength(100);
  });

  it("selects single, toggled and ranges", () => {
    const s = opened(5);
    const P = s.pages.map((p) => p.id);
    let t = run(s, { type: "select", id: P[1], mode: "single" }, { type: "select", id: P[3], mode: "range" });
    expect(t.selected).toEqual([P[1], P[2], P[3]]);
    t = reducer(t, { type: "select", id: P[2], mode: "toggle" });
    expect(t.selected).toEqual([P[1], P[3]]);
    t = run(s, { type: "select", id: P[4], mode: "single" }, { type: "select", id: P[2], mode: "range" });
    expect(t.selected).toEqual([P[2], P[3], P[4]]);
    expect(reducer(s, { type: "selectAll" }).selected).toEqual(P);
    expect(reducer(reducer(s, { type: "selectAll" }), { type: "clearSelection" }).selected).toEqual([]);
  });

  it("selects a sensible range when the anchor page was removed", () => {
    let s = opened(5);
    const P = s.pages.map((p) => p.id);
    s = run(s, { type: "select", id: P[0], mode: "single" }, { type: "remove", ids: [P[0]] });
    // The anchor is gone: a range click selects just the clicked page.
    s = run(s, { type: "select", id: P[2], mode: "toggle" }, { type: "remove", ids: [P[2]] }, { type: "select", id: P[3], mode: "range" });
    expect(s.selected).toEqual([P[3]]);
    // Undoing an added file takes its pages, the anchor among them, away too.
    let t = run(opened(3), { type: "add", docs: [doc("b", 2)] }, { type: "undo" });
    t = reducer(t, { type: "select", id: t.pages[1].id, mode: "range" });
    expect(t.selected).toEqual([t.pages[1].id]);
  });

  it("adds, updates and removes annotations with undo", () => {
    let s = opened(1);
    const pid = s.pages[0].id;
    s = reducer(s, { type: "addAnn", ann: rect("r1", pid) });
    expect(s.annSel).toBe("r1");
    s = reducer(s, { type: "updateAnn", ann: { ...rect("r1", pid), x: 99 } as Ann });
    expect((s.anns[0] as { x: number }).x).toBe(99);
    expect(reducer(s, { type: "updateAnn", ann: rect("zz", pid) })).toBe(s);
    s = reducer(s, { type: "removeAnn", id: "r1" });
    expect(s.anns).toHaveLength(0);
    expect(s.annSel).toBeNull();
    s = reducer(s, { type: "undo" });
    expect(s.anns).toHaveLength(1);
    expect(reducer(s, { type: "removeAnn", id: "zz" })).toBe(s);
  });

  it("drops the annotation selection when undo takes the annotation away", () => {
    let s = opened(1);
    s = reducer(s, { type: "addAnn", ann: rect("r1", s.pages[0].id) });
    s = reducer(s, { type: "undo" });
    expect(s.annSel).toBeNull();
  });

  it("records form values only when they change", () => {
    let s = opened(1);
    s = reducer(s, { type: "setField", key: "a\u0000nombre", value: "Ana" });
    expect(isDirty(s)).toBe(true);
    expect(reducer(s, { type: "setField", key: "a\u0000nombre", value: "Ana" })).toBe(s);
    s = reducer(s, { type: "setField", key: "a\u0000intereses", value: ["x", "y"] });
    expect(reducer(s, { type: "setField", key: "a\u0000intereses", value: ["x", "y"] })).toBe(s);
    s = run(s, { type: "undo" }, { type: "undo" });
    expect(s.fields).toEqual({});
    expect(isDirty(s)).toBe(false);
  });

  it("stores OCR as one undoable step and ignores empty results", () => {
    let s = opened(1);
    expect(reducer(s, { type: "setOcr", entries: {} })).toBe(s);
    s = reducer(s, { type: "setOcr", entries: { "a:0": [] } });
    expect(Object.keys(s.ocr)).toEqual(["a:0"]);
    expect(reducer(s, { type: "undo" }).ocr).toEqual({});
  });

  it("a download marks the current state as saved; undo after it is a change again", () => {
    let s = opened(2);
    s = run(s, { type: "rotate", ids: [s.pages[0].id], delta: 90 }, { type: "saved" });
    expect(isDirty(s)).toBe(false);
    s = reducer(s, { type: "undo" });
    expect(isDirty(s)).toBe(true);
  });

  it("closing returns to the empty start", () => {
    const s = reducer(opened(3), { type: "close" });
    expect(s).toBe(initialState);
    expect(isDirty(s)).toBe(false);
  });
});

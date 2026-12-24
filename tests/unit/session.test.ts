import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { clearSessions, deleteSession, KEEP, listSessions, loadSession, saveSession, sessionState, type SessionRecord } from "../../src/session/db";
import { whenLabel } from "../../src/session/Recent";
import { EMPTY_SETTINGS } from "../../src/pages/types";
import { isDirty, initialState, reducer, type Snapshot } from "../../src/store";

const page = (id: string) => ({ id, docId: "d1", index: 0, rotation: 0 });

function record(id: string, updated: number, docs = ["d1"]): SessionRecord {
  const saved: Snapshot = { pages: [page("p1")], anns: [], fields: {}, ocr: {}, doc: EMPTY_SETTINGS };
  const now: Snapshot = { ...saved, pages: [...saved.pages, page("p2")] };
  return {
    id,
    name: `${id}.pdf`,
    updated,
    pages: 2,
    dirty: true,
    size: 3,
    docs: docs.map((d) => ({ id: d, name: `${d}.pdf` })),
    state: { ...now, past: [saved], future: [], saved },
  };
}

describe("trabajo guardado en el navegador", () => {
  it("se guarda, se lista del más nuevo al más viejo y vuelve igual, con el historial", async () => {
    await clearSessions();
    await saveSession(record("s1", 1000), [{ id: "d1", bytes: new Uint8Array([1, 2, 3]) }]);
    await saveSession(record("s2", 2000), [{ id: "d1", bytes: new Uint8Array([4]) }]);
    expect((await listSessions()).map((s) => s.id)).toEqual(["s2", "s1"]);
    const got = await loadSession("s1");
    expect(got!.files.get("d1")).toEqual(new Uint8Array([1, 2, 3]));
    const st = got!.rec.state;
    // What was shared stays shared: undoing back to the saved state reads as no changes.
    expect(st.past[0]).toBe(st.saved);
    expect(st.pages[0]).toBe(st.saved.pages[0]);
    let state = reducer(initialState, { type: "restore", docs: [], snapshot: { pages: st.pages, anns: st.anns, fields: st.fields, ocr: st.ocr, doc: st.doc }, past: st.past, future: st.future, saved: st.saved });
    expect(isDirty(state)).toBe(true);
    state = reducer(state, { type: "undo" });
    expect(isDirty(state)).toBe(false);
    expect(state.pages).toHaveLength(1);
  });

  it("los archivos que ya no usa se borran; los que faltan hacen que no se pueda abrir", async () => {
    await clearSessions();
    await saveSession(record("s1", 1000, ["d1", "d2"]), [
      { id: "d1", bytes: new Uint8Array([1]) },
      { id: "d2", bytes: new Uint8Array([2]) },
    ]);
    // Later saves send only new files; d2 is gone from the work.
    await saveSession(record("s1", 1100, ["d1"]), []);
    const got = await loadSession("s1");
    expect([...got!.files.keys()]).toEqual(["d1"]);
    await saveSession(record("s1", 1200, ["d1", "d3"]), []);
    expect(await loadSession("s1")).toBeNull();
  });

  it("guarda a lo sumo los últimos; se quitan uno a uno o todos", async () => {
    await clearSessions();
    for (let i = 0; i < KEEP + 2; i++) await saveSession(record(`s${i}`, 1000 + i), [{ id: "d1", bytes: new Uint8Array([i]) }]);
    const list = await listSessions();
    expect(list).toHaveLength(KEEP);
    expect(list.at(-1)!.id).toBe("s2");
    expect(await loadSession("s0")).toBeNull();
    await deleteSession("s5");
    expect((await listSessions()).map((s) => s.id)).not.toContain("s5");
    expect(await loadSession("s5")).toBeNull();
    await clearSessions();
    expect(await listSessions()).toEqual([]);
  });

  it("el historial guardado se recorta", () => {
    const snaps = Array.from({ length: 50 }, () => ({ pages: [], anns: [], fields: {}, ocr: {}, doc: EMPTY_SETTINGS }));
    const s = sessionState({ ...snaps[0], past: snaps, future: snaps, saved: snaps[0] });
    expect(s.past).toHaveLength(30);
    expect(s.past.at(-1)).toBe(snaps.at(-1));
    expect(s.future).toHaveLength(30);
    expect(s.future[0]).toBe(snaps[0]);
  });

  it("cuándo se guardó, dicho como una persona", () => {
    const now = new Date(2026, 2, 12, 18, 40).getTime();
    expect(whenLabel(now - 20_000, now)).toBe("hace un momento");
    expect(whenLabel(now - 5 * 60_000, now)).toBe("hace 5 minutos");
    expect(whenLabel(new Date(2026, 2, 12, 9, 5).getTime(), now)).toMatch(/^hoy a las 0?9:05/);
    expect(whenLabel(new Date(2026, 2, 11, 9, 5).getTime(), now)).toMatch(/^ayer a las/);
    expect(whenLabel(new Date(2026, 1, 3).getTime(), now)).toBe("3 de febrero");
    expect(whenLabel(new Date(2025, 1, 3).getTime(), now)).toBe("3 de febrero de 2025");
  });
});

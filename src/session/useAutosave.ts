import { useCallback, useEffect, useRef, useState } from "react";
import { isDirty, uid, type State } from "../store";
import { clearSessions, deleteSession, isQuotaError, listSessions, saveSession, sessionState, type SessionMeta, type SessionRecord } from "./db";

const KEEP_KEY = "pliego:keep-work";
/** How long after the last change the work is kept. */
const DELAY = 600;

type Notify = (t: { message: string; tone?: "error" }) => void;

/**
 * Keeps the open work in this browser a moment after each change, and when the tab is hidden or
 * closed; lists what was kept to take it up again.
 */
export function useAutosave(state: State, name: string, notify: Notify) {
  const [keep, setKeepState] = useState(() => {
    try {
      return localStorage.getItem(KEEP_KEY) !== "0";
    } catch {
      return true;
    }
  });
  const [recent, setRecent] = useState<SessionMeta[]>([]);
  const sid = useRef<string | null>(null);
  /** Files of this work whose bytes are kept already. */
  const stored = useRef(new Set<string>());
  const latest = useRef({ state, name, keep });
  latest.current = { state, name, keep };
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const warned = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Saves under way. */
  const writing = useRef(0);
  const hasWork = state.pages.length > 0;

  const refresh = useCallback(() => {
    listSessions()
      .then(setRecent)
      .catch(() => setRecent([]));
  }, []);

  const saveNow = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const { state: s, name: n, keep: k } = latest.current;
    if (!k || !s.pages.length) return chain.current;
    if (!sid.current) sid.current = uid("s");
    const id = sid.current;
    const docs = Object.values(s.docs);
    const rec: SessionRecord = {
      id,
      name: n || "Documento",
      updated: Date.now(),
      pages: s.pages.length,
      dirty: isDirty(s),
      size: docs.reduce((t, d) => t + d.bytes.length, 0),
      docs: docs.map((d) => ({ id: d.id, name: d.name, ...(d.blank ? { blank: true } : {}), ...(d.password !== undefined ? { locked: true } : {}) })),
      state: sessionState({ pages: s.pages, anns: s.anns, fields: s.fields, ocr: s.ocr, doc: s.doc, past: s.past, future: s.future, saved: s.saved }),
    };
    const fresh = docs.filter((d) => !stored.current.has(d.id));
    writing.current++;
    chain.current = chain.current
      .then(() => saveSession(rec, fresh.map((d) => ({ id: d.id, bytes: d.bytes }))))
      .then(() => {
        for (const d of fresh) stored.current.add(d.id);
      })
      .catch((err) => {
        console.warn("Pliego: the work could not be kept in the browser", err);
        if (warned.current) return;
        warned.current = true;
        notify({
          tone: "error",
          message: isQuotaError(err)
            ? "No queda espacio en el navegador para guardar tu trabajo. Descarga el PDF para no perder los cambios, o borra trabajos guardados desde la portada."
            : "Este navegador no deja guardar tu trabajo. Descarga el PDF para no perder los cambios.",
        });
      })
      .finally(() => {
        writing.current--;
      });
    return chain.current;
  }, [notify]);

  // A moment after each change.
  useEffect(() => {
    if (!keep || !hasWork) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void saveNow(), DELAY);
  }, [state.version, state.saved, state.docs, name, keep, hasWork, saveNow]);

  // Right away when the tab is hidden or closed.
  useEffect(() => {
    const now = () => {
      if (timer.current) void saveNow();
    };
    const hidden = () => {
      if (document.visibilityState === "hidden") now();
    };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", now);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pagehide", now);
    };
  }, [saveNow]);

  // Nothing open: the next work is a new one, and the list shows what is kept.
  useEffect(() => {
    if (hasWork) return;
    sid.current = null;
    stored.current = new Set();
    warned.current = false;
    // Whatever was waiting to be kept is kept first.
    chain.current.then(refresh, refresh);
  }, [hasWork, refresh]);

  /** Takes up kept work: changes from now on go to it. */
  const adopt = useCallback((id: string, docIds: string[]) => {
    sid.current = id;
    stored.current = new Set(docIds);
  }, []);

  /** Keeps what is waiting, before the work is closed. */
  const flush = useCallback(() => (timer.current ? saveNow() : chain.current), [saveNow]);

  const remove = useCallback(
    async (id: string) => {
      await chain.current.catch(() => undefined);
      await deleteSession(id).catch((err) => console.warn(err));
      refresh();
    },
    [refresh],
  );

  const clear = useCallback(async () => {
    await chain.current.catch(() => undefined);
    await clearSessions().catch((err) => console.warn(err));
    refresh();
  }, [refresh]);

  const setKeep = useCallback(
    async (on: boolean) => {
      setKeepState(on);
      try {
        localStorage.setItem(KEEP_KEY, on ? "1" : "0");
      } catch {
        /* private mode: it holds for this visit */
      }
      // Not keeping work means not keeping what was kept either.
      if (!on) {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
        await clear();
      }
    },
    [clear],
  );

  /** Whether a change is not kept yet. */
  const pending = useCallback(() => !!timer.current || writing.current > 0 || warned.current, []);

  return { recent, keep, setKeep, refresh, adopt, flush, remove, clear, pending };
}

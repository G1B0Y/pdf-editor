/**
 * The work kept in this browser, so closing the tab, a crash or a reload loses nothing: the files
 * opened (their bytes, once) and where the editing stands, undo history included. Nothing leaves
 * the device. A file that needed a password is kept as it came, still locked: the password is not kept.
 */
import type { Fields, Ocr, PageRef, Snapshot } from "../store";
import type { Ann } from "../annotations/types";
import type { DocSettings } from "../pages/types";

const DB_NAME = "pliego";
const DB_VERSION = 1;
const SESSIONS = "sessions";
const FILES = "files";

/** What the recent list shows of a piece of work. */
export type SessionMeta = {
  id: string;
  /** The document's name, as the window shows it. */
  name: string;
  /** When it was last kept (ms since 1970). */
  updated: number;
  pages: number;
  /** It has changes that were not downloaded. */
  dirty: boolean;
  /** Bytes of its files. */
  size: number;
};

/** One file of the work, without its bytes. */
export type SessionDoc = { id: string; name: string; blank?: boolean; locked?: boolean };

/** Where the editing stands: the same values the editor holds, history included. */
export type SessionState = {
  pages: PageRef[];
  anns: Ann[];
  fields: Fields;
  ocr: Ocr;
  doc: DocSettings;
  past: Snapshot[];
  future: Snapshot[];
  saved: Snapshot;
};

export type SessionRecord = SessionMeta & { docs: SessionDoc[]; state: SessionState };

/** How many pieces of work are kept; the oldest go first. */
export const KEEP = 8;
/** Undo steps kept with the work (the editor holds more while open). */
export const KEEP_HISTORY = 30;

let opening: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  if (opening) return opening;
  opening = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("no indexedDB"));
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains(SESSIONS)) d.createObjectStore(SESSIONS, { keyPath: "id" });
      if (!d.objectStoreNames.contains(FILES)) d.createObjectStore(FILES);
    };
    req.onsuccess = () => {
      const d = req.result;
      // Another tab upgrading the database: let it, and open again next time.
      d.onversionchange = () => {
        d.close();
        opening = null;
      };
      resolve(d);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("blocked"));
  });
  opening.catch(() => {
    opening = null;
  });
  return opening;
}

const done = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("aborted"));
  });

const result = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

const fileKey = (session: string, doc: string) => `${session}|${doc}`;

/** The work kept, newest first. */
export async function listSessions(): Promise<SessionMeta[]> {
  const d = await db();
  const tx = d.transaction(SESSIONS, "readonly");
  const all = (await result(tx.objectStore(SESSIONS).getAll())) as SessionRecord[];
  return all.map(({ id, name, updated, pages, dirty, size }) => ({ id, name, updated, pages, dirty, size })).sort((a, b) => b.updated - a.updated);
}

/**
 * Keeps a piece of work: its state, and the bytes of files not kept yet. Files it no longer uses are
 * dropped, and the oldest pieces of work past KEEP.
 */
export async function saveSession(rec: SessionRecord, files: Array<{ id: string; bytes: Uint8Array }>) {
  const d = await db();
  const tx = d.transaction([SESSIONS, FILES], "readwrite");
  const sessions = tx.objectStore(SESSIONS);
  const store = tx.objectStore(FILES);
  sessions.put(rec);
  for (const f of files) store.put(f.bytes, fileKey(rec.id, f.id));
  // Files of this work that are not in it any more.
  const keep = new Set(rec.docs.map((x) => fileKey(rec.id, x.id)));
  const range = IDBKeyRange.bound(`${rec.id}|`, `${rec.id}|\uffff`);
  const keys = (await result(store.getAllKeys(range))) as string[];
  for (const k of keys) if (!keep.has(k)) store.delete(k);
  const all = (await result(sessions.getAll())) as SessionRecord[];
  const old = all.sort((a, b) => b.updated - a.updated).slice(KEEP);
  for (const o of old) {
    sessions.delete(o.id);
    store.delete(IDBKeyRange.bound(`${o.id}|`, `${o.id}|\uffff`));
  }
  await done(tx);
}

/** A piece of work and the bytes of its files, or null if it is gone. */
export async function loadSession(id: string): Promise<{ rec: SessionRecord; files: Map<string, Uint8Array> } | null> {
  const d = await db();
  const tx = d.transaction([SESSIONS, FILES], "readonly");
  const rec = (await result(tx.objectStore(SESSIONS).get(id))) as SessionRecord | undefined;
  if (!rec) return null;
  const files = new Map<string, Uint8Array>();
  for (const doc of rec.docs) {
    const bytes = (await result(tx.objectStore(FILES).get(fileKey(id, doc.id)))) as Uint8Array | undefined;
    if (!bytes) return null;
    files.set(doc.id, bytes);
  }
  return { rec, files };
}

export async function deleteSession(id: string) {
  const d = await db();
  const tx = d.transaction([SESSIONS, FILES], "readwrite");
  tx.objectStore(SESSIONS).delete(id);
  tx.objectStore(FILES).delete(IDBKeyRange.bound(`${id}|`, `${id}|\uffff`));
  await done(tx);
}

export async function clearSessions() {
  const d = await db();
  const tx = d.transaction([SESSIONS, FILES], "readwrite");
  tx.objectStore(SESSIONS).clear();
  tx.objectStore(FILES).clear();
  await done(tx);
}

/** The editor's state as kept: history trimmed. */
export function sessionState(s: SessionState): SessionState {
  return { ...s, past: s.past.slice(-KEEP_HISTORY), future: s.future.slice(0, KEEP_HISTORY) };
}

/** Whether keeping the work failed for lack of room. */
export const isQuotaError = (err: unknown) =>
  !!err && typeof err === "object" && "name" in err && ((err as { name: string }).name === "QuotaExceededError" || (err as { name: string }).name === "NS_ERROR_DOM_QUOTA_REACHED");

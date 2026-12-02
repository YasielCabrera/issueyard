// A small key-value store in IndexedDB for per-browser state that must never
// reach a document: the unsaved changes of a view (06 "Saved views"). Where
// IndexedDB is missing (tests, private modes) it keeps values in memory.

const DB = "ticket-landia";
const STORE = "kv";
const memory = new Map<string, unknown>();

function open(): Promise<IDBDatabase> | undefined {
  if (typeof indexedDB === "undefined") return undefined;
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

let database: Promise<IDBDatabase> | undefined;
const db = () => (database ??= open());

async function run<T>(
  mode: IDBTransactionMode,
  body: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const opened = await db()!;
  return new Promise((resolve, reject) => {
    const request = body(opened.transaction(STORE, mode).objectStore(STORE));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

export async function readLocal<T>(key: string): Promise<T | undefined> {
  if (!db()) return memory.get(key) as T | undefined;
  try {
    return (await run("readonly", (store) => store.get(key))) as T | undefined;
  } catch {
    return memory.get(key) as T | undefined;
  }
}

export async function writeLocal(key: string, value: unknown): Promise<void> {
  memory.set(key, value);
  if (!db()) return;
  try {
    if (value === undefined)
      await run("readwrite", (store) => store.delete(key));
    else await run("readwrite", (store) => store.put(value, key));
  } catch {
    // The memory copy holds it for this session.
  }
}

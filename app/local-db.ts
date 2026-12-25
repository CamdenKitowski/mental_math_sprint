/**
 * The browser database that keeps saved rounds and quiz attempts on this
 * device. IndexedDB survives restarts and has far more room than localStorage.
 *
 * Every function rejects when the browser has no IndexedDB or refuses to open
 * it (some private modes, storage turned off); callers turn that into their
 * own "unavailable" result.
 */

const DB_NAME = "arithmetic-sprint";
const DB_VERSION = 1;

/** Each store holds whole records keyed by their `id`. */
export type StoreName = "runs" | "eightyAttempts";

const STORES: readonly StoreName[] = ["runs", "eightyAttempts"];

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const name of STORES) {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name, { keyPath: "id" });
        }
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/**
 * Runs `work` in one transaction and resolves, once everything is committed,
 * to whatever `work` returned. The connection is opened and closed per call,
 * so nothing stays held between a round's few reads and writes.
 */
async function transact<T>(
  name: StoreName,
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => () => T,
): Promise<T> {
  const db = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(name, mode);
      const result = work(transaction.objectStore(name));
      transaction.oncomplete = () => resolve(result());
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

/** Every record in the store, in no particular order. */
export function readAll(name: StoreName): Promise<unknown[]> {
  return transact(name, "readonly", (store) => {
    const request = store.getAll();
    return () => request.result as unknown[];
  });
}

/** The record with this id, or undefined. */
export function readOne(name: StoreName, id: string): Promise<unknown> {
  return transact(name, "readonly", (store) => {
    const request = store.get(id);
    return () => request.result as unknown;
  });
}

/** Adds the record, replacing any other with the same id. */
export function write<T extends { id: string }>(name: StoreName, record: T): Promise<void> {
  return transact(name, "readwrite", (store) => {
    store.put(record);
    return () => undefined;
  });
}

/**
 * Deletes every record `matches` accepts, all or nothing. Resolves to how many
 * were deleted.
 */
export function removeWhere(
  name: StoreName,
  matches: (record: unknown) => boolean,
): Promise<number> {
  return transact(name, "readwrite", (store) => {
    let deleted = 0;
    const request = store.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      if (matches(cursor.value)) {
        cursor.delete();
        deleted += 1;
      }
      cursor.continue();
    };
    return () => deleted;
  });
}

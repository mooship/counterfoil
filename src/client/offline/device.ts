/*
 * What the app keeps in the browser's own database, IndexedDB. Everything of the library that is
 * on the device is in here and nowhere else, so that signing out clears it in one place.
 */

const NAME = 'counterfoil';
/** Raised only to add a shelf. What stands on them has versions of its own. */
const VERSION = 1;
const shelves = ['library', 'changes'] as const;
type Shelf = (typeof shelves)[number];

/** Safari can leave a request unanswered for good, and nothing may wait for that. */
const PATIENCE = 2000;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    function ask(version?: number) {
      const request = indexedDB.open(NAME, version);
      request.onupgradeneeded = () => {
        // Adds what is missing and removes nothing, or changes that wait would be lost.
        for (const shelf of shelves) {
          if (!request.result.objectStoreNames.contains(shelf))
            request.result.createObjectStore(shelf);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        // Left by a newer build of the app, before a release was rolled back.
        if (version !== undefined && request.error?.name === 'VersionError') ask();
        else reject(request.error);
      };
    }
    ask(VERSION);
  });
}

/**
 * Does one thing with a shelf, and gives what `work` hands to `keep` once it is safely written.
 * The database is opened anew each time, as a phone that suspends the app can cut one that is held.
 */
function withShelf<Value>(
  shelf: Shelf,
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore, keep: (value: Value) => void) => void,
): Promise<Value | undefined> {
  const done = open().then((database) =>
    new Promise<Value | undefined>((resolve, reject) => {
      let value: Value | undefined;
      const transaction = database.transaction(shelf, mode, { durability: 'strict' });
      transaction.oncomplete = () => resolve(value);
      transaction.onabort = () => reject(transaction.error);
      work(transaction.objectStore(shelf), (kept) => {
        value = kept;
      });
    }).finally(() => database.close()),
  );
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The browser did not answer')), PATIENCE);
    done.finally(() => clearTimeout(timer)).then(resolve, reject);
  });
}

export async function readAll<Value>(shelf: Shelf): Promise<Value[]> {
  const all = await withShelf<Value[]>(shelf, 'readonly', (store, keep) => {
    const request = store.getAll();
    request.onsuccess = () => keep(request.result);
  });
  return all ?? [];
}

export const read = <Value>(shelf: Shelf, key: string): Promise<Value | undefined> =>
  withShelf<Value>(shelf, 'readonly', (store, keep) => {
    const request = store.get(key);
    request.onsuccess = () => keep(request.result);
  });

/** In one transaction, so that two tabs which change the same thing do so one after the other. */
export async function amend<Value>(
  shelf: Shelf,
  key: string,
  change: (value: Value | undefined) => Value,
): Promise<Value> {
  const amended = await withShelf<Value>(shelf, 'readwrite', (store, keep) => {
    const request = store.get(key);
    request.onsuccess = () => {
      const next = change(request.result);
      store.put(next, key);
      keep(next);
    };
  });
  return amended as Value;
}

export async function writeAll(shelf: Shelf, entries: readonly (readonly [string, unknown])[]) {
  await withShelf(shelf, 'readwrite', (store) => {
    for (const [key, value] of entries) store.put(value, key);
  });
}

export async function clearShelf(shelf: Shelf): Promise<void> {
  await withShelf(shelf, 'readwrite', (store) => void store.clear());
}

/** Clears everything. Should that fail, the database itself goes. */
export async function clearShelves(): Promise<void> {
  try {
    for (const shelf of shelves) await clearShelf(shelf);
  } catch {
    // Not there at all in a browser that keeps nothing.
    globalThis.indexedDB?.deleteDatabase(NAME);
  }
}

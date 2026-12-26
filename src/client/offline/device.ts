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
 * Does one thing, whole or not at all, and gives what `work` hands to `keep` once it is safely
 * written. The database is opened anew each time, as a phone that suspends the app can cut one
 * that is held.
 *
 * Without an answer in time it is called off, and rejects. It may have been written all the same
 * if that was a moment too late, so whatever is done here has to bear being done again.
 */
function transact<Value>(
  mode: IDBTransactionMode,
  work: (shelf: (name: Shelf) => IDBObjectStore, keep: (value: Value) => void) => void,
): Promise<Value | undefined> {
  let isLate = false;
  let callOff = () => {};

  async function run() {
    const database = await open();
    try {
      if (isLate) return undefined;
      return await new Promise<Value | undefined>((resolve, reject) => {
        let value: Value | undefined;
        const transaction = database.transaction(shelves, mode, { durability: 'strict' });
        callOff = () => transaction.abort();
        transaction.oncomplete = () => resolve(value);
        transaction.onabort = () => reject(transaction.error);
        work(
          (name) => transaction.objectStore(name),
          (kept) => {
            value = kept;
          },
        );
      });
    } finally {
      database.close();
    }
  }

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      isLate = true;
      try {
        callOff();
      } catch {
        // It had just ended by itself.
      }
      reject(new Error('The browser did not answer'));
    }, PATIENCE);
    run()
      .finally(() => clearTimeout(timer))
      .then(resolve, reject);
  });
}

export async function readAll<Value>(name: Shelf): Promise<Value[]> {
  const all = await transact<Value[]>('readonly', (shelf, keep) => {
    const request = shelf(name).getAll();
    request.onsuccess = () => keep(request.result);
  });
  return all ?? [];
}

export const read = <Value>(name: Shelf, key: string): Promise<Value | undefined> =>
  transact<Value>('readonly', (shelf, keep) => {
    const request = shelf(name).get(key);
    request.onsuccess = () => keep(request.result);
  });

/** In one transaction, so that two tabs which change the same thing do so one after the other. */
export async function amend<Value>(
  name: Shelf,
  key: string,
  change: (value: Value | undefined) => Value,
): Promise<Value> {
  const amended = await transact<Value>('readwrite', (shelf, keep) => {
    const request = shelf(name).get(key);
    request.onsuccess = () => {
      const next = change(request.result);
      if (next !== request.result) shelf(name).put(next, key);
      keep(next);
    };
  });
  return amended as Value;
}

/** Puts several things on a shelf, if `isStill` says so of what is kept at `key` of `changes`. */
export async function writeAll<Value>(
  name: Shelf,
  entries: readonly (readonly [string, unknown])[],
  { key, isStill }: { key: string; isStill: (value: Value | undefined) => boolean },
): Promise<void> {
  await transact('readwrite', (shelf) => {
    const request = shelf('changes').get(key);
    request.onsuccess = () => {
      if (!isStill(request.result)) return;
      for (const [entry, value] of entries) shelf(name).put(value, entry);
    };
  });
}

export async function clearShelf(name: Shelf): Promise<void> {
  await transact('readwrite', (shelf) => void shelf(name).clear());
}

/** Clears everything, if `isToGo` says so of what is kept at `key` of `changes`. */
export async function clearAll<Value>(
  key: string,
  isToGo: (value: Value | undefined) => boolean,
): Promise<void> {
  await transact('readwrite', (shelf) => {
    const request = shelf('changes').get(key);
    request.onsuccess = () => {
      if (isToGo(request.result)) for (const each of shelves) shelf(each).clear();
    };
  });
}

/** For when it cannot be cleared: the database itself goes. Rejects if that fails too. */
export function removeDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    setTimeout(() => reject(new Error('The browser did not answer')), PATIENCE);
    const request = indexedDB.deleteDatabase(NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    // It goes once another tab lets go of it, which nobody can wait for.
    request.onblocked = () => reject(new Error('Another tab holds it'));
  });
}

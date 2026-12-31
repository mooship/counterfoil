/*
 * What the app keeps in the browser's own database, IndexedDB. Everything of the library that is
 * on the device is in here and nowhere else, so that signing out clears it in one place.
 */

const NAME = 'counterfoil';

/** Safari can leave a request unanswered for good, and nothing may wait for that. */
const PATIENCE = 2000;

/** The sign-in that the kept library belongs to. Times are by this device's clock. */
export type Owner = {
  library: string;
  sessionId: string;
  endsAt: number;
  hasEnded?: boolean;
  /** The server has said that this sign-in is over, which no earlier answer can take back. */
  isRefused?: boolean;
};

/**
 * The one record of `changes`. `left` is new after every clearing, so that an answer which was
 * asked for before one cannot put anything back. `written` counts the writes, so that a tab
 * that has not yet heard of one cannot either.
 */
export type Held = { left?: string | undefined; written?: number; owner?: Owner };

/** A list of titles as it is kept: read whole, or page by page. */
type Listing = { items?: { title: { id: string } }[]; pages?: Listing[] };

/** The list, or what is no list, without one title. */
export function withoutTitle<Read>(read: Read, titleId: string): Read {
  const { items, pages } = read as Listing;
  if (pages) return { ...read, pages: pages.map((page) => withoutTitle(page, titleId)) };
  if (!items) return read;
  return { ...read, items: items.filter(({ title }) => title.id !== titleId) };
}

/**
 * Does one thing, whole or not at all, and gives what `work` hands to `keep` once it is safely
 * written. The database is opened anew each time, as a phone that suspends the app can cut one
 * that is held. No version is named, so that an older build can still open what a newer one made.
 */
export function transact<Value>(
  mode: IDBTransactionMode,
  work: (library: IDBObjectStore, changes: IDBObjectStore, keep: (value: Value) => void) => void,
): Promise<Value | undefined> {
  return new Promise((resolve, reject) => {
    let isLate = false;
    const timer = setTimeout(() => {
      isLate = true;
      reject(new Error('The browser did not answer'));
    }, PATIENCE);
    const request = indexedDB.open(NAME);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('library');
      request.result.createObjectStore('changes');
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      // Too late to be of use, and who asked has gone on without it.
      if (isLate) return database.close();
      try {
        const transaction = database.transaction(['library', 'changes'], mode, {
          durability: 'strict',
        });
        let value: Value | undefined;
        transaction.oncomplete = () => {
          clearTimeout(timer);
          resolve(value);
        };
        transaction.onabort = () => reject(transaction.error);
        work(transaction.objectStore('library'), transaction.objectStore('changes'), (kept) => {
          value = kept;
        });
      } catch (error) {
        reject(error);
      } finally {
        // Closes once the transaction is done.
        database.close();
      }
    };
  });
}

export const readHeld = () =>
  transact<Held>('readonly', (_library, changes, keep) => {
    const request = changes.get('held');
    request.onsuccess = () => keep(request.result);
  });

/** Notes that a sign-in is over: run out by its own limits, or refused by the server. */
export const noteEnded = (sessionId: string | undefined, isRefused: boolean) =>
  transact('readwrite', (_library, changes) => {
    const request = changes.get('held');
    request.onsuccess = () => {
      const held: Held | undefined = request.result;
      const owner = held?.owner;
      // Another tab may have signed in again since.
      if (!owner || (sessionId && owner.sessionId !== sessionId)) return;
      const ended = { ...owner, hasEnded: true, isRefused: isRefused || owner.isRefused };
      changes.put({ ...held, owner: ended }, 'held');
    };
  });

/**
 * For a database that no transaction can clear, as one that is damaged or lacks its stores,
 * or has no room to note the clearing. Trying again would fail the same way for ever.
 */
function removeDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const unanswered = () => reject(new Error('The browser did not remove the database'));
    setTimeout(unanswered, PATIENCE);
    const request = indexedDB.deleteDatabase(NAME);
    request.onsuccess = () => resolve();
    // It goes once another tab lets go of it, which nobody can wait for. Its `error` cannot
    // be read then, as it has not finished.
    request.onerror = unanswered;
    request.onblocked = unanswered;
  });
}

/** Takes away what was kept of the library, and leaves whose it is. */
export const forgetRecords = () => transact('readwrite', (library) => void library.clear());

/**
 * Takes away what a write may have changed, and counts the write. A write to one title takes
 * its page, and the title out of every list (`null`: no list or page holds it). Any other takes
 * every record. Returns the count.
 */
export const forgetWritten = (titleId: string | null | undefined) =>
  transact<number>('readwrite', (library, changes, keep) => {
    const held = changes.get('held');
    held.onsuccess = () => {
      const written = ((held.result as Held | undefined)?.written ?? 0) + 1;
      changes.put({ ...held.result, written } satisfies Held, 'held');
      keep(written);
    };
    const all = library.openCursor();
    all.onsuccess = () => {
      const cursor = all.result;
      if (!cursor) return;
      const { key, data } = cursor.value;
      if (titleId === undefined || (key[0] === 'titles' && key[1] === titleId)) cursor.delete();
      else if (titleId && key[0] === 'stubs') {
        cursor.update({ ...cursor.value, data: withoutTitle(data, titleId) });
      }
      cursor.continue();
    };
  });

/** Leaves nothing of the library on the device. Rejects if something was left. */
export const forgetKept = (): Promise<unknown> =>
  transact('readwrite', (library, changes) => {
    library.clear();
    changes.clear();
    changes.put({ left: crypto.randomUUID() } satisfies Held, 'held');
  }).catch(removeDatabase);

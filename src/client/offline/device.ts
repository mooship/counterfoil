/*
 * What the app keeps in the browser's own database, IndexedDB. Everything of the library that is
 * on the device is in here and nowhere else, so that signing out clears it in one place.
 */

const NAME = 'counterfoil';

/** Safari can leave a request unanswered for good, and nothing may wait for that. */
const PATIENCE = 2000;
const NO_ANSWER = 'The browser did not answer';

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
 * that has not yet heard of one cannot either. `wroteAt` is when the last one was counted.
 */
export type Held = {
  left?: string | undefined;
  written?: number;
  wroteAt?: number;
  /**
   * A note for each write that is not known to be seen to, made before it is sent: from when a
   * read of the whole library can say what became of it.
   */
  doubts?: Record<string, number>;
  owner?: Owner;
};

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
      reject(new Error(NO_ANSWER));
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

/**
 * Notes that a sign-in is over: run out by its own limits, or refused by the server. Where that
 * cannot be noted, nothing is kept, as it would be shown again.
 */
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
  }).catch(forgetKept);

/**
 * For a database that no transaction can clear, as one that is damaged or lacks its stores,
 * or has no room to note the clearing. Trying again would fail the same way for ever.
 */
function removeDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const unanswered = () => reject(new Error(NO_ANSWER));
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

/** Leaves nothing of the library on the device. Rejects if something was left. */
export const forgetKept = (): Promise<unknown> =>
  transact('readwrite', (library, changes) => {
    library.clear();
    changes.clear();
    changes.put({ left: crypto.randomUUID() } satisfies Held, 'held');
  }).catch(removeDatabase);

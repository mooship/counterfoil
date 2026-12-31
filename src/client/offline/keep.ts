/*
 * Keeps on the device what is loaded of the library. Fetched with the service worker's code,
 * after the library is drawn, so that the first load and the sign-in page have none of it.
 */
import { type Query, type QueryClient, type QueryKey, queryOptions } from '@tanstack/react-query';
import { whenIdle } from '../frame/when-idle.ts';
import {
  isOfLibrary,
  type ListedStub,
  pagesOf,
  preferencesQuery,
  sessionQuery,
  WHOLE_KEY,
} from '../server/queries.ts';
import { forgetRecords, type Held, readHeld, transact } from './device.ts';
import {
  isKept,
  KEPT_FORM,
  type Kept,
  OWNER_KEY,
  type ShownOwner,
  WRITTEN_KEY,
  type Written,
} from './kept.ts';

/** Together what is loaded in one go, so that a list and its pages are written once. */
const WRITE_AFTER = 300;
const DAY = 24 * 60 * 60 * 1000;
/** Far longer than the word of another tab takes to arrive. */
const WORD_WITHIN = 2000;

/** The whole library, so that a search without a connection finds any title. */
const wholeQuery = queryOptions({
  queryKey: WHOLE_KEY,
  staleTime: DAY,
  queryFn: async ({ signal }) => {
    const { queryFn } = pagesOf({});
    const items: ListedStub[] = [];
    let after: string | null = null;
    do {
      const page: Awaited<ReturnType<typeof queryFn>> = await queryFn({ pageParam: after, signal });
      items.push(...page.items);
      after = page.next;
    } while (after !== null);
    return { items, readAt: Date.now() };
  },
});

const isWhole = ({ queryKey }: Query) => String(queryKey) === String(WHOLE_KEY);

/** Apart from the one for signing out, whose every message signs the tabs out. */
const CHANNEL = 'counterfoil-written';

/** Fetched when there is a write to see to, here or in another tab, and not before. */
const afterWrite = () => import('../server/after-write.ts');
/** For a doubt, and for a device without a connection. */
const away = () => import('./away.ts');

const watched = new WeakSet<QueryClient>();

/** Once for each client, from then on. */
export function keepLibrary(client: QueryClient): void {
  if (watched.has(client)) return;
  watched.add(client);
  const changed = new Map<string, QueryKey>();
  let isDue = false;
  let noted: ShownOwner | undefined;
  // Its own, so that it hears every tab but this one.
  const channel = new BroadcastChannel(CHANNEL);
  /** How many writes this page has taken into account, since which clearing of the device. */
  const held = client.getQueryData<ShownOwner>(OWNER_KEY);
  let seen = held?.written;
  // Null until there is a count to be of any clearing, which a browser may never have had.
  let seenLeft = seen === undefined ? null : held?.left;
  /** Which write was the last to each title, and to more than one, by the order heard here. */
  let turn = 0;
  let allAt = 0;
  const latest = new Map<string, number>();

  /** Who the server has said is signed in, while they still are. */
  const signedIn = () => {
    const owner = client.getQueryData<ShownOwner>(OWNER_KEY);
    return client.getQueryData(sessionQuery.queryKey) === 'in' && owner?.isConfirmed
      ? owner
      : undefined;
  };

  /**
   * Writes only while what the device says is still so, by the same transaction: a tab that
   * has not heard that another signed out must not put anything back. Without room, what was
   * kept makes way, once. Failing that, or in a browser that keeps nothing, the app goes on as
   * if nothing were kept.
   */
  function whileHeld(
    work: (held: Held | undefined, library: IDBObjectStore, changes: IDBObjectStore) => void,
  ) {
    const write = () =>
      transact('readwrite', (library, changes) => {
        const request = changes.get('held');
        request.onsuccess = () => {
          try {
            work(request.result, library, changes);
          } catch {
            // As a `put` with no room left throws, and what came before it must not stay.
            library.transaction.abort();
          }
        };
      });
    return write().catch(() => forgetRecords().then(write));
  }

  function write() {
    isDue = false;
    const owner = signedIn();
    const entries = [...changed];
    changed.clear();
    if (!owner) return;
    whileHeld((held, library) => {
      const kept = held?.owner;
      // Behind another tab's write, what is loaded here may still hold what that one deleted.
      // Its word is on the way, and if it does not come, the device is asked.
      if (!held || held.left !== owner.left || (held.written ?? 0) !== seen) {
        setTimeout(lookForMissed, WORD_WITHIN);
        return;
      }
      if (kept?.hasEnded || kept?.sessionId !== owner.sessionId) return;
      // In doubt, nothing is kept as current. An answer from the server is a contact.
      if (held.doubt) {
        const isAnswer = ([, key]: [string, QueryKey]) =>
          key[1] !== WHOLE_KEY[1] && client.getQueryState(key)?.status === 'success';
        if (entries.some(isAnswer)) settle().catch(() => {});
        return;
      }
      for (const [hash, key] of entries) {
        const state = client.getQueryState(key);
        // Gone, as a title that was deleted.
        const isGone = (state?.error as { code?: string } | null)?.code === 'title_not_found';
        if (!state || isGone) library.delete(hash);
        // Not what a write has made old, or a failed read has left behind.
        // Nor what did not come from the server just now: restored, or made from the whole.
        else if (state.data !== undefined && !state.isInvalidated && state.dataUpdatedAt > 0) {
          const { data, dataUpdatedAt: at } = state;
          const record: Kept = { form: KEPT_FORM, library: owner.library, key, data, at };
          library.put(record, hash);
        }
      }
    }).catch(() => {});
  }

  /** Ends a doubt at a contact with the server (away.ts). */
  async function settle() {
    const owner = signedIn();
    if (!owner || !navigator.onLine) return;
    const doubt = (await readHeld())?.doubt;
    if (!doubt) return;
    const readAll = () => client.fetchQuery({ ...wholeQuery, staleTime: 0 });
    await (await away()).settle(client, owner.library, doubt, readAll);
  }

  /** Makes what is shown without a connection ready. */
  function wentOffline() {
    away()
      .then((it) => it.wentOffline(client))
      .catch(() => {});
  }

  function later({ queryKey, queryHash }: Query) {
    changed.set(queryHash, queryKey);
    if (!isDue) setTimeout(write, WRITE_AFTER);
    isDue = true;
  }

  function keepLoaded() {
    for (const query of client.getQueryCache().getAll()) {
      if (isKept(query.queryKey) && query.state.dataUpdatedAt > 0) later(query);
    }
  }

  function readWhole() {
    if (!navigator.onLine) return;
    whenIdle(() => {
      if (!signedIn()) return;
      // Kept with the library, which cannot be dated or added to without them.
      client.prefetchQuery({ ...preferencesQuery, staleTime: DAY });
      client.prefetchQuery(wholeQuery);
    });
  }

  /** Puts one title back into the whole library. Failing that, all of it is read again. */
  async function readOne(titleId: string) {
    const [mine, left] = [turn, signedIn()?.left];
    const isOld = () =>
      allAt > mine || (latest.get(titleId) ?? 0) > mine || signedIn()?.left !== left;
    try {
      await (await afterWrite()).readListed(client, titleId, isOld);
    } catch {
      client.invalidateQueries({ queryKey: WHOLE_KEY, refetchType: 'none' });
    }
  }

  /*
   * In doubt, drop and read again: what is loaded may hold what a write that this page never
   * heard of took away.
   */
  function doubt() {
    // Not without a connection, as nothing could be read in its place. The count stays behind,
    // so that nothing is kept, and it is looked at again when there is one.
    if (!navigator.onLine) return;
    turn += 1;
    allAt = turn;
    client.resetQueries({ predicate: isOfLibrary }).then(readWhole);
  }

  /** Whether the device has counted more writes than this page, and then drops what is loaded. */
  function catchUp(held: Held | undefined) {
    const count = held?.written ?? 0;
    if (seen === undefined || held?.left !== seenLeft || count <= seen || !navigator.onLine) return;
    seen = count;
    doubt();
  }

  const lookForMissed = () => {
    readHeld()
      .then(catchUp)
      .then(settle)
      .catch(() => {});
  };

  /**
   * After a write: what is loaded and not on the screen is read again. Of the whole library only
   * the title that was written to is read, or all of it where there was more than one. After a
   * write to one title what cannot be read again stays, without that title; after any other it is
   * dropped, as the device has none of it.
   */
  async function readAgain(of: Written['of']) {
    // Where nothing is kept, what is loaded is left to the screens.
    if (!signedIn()) return;
    if (of) readOne(of);
    const isList = (query: Query) =>
      query.queryKey[0] === 'stubs' && isKept(query.queryKey) && !isWhole(query);
    const isAll = of === undefined;
    // A title is asked for when it is opened, and there is no telling how many were.
    if (of !== null) {
      client.removeQueries({ type: 'inactive', queryKey: of ? ['titles', of] : ['titles'] });
    }
    // What was only restored has nothing to be asked again with.
    const isUnasked = (query: Query) => isList(query) && !query.options.queryFn;
    if (isAll) client.removeQueries({ type: 'inactive', predicate: isUnasked });
    await client.refetchQueries({ type: 'inactive', predicate: isList });
    if (isAll) {
      client.removeQueries({
        type: 'inactive',
        predicate: (query) => isList(query) && query.state.isInvalidated,
      });
    }
    keepLoaded();
    readWhole();
  }

  /** Notes a new answer about who is signed in, and then keeps what is already loaded. */
  function note() {
    const owner = signedIn();
    if (!owner || owner === noted) return;
    noted = owner;
    const { library, sessionId, endsAt, left } = owner;
    whileHeld((held, kept, changes) => {
      if (held?.left !== left || !signedIn()) return;
      if (held?.owner?.isRefused && held.owner.sessionId === sessionId) return;
      const written = held?.written ?? 0;
      if (seenLeft !== left) [seen, seenLeft] = [owner.written ?? written, left];
      catchUp(held);
      const record: Held = { ...held, left, written, owner: { library, sessionId, endsAt } };
      changes.put(record, 'held');
      // Another library's, or of a form that this build no longer reads.
      const all = kept.openCursor();
      all.onsuccess = () => {
        const cursor = all.result;
        if (!cursor) return;
        const record: Kept = cursor.value;
        if (record.form !== KEPT_FORM || record.library !== library) cursor.delete();
        cursor.continue();
      };
    })
      .then(() => {
        keepLoaded();
        readWhole();
        return settle();
      })
      .catch(() => {});
  }

  // Without a connection, and once there is one again: what was missed, or could not be read.
  addEventListener('offline', wentOffline);
  addEventListener('online', () => {
    lookForMissed();
    readWhole();
  });
  // A page that was put aside may have missed what was said.
  document.addEventListener('visibilitychange', lookForMissed);

  /** A write, here or in another tab: the count is noted, and the others are told of one here. */
  function written({ of, count, isElsewhere }: Written) {
    if (!isElsewhere) channel.postMessage({ of, count } satisfies Written);
    turn += 1;
    if (of === undefined) allAt = turn;
    else if (of) latest.set(of, turn);
    // Only the next in line says that nothing was missed.
    if (seen !== undefined) {
      const isMissing = count === undefined || count > seen + 1;
      // What was missed is seen to when there is a connection.
      if (isMissing && !navigator.onLine) return Promise.resolve();
      seen = Math.max(seen, count ?? seen);
      if (isMissing) {
        doubt();
        return readAgain(undefined);
      }
    }
    return readAgain(of);
  }

  channel.onmessage = ({ data }) => {
    afterWrite()
      .then(({ noteWrittenElsewhere }) => noteWrittenElsewhere(client, data))
      // Without the file it cannot be told what went.
      .catch(doubt);
  };

  client.getQueryCache().subscribe((event) => {
    const { type, query } = event;
    if (
      query.queryKey[0] === WRITTEN_KEY[0] &&
      query.queryKey[1] === WRITTEN_KEY[1] &&
      type === 'updated'
    )
      return void written(query.state.data as Written).catch(() => {});
    // What is shown is another screen's, so the copy may be of another age.
    if (type === 'observerAdded' && !navigator.onLine) wentOffline();
    if (query.queryKey[0] === sessionQuery.queryKey[0]) return note();
    // The whole library, as restored or read, while there is no connection.
    if (type === 'updated' && isWhole(query) && !navigator.onLine) wentOffline();
    if (!isKept(query.queryKey)) return;
    const isOutcome =
      type === 'updated' && (event.action.type === 'success' || event.action.type === 'error');
    if (isOutcome || type === 'removed') later(query);
  });
  note();
  if (!navigator.onLine) wentOffline();
}

/*
 * Keeps on the device what is loaded of the library. Fetched with the service worker's code,
 * after the library is drawn, so that the first load and the sign-in page have none of it.
 */
import { type Query, type QueryClient, type QueryKey, queryOptions } from '@tanstack/react-query';
import { whenIdle } from '../frame/when-idle.ts';
import { type ListedStub, pagesOf, sessionQuery, WHOLE_KEY } from '../server/queries.ts';
import { type Held, transact } from './device.ts';
import { isKept, KEPT_FORM, type Kept, OWNER_KEY, type ShownOwner } from './kept.ts';

/** Together what is loaded in one go, so that a list and its pages are written once. */
const WRITE_AFTER = 300;
const DAY = 24 * 60 * 60 * 1000;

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

const watched = new WeakSet<QueryClient>();

/** Once for each client, from then on. */
export function keepLibrary(client: QueryClient): void {
  if (watched.has(client)) return;
  watched.add(client);
  const changed = new Map<string, QueryKey>();
  let isDue = false;
  let noted: ShownOwner | undefined;

  /** Who the server has said is signed in, while they still are. */
  const signedIn = () => {
    const owner = client.getQueryData<ShownOwner>(OWNER_KEY);
    return client.getQueryData(sessionQuery.queryKey) === 'in' && owner?.isConfirmed
      ? owner
      : undefined;
  };

  /**
   * Writes only while what the device says is still so, by the same transaction: a tab that
   * has not heard that another signed out must not put anything back.
   */
  function whileHeld(
    work: (held: Held | undefined, library: IDBObjectStore, changes: IDBObjectStore) => void,
  ) {
    return transact('readwrite', (library, changes) => {
      const request = changes.get('held');
      request.onsuccess = () => work(request.result, library, changes);
    });
  }

  function write() {
    isDue = false;
    const owner = signedIn();
    const entries = [...changed];
    changed.clear();
    if (!owner) return;
    whileHeld((held, library) => {
      const kept = held?.owner;
      if (held?.left !== owner.left || kept?.hasEnded || kept?.sessionId !== owner.sessionId)
        return;
      for (const [hash, key] of entries) {
        const state = client.getQueryState(key);
        // Gone, as a title that was deleted.
        const isGone = (state?.error as { code?: string } | null)?.code === 'title_not_found';
        if (!state || isGone) library.delete(hash);
        else if (state.data !== undefined) {
          const record: Kept = { form: KEPT_FORM, library: owner.library, key, data: state.data };
          library.put(record, hash);
        }
      }
      // Without room, or in a browser that keeps nothing, the app goes on as if never kept.
    }).catch(() => {});
  }

  function later({ queryKey, queryHash }: Query) {
    changed.set(queryHash, queryKey);
    if (!isDue) setTimeout(write, WRITE_AFTER);
    isDue = true;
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
      changes.put({ left, owner: { library, sessionId, endsAt } } satisfies Held, 'held');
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
        for (const query of client.getQueryCache().getAll()) {
          if (isKept(query.queryKey) && query.state.dataUpdatedAt > 0) later(query);
        }
        if (navigator.onLine) whenIdle(() => signedIn() && client.prefetchQuery(wholeQuery));
      })
      .catch(() => {});
  }

  client.getQueryCache().subscribe((event) => {
    const { type, query } = event;
    if (query.queryKey[0] === sessionQuery.queryKey[0]) return note();
    if (!isKept(query.queryKey)) return;
    const isOutcome =
      type === 'updated' && (event.action.type === 'success' || event.action.type === 'error');
    if (isOutcome || type === 'removed') later(query);
  });
  note();
}

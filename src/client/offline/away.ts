/*
 * What the keeper does when in doubt and without a connection. Apart from keep.ts, so that it is
 * fetched only then.
 */
import type { QueryClient } from '@tanstack/react-query';
import { languageTag } from '../i18n/locale.ts';
import { m } from '../paraglide/messages.js';
import { LONGEST_DOUBT, resolveDoubt } from '../server/after-write.ts';
import { isOfLibrary, type ListedStub, WHOLE_KEY } from '../server/queries.ts';
import { type Held, transact } from './device.ts';
import { COPY_KEY, KEPT_FORM, type Kept } from './kept.ts';
import { listsOf } from './lists.ts';

const settling = new WeakSet<QueryClient>();

/**
 * Ends what is in doubt and old enough: the whole library is read, and only then put in the place
 * of what was kept. A read that fails, or is given up and gives back what was there, settles
 * nothing.
 */
export async function settle(
  client: QueryClient,
  library: string,
  { doubts = {}, written = 0 }: Held,
  readAll: () => Promise<{ readAt: number }>,
): Promise<void> {
  const began = Date.now();
  const isDue = (after: number) => after <= began || after > began + LONGEST_DOUBT;
  const notes = Object.keys(doubts).filter((note) => isDue(doubts[note] ?? 0));
  if (notes.length === 0 || settling.has(client)) return;
  settling.add(client);
  try {
    // A read that is on its way may have been asked too soon.
    await client.cancelQueries({ queryKey: WHOLE_KEY });
    const data = await readAll();
    if (data.readAt < began) return;
    const hash = client.getQueryCache().find({ queryKey: WHOLE_KEY })?.queryHash;
    const record: Kept = { form: KEPT_FORM, library, key: WHOLE_KEY, data, at: Date.now() };
    if (hash) await resolveDoubt(client, { notes, written }, hash, record);
  } finally {
    settling.delete(client);
  }
}

/** A list that was never loaded is made from the whole library. */
function fill(client: QueryClient): void {
  const whole = client.getQueryData<{ items: ListedStub[] }>(WHOLE_KEY);
  if (!whole) return;
  for (const [key, items] of listsOf(whole.items)) {
    if (client.getQueryData(key) !== undefined) continue;
    const pages = { pages: [{ items, next: null }], pageParams: [null] };
    client.setQueryData(key, pages, { updatedAt: 0 });
  }
}

/** That this is a copy, and from when: on the owner's clock, or with the zone named. */
function copyOf(at: Date, timeZone: string | undefined): string {
  const written = (options: Intl.DateTimeFormatOptions, date = at) =>
    new Intl.DateTimeFormat(languageTag(), { ...options, timeZone }).format(date);
  const day = written({ dateStyle: 'long' });
  const time = written(
    timeZone
      ? { timeStyle: 'short' }
      : { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' },
  );
  return day === written({ dateStyle: 'long' }, new Date())
    ? m.offline_today({ time })
    : m.offline_then({ day, time });
}

/** When each kept answer was given by the server, by the hash of its query. */
async function readTimes(): Promise<Map<IDBValidKey, number>> {
  const times = await transact<Map<IDBValidKey, number>>('readonly', (library, _changes, keep) => {
    const found = new Map<IDBValidKey, number>();
    keep(found);
    const all = library.openCursor();
    all.onsuccess = () => {
      const cursor = all.result;
      if (!cursor) return;
      found.set(cursor.key, (cursor.value as Kept).at ?? 0);
      cursor.continue();
    };
  });
  return times ?? new Map();
}

/** The oldest reading of what is on the screen, or of the whole library where nothing else is. */
async function oldestShown(client: QueryClient): Promise<number> {
  const times = await readTimes();
  const whole = client.getQueryCache().find({ queryKey: WHOLE_KEY });
  const shown = client.getQueryCache().findAll({
    predicate: (query) =>
      isOfLibrary(query) &&
      query !== whole &&
      query.queryKey[0] !== 'preferences' &&
      query.getObserversCount() > 0 &&
      query.state.data !== undefined,
  });
  // What was restored or made from the whole library has no time of its own.
  const wholeAt = whole?.state.dataUpdatedAt || times.get(whole?.queryHash ?? '') || 0;
  const read = shown.map(
    ({ state, queryHash }) => state.dataUpdatedAt || times.get(queryHash) || wholeAt,
  );
  const known = read.filter((at) => at > 0);
  return known.length > 0 ? Math.min(...known) : wholeAt;
}

/** Fills the lists, and says from when what is shown is. */
export async function wentOffline(client: QueryClient): Promise<void> {
  fill(client);
  const at = await oldestShown(client);
  if (navigator.onLine || !(at > 0)) return;
  const timeZone = client.getQueryData<{ timeZone: string }>(['preferences'])?.timeZone;
  client.setQueryData(COPY_KEY, copyOf(new Date(at), timeZone));
}

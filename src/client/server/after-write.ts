/*
 * What a write takes from memory and from the device. Apart from queries.ts, as only screens
 * that are fetched later and the keeper write, so that the first load has none of it.
 */
import type { Query, QueryClient } from '@tanstack/react-query';
import { forgetKept, forgetRecords, type Held, transact } from '../offline/device.ts';
import { type Kept, WRITTEN_KEY, type Written } from '../offline/kept.ts';
import { api } from './api.ts';
import { isOfLibrary, WHOLE_KEY } from './queries.ts';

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
 * Takes away what a write may have changed, and counts the write. A write to one title takes
 * its page, and the title out of every list (`null`: no list or page holds it). Any other takes
 * every record. Returns the count.
 */
export const forgetWritten = (titleId: string | null | undefined) =>
  transact<number>('readwrite', (library, changes, keep) => {
    const held = changes.get('held');
    held.onsuccess = () => {
      const written = ((held.result as Held | undefined)?.written ?? 0) + 1;
      changes.put({ ...held.result, written, wroteAt: Date.now() } satisfies Held, 'held');
      keep(written);
    };
    const all = library.openCursor();
    all.onsuccess = () => {
      const cursor = all.result;
      if (!cursor) return;
      const { key, data } = cursor.value;
      // No write changes the preferences, which say on whose clock the rest is read.
      if (key[0] === 'preferences') return void cursor.continue();
      if (titleId === undefined || (key[0] === 'titles' && key[1] === titleId)) cursor.delete();
      else if (titleId && key[0] === 'stubs') {
        cursor.update({ ...cursor.value, data: withoutTitle(data, titleId) });
      }
      cursor.continue();
    };
  });

/**
 * Takes a title out of the lists in memory that `which` picks. Set on the query itself, which
 * neither makes a list fresh nor has it written to the device, where this is seen to apart.
 */
function dropTitle(client: QueryClient, titleId: string, which: (query: Query) => boolean) {
  for (const query of client.getQueryCache().findAll({ queryKey: ['stubs'] })) {
    if (query.state.data === undefined || !which(query)) continue;
    query.setState({ data: withoutTitle(query.state.data, titleId) });
  }
}

const isUnseen = (query: Query) => !query.isActive();

const isOtherThanWhole = (query: Query) =>
  isOfLibrary(query) && String(query.queryKey) !== String(WHOLE_KEY);

/**
 * Makes what a write may have changed old, and asks again now for what is on the screen. A list
 * that is not on the screen loses the title of a write to one at once, and one that is when its
 * reread fails.
 */
function outdate(client: QueryClient, of: Written['of']): Promise<void> {
  if (of === undefined) client.removeQueries({ queryKey: WHOLE_KEY });
  if (of) {
    dropTitle(client, of, isUnseen);
    // A read that is on its way may hold the title as it was.
    client
      .cancelQueries({ queryKey: ['stubs'], type: 'inactive' })
      .then(() => dropTitle(client, of, isUnseen));
  }
  const read = client.invalidateQueries({ predicate: isOtherThanWhole });
  if (of) read.then(() => dropTitle(client, of, (query) => query.state.isInvalidated));
  return read;
}

/**
 * After a write. What it may have deleted goes from the device at once, and what is on the
 * screen is asked for again now. The rest, and the word to other tabs, is for offline/keep.ts.
 */
export function refreshLibrary(client: QueryClient, of?: Written['of']): Promise<void> {
  // Without room, or in a browser that keeps nothing, there is nothing to take away.
  forgetWritten(of)
    // Uncounted, so that whoever hears of it takes it as a write to everything.
    .catch(() =>
      forgetRecords().then(
        () => undefined,
        () => forgetKept().then(() => undefined),
      ),
    )
    .catch(() => undefined)
    .then((count) => client.setQueryData<Written>(WRITTEN_KEY, { of, count }));
  return outdate(client, of);
}

/**
 * After a write that was sent and not answered. It may or may not have been done, so what is kept
 * stays, noted as in doubt, until it has been read again (offline/keep.ts). What is on the screen
 * is asked for again as soon as it can be.
 */
export async function doubtLibrary(client: QueryClient): Promise<void> {
  await transact('readwrite', (_library, changes) => {
    const held = changes.get('held');
    held.onsuccess = () => {
      const doubt = crypto.randomUUID();
      changes.put({ ...held.result, doubt, wroteAt: Date.now() } satisfies Held, 'held');
    };
  })
    // Where the doubt cannot be noted, nothing may be shown that might be gone.
    .catch(() => forgetRecords().catch(forgetKept))
    .catch(() => undefined);
  client.invalidateQueries({ predicate: isOtherThanWhole });
}

/**
 * Puts the whole library, read since the doubt, in the place of all that was kept, in one go, and
 * has the rest read again. Not if there has been another doubt since, or another library.
 */
export async function resolveDoubt(
  client: QueryClient,
  doubt: string,
  hash: string,
  record: Kept,
): Promise<void> {
  const count = await transact<number>('readwrite', (library, changes, keep) => {
    const request = changes.get('held');
    request.onsuccess = () => {
      const { doubt: now, ...held }: Held = request.result ?? {};
      if (now !== doubt || held.owner?.library !== record.library) return;
      const written = (held.written ?? 0) + 1;
      const all = library.openCursor();
      all.onsuccess = () => {
        const cursor = all.result;
        if (!cursor) return void library.put(record, hash);
        if (cursor.value.key[0] !== 'preferences') cursor.delete();
        cursor.continue();
      };
      changes.put({ ...held, written, wroteAt: Date.now() }, 'held');
      keep(written);
    };
  });
  if (count === undefined) return;
  client.invalidateQueries({ predicate: isOtherThanWhole });
  client.setQueryData<Written>(WRITTEN_KEY, { of: undefined, count });
}

/** The one title as the lists have it now, put back into the whole library. */
export async function readListed(client: QueryClient, titleId: string, isOld: () => boolean) {
  // The read of everything, where that is still to come, has it.
  if (client.getQueryData(WHOLE_KEY) === undefined) return;
  const response = await api.titles[':id'].listed.$get({ param: { id: titleId } });
  if (!response.ok) throw new Error('The title was not read');
  const listed = await response.json();
  if (isOld()) return;
  client.setQueryData<{ items: unknown[] }>(
    WHOLE_KEY,
    (whole) => {
      if (!whole) return whole;
      const rest = withoutTitle(whole, titleId);
      return listed ? { ...rest, items: [...rest.items, listed] } : rest;
    },
    { updatedAt: client.getQueryState(WHOLE_KEY)?.dataUpdatedAt ?? 0 },
  );
}

/** The same for a write of another tab, which has seen to the device. */
export function noteWrittenElsewhere(client: QueryClient, { of, count }: Written): void {
  outdate(client, of).catch(() => {});
  client.setQueryData<Written>(WRITTEN_KEY, { of, count, isElsewhere: true });
}

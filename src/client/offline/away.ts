/*
 * What the keeper does when in doubt and without a connection. Apart from keep.ts, so that it is
 * fetched only then.
 */
import type { QueryClient } from '@tanstack/react-query';
import { languageTag } from '../i18n/locale.ts';
import { m } from '../paraglide/messages.js';
import { resolveDoubt } from '../server/after-write.ts';
import { isOfLibrary, type ListedStub, WHOLE_KEY } from '../server/queries.ts';
import { readHeld } from './device.ts';
import { COPY_KEY, KEPT_FORM, type Kept } from './kept.ts';
import { listsOf } from './lists.ts';

const settling = new WeakSet<QueryClient>();

/**
 * Ends a doubt: the whole library is read, and only then put in the place of what was kept.
 * Failing that, the doubt and what was kept stay.
 */
export async function settle(
  client: QueryClient,
  library: string,
  doubt: string,
  readAll: () => Promise<unknown>,
): Promise<void> {
  if (settling.has(client)) return;
  settling.add(client);
  try {
    // A read that is on its way may have been asked before the doubt.
    await client.cancelQueries({ queryKey: WHOLE_KEY });
    const data = await readAll();
    const hash = client.getQueryCache().find({ queryKey: WHOLE_KEY })?.queryHash;
    const record: Kept = { form: KEPT_FORM, library, key: WHOLE_KEY, data };
    if (hash) await resolveDoubt(client, doubt, hash, record);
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

/** That this is a copy, and from when, on the owner's clock. */
function copyOf(at: Date, timeZone: string | undefined): string {
  const written = (options: Intl.DateTimeFormatOptions, date = at) =>
    new Intl.DateTimeFormat(languageTag(), { ...options, timeZone }).format(date);
  const day = written({ dateStyle: 'long' });
  const time = written({ timeStyle: 'short' });
  return day === written({ dateStyle: 'long' }, new Date())
    ? m.offline_today({ time })
    : m.offline_then({ day, time });
}

/** Fills the lists, and says from when what is shown is. */
export async function wentOffline(client: QueryClient): Promise<void> {
  fill(client);
  const held = await readHeld();
  const read = client.getQueryCache().findAll({ predicate: isOfLibrary });
  const at = Math.max(held?.readAt ?? 0, ...read.map(({ state }) => state.dataUpdatedAt));
  if (navigator.onLine || !(at > 0)) return;
  const timeZone = client.getQueryData<{ timeZone: string }>(['preferences'])?.timeZone;
  client.setQueryData(COPY_KEY, copyOf(new Date(at), timeZone));
}

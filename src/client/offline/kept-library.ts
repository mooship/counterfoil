import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { clearShelf, readAll, writeAll } from './device.ts';
import { HELD, type Held } from './queue.ts';

/*
 * What was last loaded of the library, kept on the device to be shown at once the next time.
 */

/**
 * Raised when the server's answers change shape, as a screen must not be given an old one. What
 * was kept is then dropped, and loaded again. The queue is apart from it, and is never dropped.
 */
export const KEPT_FORM = 1;

/** Together what is loaded in one go, so that a list and its pages are written once. */
const WRITE_AFTER = 300;

/** `library` says whose it is, as an address can come to have another. */
type Kept = { form: number; library: string; key: QueryKey; data: unknown };

const lists = new Set([
  ...['["stubs"]', '["stubs","watching"]', '["stubs","want"]', '["stubs","labels"]'],
  ...['["seasons","new"]', '["suggestions","open"]', '["preferences"]'],
]);

/**
 * Named one by one, so that nothing gets onto the device by being forgotten here. Not what was
 * searched for, which is in the key of its answer, nor passkeys, sessions and connected apps.
 */
const isKept = (key: QueryKey) =>
  lists.has(JSON.stringify(key)) || (key[0] === 'titles' && key.length === 2);

/** Puts what is on the device before the screens. Returns whether there was anything. */
export async function restoreLibrary(client: QueryClient, library: string): Promise<boolean> {
  const all = await readAll<Kept>('library').catch(() => []);
  const known = all.filter(
    (kept) => kept.form === KEPT_FORM && kept.library === library && isKept(kept.key),
  );
  // As old as can be, so that whatever is looked at is asked for again.
  for (const { key, data } of known) client.setQueryData(key, data, { updatedAt: 0 });
  return known.length > 0;
}

/** Keeps what is loaded from now on. Returns how to stop, after which nothing more is written. */
export function keepLibrary(client: QueryClient, library: string): () => void {
  const changed = new Set<QueryKey>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  function write() {
    timer = undefined;
    const entries = [...changed].flatMap((key) => {
      const query = client.getQueryState(key);
      if (query?.data === undefined) return [];
      const kept: Kept = { form: KEPT_FORM, library, key, data: query.data };
      return [[JSON.stringify(key), kept] as const];
    });
    changed.clear();
    // Not after another tab has signed out, or in to another library.
    const isStill = (held: Held | undefined) => held?.owner?.library === library;
    // Without room, or in a browser that keeps nothing, the app goes on as if never kept.
    writeAll('library', entries, { key: HELD, isStill }).catch(() => {});
  }

  const stop = client.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'success') return;
    if (!isKept(event.query.queryKey)) return;
    changed.add(event.query.queryKey);
    timer ??= setTimeout(write, WRITE_AFTER);
  });
  return () => {
    stop();
    clearTimeout(timer);
  };
}

export const dropLibrary = () => clearShelf('library').catch(() => {});

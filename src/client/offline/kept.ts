/*
 * What was last loaded of the library, kept on the device to be shown at once the next time.
 * Restoring it is part of the first load. Keeping it is not (keep.ts).
 */
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { forgetAhead } from '../server/ahead.ts';
import { type Held, noteEnded, type Owner, transact } from './device.ts';

/**
 * Raised when the server's answers change shape, as a screen must not be given an old one. What
 * was kept is then dropped, and loaded again.
 */
export const KEPT_FORM = 1;

/** Whose library the screens show, and whether the server has said so since the page opened. */
export const OWNER_KEY = ['session', 'owner'] as const;
export type ShownOwner = Owner & {
  left: string | undefined;
  /** The writes that the device had counted when this page began to hold the library. */
  written?: number;
  isConfirmed: boolean;
};

/** Counts the writes, after which what is kept is read again (keep.ts). */
/**
 * The last write: to one title by its ID, to none that a list holds (`null`), or to more than
 * one. `count` is how many the device had seen with it.
 */
export type Written = {
  of?: string | null | undefined;
  count?: number | undefined;
  isElsewhere?: boolean;
};

export const WRITTEN_KEY = ['session', 'written'] as const;

/** What is said without a connection of how old the copy is, once that is known (keep.ts). */
export const COPY_KEY = ['session', 'copy'] as const;

/** Whether something of the library was left on the device, against what was asked. */
export const LEFT_KEY = ['session', 'left'] as const;

/** `at` is when the server gave it. */
export type Kept = { form: number; library: string; key: QueryKey; data: unknown; at?: number };

const lists = new Set<unknown>([undefined, 'active', 'watched', 'gave-up', 'want', 'whole']);

/**
 * Named one by one, so that nothing gets onto the device by being forgotten here. Not what was
 * searched for, which is in the key of its answer, nor what the catalogues answered, nor
 * passkeys, sessions and connected apps.
 */
export const isKept = (key: QueryKey): boolean =>
  key[0] === 'stubs'
    ? lists.has(key[1])
    : key[0] === 'titles'
      ? key.length === 2
      : key[0] === 'preferences';

/**
 * Puts what is on the device before the screens, if the sign-in that it was kept in can still be
 * open. Returns whether there was anything, or `ended` where that sign-in is over.
 */
export async function restoreLibrary(client: QueryClient): Promise<boolean | 'ended'> {
  let held: Held | undefined;
  let records: Kept[] = [];
  await transact('readonly', (library, changes) => {
    const owner = changes.get('held');
    const all = library.getAll();
    all.onsuccess = () => {
      held = owner.result;
      records = all.result;
    };
  });
  // What was asked for as the page started may be older than a write made since, and would pass
  // for current. The start is taken by both clocks, so that one that jumped errs this way too.
  const started = Math.min(performance.timeOrigin, Date.now() - performance.now());
  if ((held?.wroteAt ?? 0) >= started) forgetAhead();
  const owner = held?.owner;
  if (!owner) return false;
  if (owner.hasEnded) return 'ended';
  // Not `<=`, which a time that is no number would get past.
  if (!(owner.endsAt > Date.now())) {
    // Noted, so that putting the clock back does not show it again.
    await noteEnded(owner.sessionId, false);
    return 'ended';
  }
  let isAny = false;
  for (const { form, library, key, data } of records) {
    if (form !== KEPT_FORM || library !== owner.library || !isKept(key)) continue;
    // As old as can be, so that whatever is looked at is asked for again. The whole library,
    // which is read once a day, is as old as its reading.
    const readAt = key[1] === 'whole' ? (data as { readAt: number }).readAt : 0;
    client.setQueryData(key, data, { updatedAt: readAt });
    isAny = true;
  }
  if (isAny) {
    const shown = { left: held?.left, written: held?.written ?? 0, isConfirmed: false };
    client.setQueryData<ShownOwner>(OWNER_KEY, { ...owner, ...shown });
  }
  return isAny;
}

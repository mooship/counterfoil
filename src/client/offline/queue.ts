import { useSyncExternalStore } from 'react';
import type { Change, Made } from './change.ts';
import { amend, clearShelves, read } from './device.ts';

/*
 * The changes that the server has not answered yet, in the order they were made. They are one
 * record on the device, so that whatever is done to them is done whole, and seen by every tab.
 */

const CHANNEL = 'counterfoil-changes';

type State = {
  queue: readonly Change[];
  /** Those of them that no form is waiting for, which are what the screens show. */
  shown: readonly Change[];
  /** What was made of those that are done, for a page that still names them by the change. */
  made: ReadonlyMap<string, Made>;
  /** Whether the browser holds on to them once the page is closed. */
  isKept: boolean;
};

let state: State = { queue: [], shown: [], made: new Map(), isKept: true };
/** Changes that a form is sending just now, and says for itself what becomes of. */
const attended = new Set<string>();
const listeners = new Set<() => void>();

const isSame = (one: readonly Change[], other: readonly Change[]) =>
  JSON.stringify(one) === JSON.stringify(other);

function set(next: Partial<State>) {
  const { queue } = { ...state, ...next };
  const shown = queue.filter(({ id }) => !attended.has(id));
  state = { ...state, ...next, shown: isSame(shown, state.shown) ? state.shown : shown };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const useQueue = () => useSyncExternalStore(subscribe, () => state.shown);
export const useMade = () => useSyncExternalStore(subscribe, () => state.made);
export const useIsKept = () => useSyncExternalStore(subscribe, () => state.isKept);
export const madeNow = () => state.made;
/** As it was last read, for what cannot wait. */
export const queueNow = () => state.queue;
export const isKeptNow = () => state.isKept;

export function noteMade(news: Iterable<readonly [string, Made]>): void {
  set({ made: new Map([...state.made, ...news]) });
}

/** Leaves these to a form, until what this returns is called. */
export function attend(ids: readonly string[]): () => void {
  for (const id of ids) attended.add(id);
  return () => {
    for (const id of ids) attended.delete(id);
    set({});
  };
}

export async function readQueue(): Promise<readonly Change[]> {
  if (state.isKept) {
    try {
      set({ queue: (await read<readonly Change[]>('changes', 'queue')) ?? [] });
    } catch {
      set({ isKept: false });
    }
  }
  return state.queue;
}

/**
 * The only way to change what waits. `change` is given all of it, as it is at that moment. Where
 * the browser cannot keep it, it is held in this page alone, and the owner is told so.
 */
export async function amendQueue(
  change: (queue: readonly Change[]) => readonly Change[],
): Promise<void> {
  if (state.isKept) {
    try {
      set({
        queue: await amend<readonly Change[]>('changes', 'queue', (all) => change(all ?? [])),
      });
      return;
    } catch {
      set({ isKept: false });
    }
  }
  set({ queue: change(state.queue) });
}

/** Tells the other tabs that the queue is another, and what was made of what was sent. */
export function tellTabs(news: readonly (readonly [string, Made])[] = []): void {
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage(news);
  channel.close();
}

/** Follows what other tabs do. `onSent` is told when one of them has changed the library. */
export function followTabs(onSent: () => void): () => void {
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = ({ data }: MessageEvent<[string, Made][]>) => {
    noteMade(data);
    void readQueue();
    if (data.length > 0) onSent();
  };
  return () => channel.close();
}

/** Signed out: nothing is left on the device, or here. Whether it keeps anything is tried anew. */
export async function forgetDevice(): Promise<void> {
  set({ queue: [], made: new Map(), isKept: true });
  await clearShelves();
}

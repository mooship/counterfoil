import { useSyncExternalStore } from 'react';
import { type Change, type Made, stateOf } from './change.ts';
import { amend, clearAll, read, removeDatabase } from './device.ts';

/*
 * Whose library is on the device, and the changes that its server has not answered yet, in the
 * order they were made. They are one record, so that whatever is done to them is done whole,
 * and is decided by what every tab has done until then.
 */

export type Owner = {
  /** The passkey that the library was first opened with here, which stands for the library. */
  library: string;
  /** The passkey and the sign-in that the server last knew this browser by. */
  passkeyId: string;
  sessionId: string;
  /** When that sign-in runs out if it is not used, as the server last said. */
  endsAt: number;
  /** Whether it is known to have ended, so that nothing is shown without another. */
  hasEnded: boolean;
};

export type Held = {
  owner: Owner | null;
  queue: readonly Change[];
  /** What was made of those that are done, for what still names them by the change. */
  made: readonly (readonly [string, Made])[];
};

/** Where it is kept, on the shelf `changes`. */
export const HELD = 'held';
const CHANNEL = 'counterfoil-changes';
/** As many as a page that was left open can be expected to name. */
const MADE_KEPT = 100;

const nothing: Held = { owner: null, queue: [], made: [] };

/**
 * Is given all that is held, and returns it as it is to be. `isLate` where it was done to this page
 * before, as the device could not be reached. What it decided then has been acted on, and stands.
 */
type Amendment = (held: Held, isLate: boolean) => Held;

type State = {
  held: Held;
  /** What waits, as the screens are to know it. */
  queue: readonly Change[];
  /** Those of them that no form is waiting for, which are what the screens show. */
  shown: readonly Change[];
  /** Whether the browser holds on to them, and could say what it has. */
  isKept: boolean;
  /** Whether signing out left something behind that the browser would not let go of. */
  isLeft: boolean;
};

let state: State = { held: nothing, queue: [], shown: [], isKept: true, isLeft: false };
/** What was done while the device could not be reached, to be done there once it can. */
let missed: Amendment[] = [];
/** Counts the times that all was forgotten, for what was begun before one to know of it. */
let forgotten = 0;
/** Changes that a form is sending just now, and says for itself what becomes of. */
const attended = new Set<string>();
const listeners = new Set<() => void>();

const isSame = (one: readonly Change[], other: readonly Change[]) =>
  JSON.stringify(one) === JSON.stringify(other);

/** What is not known to be for this library is never sent to it, and can only be let go of. */
const seenBy = (owner: Owner | null) => (change: Change) =>
  change.library === owner?.library || stateOf(change) === 'unknown'
    ? change
    : { ...change, refusal: { code: 'other_library', message: '' } };

function set(next: Partial<Omit<State, 'queue' | 'shown'>>) {
  const { held } = { ...state, ...next };
  const all = held.queue.map(seenBy(held.owner));
  const queue = isSame(all, state.queue) ? state.queue : all;
  const shown = queue.filter(({ id }) => !attended.has(id));
  state = { ...state, ...next, queue, shown: isSame(shown, state.shown) ? state.shown : shown };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const useQueue = () => useSyncExternalStore(subscribe, () => state.shown);
export const useMade = () => useSyncExternalStore(subscribe, () => state.held.made);
export const useIsKept = () => useSyncExternalStore(subscribe, () => state.isKept);
export const useIsLeft = () => useSyncExternalStore(subscribe, () => state.isLeft);
/** As it was last read, for what is only shown. Whatever is done is decided in `amendHeld`. */
export const queueNow = () => state.queue;
/** The same as `useQueue` gives, for what was begun by a press. */
export const shownNow = () => state.shown;
export const ownerNow = () => state.held.owner;
export const timesForgotten = () => forgotten;
/** Whether closing the page would lose something. */
export const isAtRisk = () => !state.isKept && (state.queue.length > 0 || missed.length > 0);

/** Leaves these to a form, until what this returns is called. */
export function attend(ids: readonly string[]): () => void {
  for (const id of ids) attended.add(id);
  return () => {
    for (const id of ids) attended.delete(id);
    set({});
  };
}

let last: Promise<unknown> = Promise.resolve();

/** One after the other, so that what is shown is never older than what was done. */
function inTurn<Value>(work: () => Promise<Value>): Promise<Value> {
  const done = last.then(work);
  last = done.catch(() => {});
  return done;
}

/**
 * The only way to change what is held. `change` is given all of it, as it is at that moment, and
 * what it decides is what counts. It may be asked twice, and has to bear being done twice: where
 * the browser cannot keep it, it is done to this page alone, and to the device once that answers.
 */
export function amendHeld(change: Amendment): Promise<void> {
  return inTurn(async () => {
    if (state.isKept) {
      try {
        set({ held: await amend<Held>('changes', HELD, (held) => change(held ?? nothing, false)) });
        return;
      } catch {
        // Said below.
      }
    }
    missed.push(change);
    set({ held: change(state.held, false), isKept: false });
  });
}

/**
 * Reads what is on the device, and first does there what could not be done before. Returns
 * whether it could be read, as not being able to say what waits is not the same as nothing.
 */
export function readHeld(): Promise<boolean> {
  return inTurn(async () => {
    const late = missed;
    try {
      const held =
        late.length === 0
          ? await read<Held>('changes', HELD)
          : await amend<Held>('changes', HELD, (all) =>
              late.reduce((now, change) => change(now, true), all ?? nothing),
            );
      missed = [];
      set({ held: held ?? nothing, isKept: true });
      return true;
    } catch {
      set({ isKept: false });
      return false;
    }
  });
}

/** Notes what a change became, by which it can still be named. */
export const noting = (held: Held, id: string, made: Made): Held['made'] => [
  ...held.made.filter(([each]) => each !== id).slice(1 - MADE_KEPT),
  [id, made],
];

let channel: BroadcastChannel | undefined;

/** Tells the other tabs that what is held is another, and whether the library is too. */
export function tellTabs(hasSent = false): void {
  // By the channel that listens where there is one, as that does not hear itself.
  const speaking = channel ?? new BroadcastChannel(CHANNEL);
  speaking.postMessage(hasSent);
  if (speaking !== channel) speaking.close();
}

/** Follows what other tabs do. `onSent` is told when one of them has changed the library. */
export function followTabs(onSent: () => void): () => void {
  const listening = new BroadcastChannel(CHANNEL);
  channel = listening;
  listening.onmessage = ({ data }: MessageEvent<boolean>) => {
    void readHeld();
    if (data) onSent();
  };
  return () => {
    listening.close();
    if (channel === listening) channel = undefined;
  };
}

/**
 * Signed out: nothing is left on the device, or here. Leaves alone what a sign-in after the one
 * that ended has put there. Rejects, and says so on the screen, if the browser did not let go.
 */
export async function forgetDevice(sessionId?: string): Promise<void> {
  missed = [];
  forgotten += 1;
  set({ held: nothing });
  await inTurn(async () => {
    try {
      await clearAll<Held>(
        HELD,
        (held) => !held?.owner || sessionId === undefined || held.owner.sessionId === sessionId,
      ).catch(removeDatabase);
      set({ held: nothing, isKept: true, isLeft: false });
    } catch (error) {
      set({ isLeft: true });
      throw error;
    }
  });
}

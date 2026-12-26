import { type Change, FORM, type Made, stateOf } from './change.ts';

/* What follows from one change for the others in the queue. */

/** Whether a change names what the change with this ID is to make. */
export function reliesOn({ about, body }: Change, id: string): boolean {
  const { viewingId, writeId, seen } = body as {
    viewingId?: string;
    writeId?: string;
    seen?: { id: string };
  };
  return [about.titleId, viewingId, writeId, seen?.id].includes(id);
}

/** The queue without a change, and without all that relies on it. */
export function without(queue: readonly Change[], id: string): readonly Change[] {
  const gone = new Set([id]);
  return queue.filter((change) => {
    if (gone.has(change.id)) return false;
    if (![...gone].some((each) => reliesOn(change, each))) return true;
    gone.add(change.id);
    return false;
  });
}

type Seen = { id: string; version: number } | null | undefined;

/** The stub that a later change is to say it saw, as this device then knows it. */
function seenAfter(seen: Seen, id: string, { stub, isSaved }: Made): Seen {
  if (!stub || seen === undefined) return seen;
  if (seen === null) return isSaved && stub.version === 1 ? stub : seen;
  if (seen.id === id) return stub;
  // Only where nothing came between, or a change made elsewhere would be written over.
  return isSaved && seen.id === stub.id && seen.version === stub.version - 1 ? stub : seen;
}

/**
 * A change with what the one with this ID made named in it. One that was sent before stays as
 * it was sent, or its key would no longer fit it.
 */
export function knowing(change: Change, id: string, made: Made): Change {
  const { form, triedAt, about, kind, body } = change;
  if (form !== FORM || triedAt !== null || about.titleId !== made.of) return change;
  const named = (old: string, now: string | null | undefined) => (old === id && now ? now : old);
  const titleId = named(about.titleId, made.titleId);
  const next = { ...change, about: { ...about, titleId } } as Change;
  const put = (changed: object) => ({ ...next, body: { ...body, ...changed } }) as Change;
  if (kind === 'log') return put({ viewings: body.viewings.map((item) => ({ ...item, titleId })) });
  if (kind === 'want') {
    const stubs = body.stubs.map((item) => {
      const seen = seenAfter(item.seen, id, made);
      return { ...item, titleId, ...(seen !== undefined && { seen }) };
    });
    return put({ stubs });
  }
  if (kind === 'edit' || kind === 'delete') {
    const seen = seenAfter(body.seen, id, made);
    return put({ viewingId: named(body.viewingId, made.viewingId), ...(seen && { seen }) });
  }
  return kind === 'undo' ? put({ writeId: named(body.writeId, made.writeId) }) : next;
}

/** The queue once a change is done: without it, and with what it made named in those after it. */
export const settled = (queue: readonly Change[], id: string, made: Made): readonly Change[] =>
  queue.flatMap((change) => {
    if (change.id === id) return [];
    // It wrote nothing, so there is nothing to take back.
    const isMoot = change.kind === 'undo' && change.body.writeId === id && made.writeId === null;
    return isMoot ? [] : [knowing(change, id, made)];
  });

/**
 * Those that go by themselves, now or after the ones before them. The others wait for the owner,
 * or behind a change that does.
 */
export function sendable(queue: readonly Change[]): readonly Change[] {
  const stuck = new Set<string>();
  return queue.filter((change, at) => {
    if (stateOf(change) !== 'waiting') return false;
    const isStuck = queue
      .slice(0, at)
      .some((earlier) =>
        stateOf(earlier) === 'waiting'
          ? stuck.has(earlier.id) && earlier.about.titleId === change.about.titleId
          : reliesOn(change, earlier.id),
      );
    if (isStuck) stuck.add(change.id);
    return !isStuck;
  });
}

/** The first change that can be sent now, of those that are not to be passed over. */
export function nextOf(queue: readonly Change[], passed: ReadonlySet<string>): Change | undefined {
  return queue.find((change, at) => {
    if (stateOf(change) !== 'waiting' || passed.has(change.id)) return false;
    // In the order they were made for one title. What was refused holds up only what relies on it.
    return !queue
      .slice(0, at)
      .some((earlier) =>
        stateOf(earlier) === 'waiting'
          ? earlier.about.titleId === change.about.titleId
          : reliesOn(change, earlier.id),
      );
  });
}

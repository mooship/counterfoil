import type { TitleKind } from '#domain/title.ts';
import { createUuidV7 } from '#domain/uuid-v7.ts';
import type { api } from '../server/api.ts';

type Body<Route extends (sent: never) => unknown> = Parameters<Route>[0] extends {
  json: infer Json;
}
  ? Json
  : never;

/** What the owner can do without a connection, each as the body of the one request that does it. */
export type Bodies = {
  /** A title typed by hand. */
  add: Body<typeof api.titles.$post>;
  /** A title as a catalogue has it, found while there was a connection. */
  match: Body<(typeof api.titles)['from-catalogues']['$post']>;
  log: Body<typeof api.viewings.$post>;
  want: Body<typeof api.stubs.$patch>;
  edit: Body<typeof api.viewings.$patch>;
  delete: Body<typeof api.viewings.$delete>;
  answer: Body<typeof api.suggestions.$patch>;
  undo: { writeId: string };
};
export type Kind = keyof Bodies;

/** The title that a change is about, as much as is needed to name it. */
export type About = {
  titleId: string;
  name: string;
  kind: TitleKind;
  year: number | null;
  endYear: number | null;
};

/** Why the server said no for good, so that only the owner can say what is to happen. */
export type Refusal = {
  code: string;
  message: string;
  /** The title in the library that is in the way of one to be added. */
  title?: About | undefined;
  /** The viewing that was there already, and that lacks what was said of it here. */
  viewingId?: string | undefined;
};

/**
 * Something the owner did, from before it is first sent until the server has answered.
 *
 * Its ID stands for whatever it makes until the server has given that an ID of its own: a viewing
 * of a title that is still to be added names the change that adds it, and a correction of a
 * viewing that is still to be logged names the change that logs it.
 */
export type Change = {
  [Each in Kind]: {
    /** Raised when what is stored here changes. A build leaves alone what it does not know. */
    form: number;
    /** Whose it is, put on it as it is queued, so that it can be sent to no other library. */
    library: string;
    id: string;
    /** The idempotency key: made before the first try, and new only once that was answered. */
    key: string;
    madeAt: number;
    /** When it was first sent. From then on the server may have it, whether or not it said so. */
    triedAt: number | null;
    about: About;
    refusal: Refusal | null;
    kind: Each;
    body: Bodies[Each];
  };
}[Kind];

const FORM = 1;

const newId = createUuidV7({
  now: Date.now,
  randomBytes: (length) => crypto.getRandomValues(new Uint8Array(length)),
});

export function changeOf<Each extends Kind>(kind: Each, about: About, body: Bodies[Each]) {
  const id = newId();
  const made = {
    ...{ form: FORM, library: '', id, key: id },
    ...{ madeAt: Date.now(), triedAt: null, refusal: null },
  };
  const isNew = kind === 'add' || kind === 'match';
  // TypeScript cannot follow that a kind and its body stay together.
  return {
    ...made,
    about: isNew ? { ...about, titleId: id } : about,
    kind,
    body,
  } as Extract<Change, { kind: Each }>;
}

export const newKey = (): string => newId();

/** To be sent as something new: the last key was used up, or the server may have forgotten it. */
export const renewed = <Each extends Change>(change: Each, key: string): Each => ({
  ...change,
  key,
  triedAt: null,
  refusal: null,
});

/**
 * The server forgets a key after 30 days. It then cannot tell a change that it has from a new
 * one, so one that may have arrived is not sent again unasked. A day less, as clocks differ.
 */
const DAY = 24 * 60 * 60 * 1000;
const KEY_LIFETIME = 29 * DAY;

const known: Record<Kind, true> = {
  ...{ add: true, match: true, log: true, want: true },
  ...{ edit: true, delete: true, answer: true, undo: true },
};

/** `waiting` is sent by itself. The others need the owner. */
export function stateOf({ form, kind, refusal, triedAt }: Change) {
  if (form !== FORM || !Object.hasOwn(known, kind)) return 'unknown';
  if (refusal) return 'refused';
  if (triedAt === null) return 'waiting';
  const age = Date.now() - triedAt;
  // Tried in the future, the clock was wrong then or is now, and its age is not known.
  return age > KEY_LIFETIME || age < -DAY ? 'expired' : 'waiting';
}

/**
 * Whether it may be with the server, or is just being sent, so that it can no longer be altered
 * or taken out here, but only followed by another change.
 */
export const isUnderWay = (change: Change) =>
  change.triedAt !== null && stateOf(change) === 'waiting';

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

/** What the server made of a change, by which the changes after it can name it. */
export type Made = {
  /** The title that the change was about, as the changes after it name that. */
  of: string;
  titleId?: string | undefined;
  viewingId?: string | undefined;
  writeId: string | null;
  /** The stub as it left it. */
  stub?: { id: string; version: number } | undefined;
  /** Whether it wrote, so that the stub had the version before when it did. */
  isSaved: boolean;
};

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

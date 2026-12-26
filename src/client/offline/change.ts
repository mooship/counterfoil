import type { TitleKind } from '#domain/title.ts';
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

export const FORM = 1;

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

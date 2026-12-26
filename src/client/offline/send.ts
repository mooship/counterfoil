import { onlineManager, type QueryClient } from '@tanstack/react-query';
import { type Answer, api, ask, undecided } from '../server/api.ts';
import { checkedSession, sessionQuery } from '../server/queries.ts';
import { refreshLibrary } from '../server/write.ts';
import { type About, type Change, isUnderWay, type Made, type Refusal, stateOf } from './change.ts';
import { changeOf, newKey, renewed } from './make-change.ts';
import { patchLibrary } from './patch.ts';
import { amendHeld, attend, type Held, noting, ownerNow, tellTabs } from './queue.ts';
import { knowing, nextOf, settled, without } from './queue-order.ts';
import { REQUEST_PATIENCE, within } from './within.ts';

/** A form waits this long to say how it went. After that it says that the change is waiting. */
const FORM_PATIENCE = 8000;
/** Longer than another tab needs for one request. After that it is taken to be stuck. */
const LOCK_PATIENCE = REQUEST_PATIENCE + 5000;

type JsonOf<Route extends (...given: never[]) => Promise<{ json(): Promise<unknown> }>> = Awaited<
  ReturnType<Awaited<ReturnType<Route>>['json']>
>;
type Told = Answer<JsonOf<typeof api.viewings.$patch>>;
export type Reply = Extract<Told, { ok: true }>['value'];
type Refused = { code: string; message: string; current?: Reply['records'] };
export type Outcome = { ok: true; value: Reply } | { ok: false; error: Refused };

/** Each has one item, so its reply is told as those are that take no batch. */
async function request(change: Change): Promise<Outcome> {
  const header = { 'Idempotency-Key': change.key };
  const options = { init: { signal: within(REQUEST_PATIENCE) } };
  const { kind, body } = change;
  const answer = await {
    add: () => ask(api.titles.$post({ json: body as never, header }, options)),
    match: () => ask(api.titles['from-catalogues'].$post({ json: body as never, header }, options)),
    log: () => ask(api.viewings.$post({ json: body as never, header }, options)),
    want: () => ask(api.stubs.$patch({ json: body as never, header }, options)),
    edit: () => ask(api.viewings.$patch({ json: body as never, header }, options)),
    delete: () => ask(api.viewings.$delete({ json: body as never, header }, options)),
    answer: () => ask(api.suggestions.$patch({ json: body as never, header }, options)),
    undo: () => ask(api.changes.undo.$post({ json: body as never, header }, options)),
  }[kind]();
  if (!answer.ok) return { ok: false, error: answer.error as Refused };
  const { value } = answer as { value: Reply | { items: Reply[] } };
  const reply = 'items' in value ? value.items[0] : value;
  // Something else than this server answered, in its place.
  if (!isWhole(reply)) return { ok: false, error: { code: 'bad_answer', message: '' } };
  return { ok: true, value: reply };
}

const isWhole = (reply: Partial<Reply> | undefined): reply is Reply =>
  typeof reply?.outcome === 'string' &&
  Array.isArray(reply.records) &&
  (reply.writeId === null || typeof reply.writeId === 'string');

/** Nothing more can be sent for now. */
const stops = new Set(['unreachable', 'not_signed_in', 'too_many_attempts']);
/** The server turned it away before it looked at it, so it is as if it was never sent. */
const turnedAway = new Set(['not_signed_in', 'too_many_attempts']);

type Records = Reply['records'];
export const stubIn = ({ records = [] }: Partial<Reply>) =>
  records.find((each) => each.entity === 'stub')?.record;
export const titleIn = ({ records = [] }: { records?: Records }) =>
  records.find((each) => each.entity === 'title')?.record;
const viewingIn = ({ records = [] }: Partial<Reply>) =>
  records.find((each) => each.entity === 'viewing')?.record;

function madeBy(change: Change, reply: Reply): Made {
  const { writeId, outcome } = reply;
  const stub = stubIn(reply);
  return {
    of: change.about.titleId,
    titleId: titleIn(reply)?.id,
    viewingId: viewingIn(reply)?.id,
    writeId,
    ...(stub && { stub: { id: stub.id, version: stub.version } }),
    isSaved: outcome === 'saved',
  };
}

const aboutTitle = (title: NonNullable<ReturnType<typeof titleIn>>): About => ({
  titleId: title.id,
  name: title.name,
  kind: title.kind,
  year: title.year,
  endYear: title.endYear,
});

function refusalBy({ kind }: Change, outcome: Outcome): Refusal | null {
  if (!outcome.ok) {
    const { error } = outcome;
    const title = titleIn({ records: error.current ?? [] });
    return {
      code: error.code,
      message: error.message,
      ...(title && { title: aboutTitle(title) }),
    };
  }
  // Logged before without what is said of it here, which must not be dropped unseen.
  const { notSaved = [], outcome: what } = outcome.value;
  if (kind !== 'log' || what !== 'already_logged' || notSaved.length === 0) return null;
  const viewingId = viewingIn(outcome.value)?.id;
  return { code: 'already_logged', message: '', viewingId };
}

/** The answers that a form is waiting for. */
const awaited = new Map<string, Outcome | undefined>();

const replaced = (held: Held, id: string, change: (change: Change) => Change): Held => ({
  ...held,
  queue: held.queue.map((each) => (each.id === id ? change(each) : each)),
});

const tried =
  ({ triedAt }: Change) =>
  (change: Change): Change => ({ ...change, triedAt: change.triedAt ?? triedAt });

/**
 * Chooses what is sent next, and marks it as tried in the same step. Only what this returns is
 * sent, so nothing that was taken back or altered in the meantime is, and nothing of another
 * library or of a sign-in that has ended.
 */
async function take(library: string, passed: ReadonlySet<string>) {
  let taken: { change: Change; isFirst: boolean } | undefined;
  await amendHeld((held, isLate) => {
    // Only what was sent may count as tried, though the device may have others before it.
    if (isLate) return taken ? replaced(held, taken.change.id, tried(taken.change)) : held;
    taken = undefined;
    if (held.owner?.library !== library || held.owner.hasEnded) return held;
    const change = nextOf(
      held.queue.filter((each) => each.library === library),
      passed,
    );
    if (!change) return held;
    // The first time counts, as that is when the server may have begun to know the key.
    const first = { ...change, triedAt: change.triedAt ?? Date.now() };
    taken = { change: first, isFirst: change.triedAt === null };
    return replaced(held, change.id, tried(first));
  });
  return taken;
}

/** Notes what the server decided, in one step with what follows from it for the other changes. */
const decide = (change: Change, refusal: Refusal | null, made: Made | undefined) =>
  amendHeld((held) => {
    const { id } = change;
    if (!held.owner) return held;
    if (made && !refusal) {
      return { ...held, queue: settled(held.queue, id, made), made: noting(held, id, made) };
    }
    // Refused, it needs no undo, and there is nothing left to ask the owner about.
    const isUndone = held.queue.some(({ kind, body }) => kind === 'undo' && body.writeId === id);
    if (isUndone) return { ...held, queue: without(held.queue, id) };
    return replaced(held, id, (each) => ({ ...each, refusal }));
  });

/**
 * Sends what waits, in order. Every step is on the device before the next is taken, so wherever
 * this is cut off, the same change is sent again with the same key, and is done once.
 */
async function sendAll(client: QueryClient): Promise<void> {
  const owner = await checkedSession(client);
  if (!owner) return;
  const passed = new Set<string>();
  let hasDecided = false;

  while (onlineManager.isOnline() && client.getQueryData(sessionQuery.queryKey) === 'in') {
    const taken = await take(owner.library, passed);
    if (!taken) break;
    const { change, isFirst } = taken;
    const { id } = change;
    tellTabs();
    // Whatever goes wrong with one, the rest are not held up by it.
    const outcome = await request(change).catch(
      (): Outcome => ({ ok: false, error: { code: 'bad_answer', message: '' } }),
    );
    const code = outcome.ok ? '' : outcome.error.code;
    if (stops.has(code)) {
      if (turnedAway.has(code) && isFirst) {
        const { triedAt } = change;
        // Takes back its own mark only, as another tab may have sent it since.
        await amendHeld((held) =>
          replaced(held, id, (each) =>
            each.triedAt === triedAt ? { ...each, triedAt: null } : each,
          ),
        );
        tellTabs();
      }
      break;
    }
    if (undecided.has(code)) {
      passed.add(id);
      continue;
    }
    hasDecided = true;
    const isAwaited = awaited.has(id);
    if (isAwaited) awaited.set(id, outcome);
    const refusal = isAwaited && outcome.ok ? null : refusalBy(change, outcome);
    // Shown at once, as the connection may be gone before the library is read again.
    if (outcome.ok) patchLibrary(client, change, outcome.value);
    await decide(change, refusal, outcome.ok ? madeBy(change, outcome.value) : undefined);
    tellTabs(outcome.ok);
  }
  if (hasDecided) await refreshLibrary(client);
}

/** One tab at a time. Where there are no locks, the keys still have each change done once. */
async function alone(work: () => Promise<void>): Promise<void> {
  let hasBegun = false;
  const begin = () => {
    hasBegun = true;
    return work();
  };
  if (!navigator.locks) return begin();
  try {
    await navigator.locks.request('counterfoil-changes', { signal: within(LOCK_PATIENCE) }, begin);
  } catch (error) {
    if (hasBegun) throw error;
    // Held by a tab that no longer runs.
    await begin();
  }
}

let running: Promise<void> | undefined;
let next: Promise<void> | undefined;

/** Sends what waits, and is done when nothing more can be. Asked twice, it does not run twice. */
export function flush(client: QueryClient): Promise<void> {
  if (!running) {
    running = alone(() => sendAll(client))
      .catch(() => {})
      .finally(() => {
        running = undefined;
      });
    return running;
  }
  // What was put into the queue as the last one ended would else be missed.
  next ??= running.then(() => {
    next = undefined;
    return flush(client);
  });
  return next;
}

/** What became of changes that a form made: of all of them, or up to the first that was refused. */
export type Submitted =
  | { state: 'done'; replies: Reply[] }
  | { state: 'refused'; error: Refused; replies: Reply[] }
  /** They are in the queue, and are sent when they can be. */
  | { state: 'waiting' };

/** The sign-in that something is being done under, for `submit` to be asked with. */
export const signedInAs = (): string | undefined => ownerNow()?.passkeyId;

/**
 * Puts changes into the queue, whole, before any of it is sent, and waits a while for the answers.
 * What is refused leaves the queue again, as the form still has it to be put right.
 *
 * Nothing is queued once the owner has signed out, or in to something else, since `from`, which
 * a form that has to wait for something first takes before that.
 */
export async function submit(
  client: QueryClient,
  changes: readonly Change[],
  from: string | undefined = signedInAs(),
): Promise<Submitted> {
  const ids = changes.map(({ id }) => id);
  const release = attend(ids);
  for (const id of ids) awaited.set(id, undefined);
  /** Whose they are, once they are in the queue. */
  let library: string | undefined;
  try {
    await amendHeld((held, isLate) => {
      if (isLate && library === undefined) return held;
      const { owner } = held;
      const isSame = owner !== null && owner.passkeyId === from;
      if (library === undefined && (!isSame || owner.hasEnded)) return held;
      // The device may know the passkey by an older one, which the page could not read before.
      const its = isSame ? owner.library : (library as string);
      library = its;
      const isThere = (id: string) =>
        held.queue.some((each) => each.id === id) || held.made.some(([each]) => each === id);
      const added = changes
        .filter(({ id }) => !isThere(id))
        // A page may still name what was made while it was open by the change that made it.
        .map((change) => held.made.reduce((now, [id, made]) => knowing(now, id, made), change))
        .map((change) => ({ ...change, library: its }));
      return { ...held, queue: [...held.queue, ...added] };
    });
    if (library === undefined) {
      return { state: 'refused', error: { code: 'not_signed_in', message: '' }, replies: [] };
    }
    tellTabs();
    // Asked once there is something to lose, which is when a browser is likely to agree.
    void navigator.storage?.persist?.().catch(() => {});
    await Promise.race([
      flush(client),
      new Promise((done) => setTimeout(done, onlineManager.isOnline() ? FORM_PATIENCE : 0)),
    ]);
    const outcomes = ids.map((id) => awaited.get(id));
    const replies = outcomes.flatMap((outcome) => (outcome?.ok ? [outcome.value] : []));
    const at = outcomes.findIndex((outcome) => outcome && !outcome.ok);
    const refused = outcomes[at];
    if (refused && !refused.ok) {
      await amendHeld((held) => ({ ...held, queue: without(held.queue, ids[at] as string) }));
      tellTabs();
      return { state: 'refused', error: refused.error, replies };
    }
    return replies.length === ids.length ? { state: 'done', replies } : { state: 'waiting' };
  } finally {
    for (const id of ids) awaited.delete(id);
    release();
  }
}

/** For a write whose title is not known here. */
const unnamed: About = { titleId: '', name: '', kind: 'film', year: null, endYear: null };

/**
 * Takes back a write, or a change that may not have become one yet. What is only on this device
 * is dropped, with all that relies on it. What may have arrived is undone after it. Also lets go
 * of what is never to be sent again.
 */
export async function undo(
  client: QueryClient,
  id: string,
  about: About = unnamed,
): Promise<Submitted> {
  let isOver = false;
  let of = about;
  let writeId = id;
  let isOurs = false;
  let back: Change | undefined;
  await amendHeld((held, isLate) => {
    const change = held.queue.find((each) => each.id === id);
    const made = held.made.find(([each]) => each === id)?.[1];
    if (isLate) {
      if (!isOver) return held;
      const isSent = change ? isUnderWay(change) && change.kind !== 'undo' : made?.writeId;
      const rest = without(held.queue, id);
      const library = change?.library ?? held.owner?.library;
      if (!isSent || !isOurs || library === undefined) return { ...held, queue: rest };
      // Another tab had sent what was taken back here, so that is undone after it.
      if (back && held.queue.some((each) => each.id === back?.id)) return held;
      back ??= { ...changeOf('undo', of, { writeId: made?.writeId ?? id }), library };
      const kept = held.queue.filter((each) => each === change || rest.includes(each));
      return { ...held, queue: [...kept, back] };
    }
    of = change?.about ?? about;
    writeId = made?.writeId ?? id;
    isOurs = !change || change.library === held.owner?.library;
    // An undo is itself let go of, as there is nothing to undo of it.
    const isToGo = change && !(isOurs && isUnderWay(change) && change.kind !== 'undo');
    // It wrote nothing, so there is nothing to take back.
    isOver = isToGo || (!change && made?.writeId === null);
    return isToGo ? { ...held, queue: without(held.queue, id) } : held;
  });
  if (!isOver) return submit(client, [changeOf('undo', of, { writeId })]);
  tellTabs();
  return { state: 'done', replies: [] };
}

/**
 * Puts a change right that is not on its way: refused, too old, or not sent yet. Returns whether
 * it could, as by then it may have been sent, and only another change can put that right.
 */
export async function correct(
  client: QueryClient,
  id: string,
  change: (change: Change) => Change,
): Promise<boolean> {
  const key = newKey();
  let isDone = false;
  await amendHeld((held, isLate) => {
    if (isLate && !isDone) return held;
    const now = held.queue.find((each) => each.id === id);
    isDone =
      now !== undefined &&
      (isDone || (now.library === held.owner?.library && !isUnderWay(now))) &&
      stateOf(now) !== 'unknown';
    if (!isDone) return held;
    return replaced(held, id, (each) =>
      // Sent by another tab before this could be done there, it keeps its key, or both would be
      // done. If the server has it already, it says that the key is taken, and the owner is asked.
      each.triedAt === null || (isLate && isUnderWay(each))
        ? { ...change(each), refusal: null }
        : renewed(change(each), key),
    );
  });
  if (!isDone) return false;
  tellTabs();
  await flush(client);
  return true;
}

/** The title that was to be added is in the library already, so what relied on it is about that. */
export async function takeExisting(client: QueryClient, id: string, title: About): Promise<void> {
  const made: Made = { of: id, titleId: title.titleId, writeId: null, isSaved: false };
  await amendHeld((held) => {
    if (!held.queue.some((each) => each.id === id && each.refusal)) return held;
    const queue = settled(held.queue, id, made).map((change) =>
      change.about.titleId === title.titleId ? { ...change, about: title } : change,
    );
    return { ...held, queue, made: noting(held, id, made) };
  });
  tellTabs();
  await flush(client);
}

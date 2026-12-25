import { onlineManager, type QueryClient } from '@tanstack/react-query';
import { type Answer, api, ask } from '../server/api.ts';
import { sessionQuery } from '../server/queries.ts';
import { refreshLibrary } from '../server/write.ts';
import {
  type About,
  type Change,
  changeOf,
  isOnlyHere,
  knowing,
  type Made,
  nextOf,
  type Refusal,
  renewed,
  settled,
  without,
} from './change.ts';
import { amendQueue, attend, madeNow, noteMade, readQueue, tellTabs } from './queue.ts';
import { isReady } from './start.ts';

/** One request may take this long. After that it is taken to be lost, and sent again later. */
const REQUEST_PATIENCE = 30_000;
/** A form waits this long to say how it went. After that it says that the change is waiting. */
const FORM_PATIENCE = 8000;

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
  const options = { init: { signal: AbortSignal.timeout(REQUEST_PATIENCE) } };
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
  if (!reply) return { ok: false, error: { code: 'bad_answer', message: '' } };
  return { ok: true, value: reply };
}

/** Nothing more can be sent for now. */
const stops = new Set(['unreachable', 'not_signed_in', 'too_many_attempts']);
/** These say nothing of the change itself, which is sent again another time. */
const undecided = new Set(['internal', 'bad_answer', 'misconfigured', 'wrong_origin']);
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
  const { writeId = null, outcome } = reply as Partial<Reply>;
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

const replaced = (id: string, change: (change: Change) => Change) => (queue: readonly Change[]) =>
  queue.map((each) => (each.id === id ? change(each) : each));

/**
 * Sends what waits, in order. Every step is on the device before the next is taken, so wherever
 * this is cut off, the same change is sent again with the same key, and is done once.
 */
async function sendAll(client: QueryClient): Promise<void> {
  const passed = new Set<string>();
  const news: [string, Made][] = [];
  let hasDecided = false;

  while (onlineManager.isOnline() && client.getQueryData(sessionQuery.queryKey) === 'in') {
    if (!(await isReady(client))) break;
    const change = nextOf(await readQueue(), passed);
    if (!change) break;
    const { id, triedAt } = change;
    await amendQueue(replaced(id, (each) => ({ ...each, triedAt: triedAt ?? Date.now() })));
    const outcome = await request(change);
    const code = outcome.ok ? '' : outcome.error.code;
    // Signed out meanwhile, and there is no queue to put anything back into.
    if (stops.has(code)) {
      if (turnedAway.has(code)) await amendQueue(replaced(id, (each) => ({ ...each, triedAt })));
      break;
    }
    if (undecided.has(code)) {
      passed.add(id);
      continue;
    }
    hasDecided = true;
    if (awaited.has(id)) awaited.set(id, outcome);
    const refusal = awaited.has(id) && outcome.ok ? null : refusalBy(change, outcome);
    if (refusal || !outcome.ok) {
      await amendQueue((queue) =>
        // Refused, it needs no undo, and there is nothing left to ask the owner about.
        queue.some(({ kind, body }) => kind === 'undo' && body.writeId === id)
          ? without(queue, id)
          : replaced(id, (each) => ({ ...each, refusal }))(queue),
      );
      continue;
    }
    const made = madeBy(change, outcome.value);
    noteMade([[id, made]]);
    news.push([id, made]);
    await amendQueue((queue) => settled(queue, id, made));
  }
  if (!hasDecided) return;
  tellTabs(news);
  await refreshLibrary(client);
}

/** One tab at a time. Where there are no locks, the keys still have each change done once. */
const alone = (work: () => Promise<void>): Promise<void> =>
  navigator.locks ? navigator.locks.request('counterfoil-changes', work) : work();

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

/**
 * Puts changes into the queue, whole, before any of it is sent, and waits a while for the answers.
 * What is refused leaves the queue again, as the form still has it to be put right.
 */
export async function submit(client: QueryClient, changes: readonly Change[]): Promise<Submitted> {
  const ids = changes.map(({ id }) => id);
  const release = attend(ids);
  for (const id of ids) awaited.set(id, undefined);
  try {
    // A page may still name what was made while it was open by the change that made it.
    const known = changes.map((change) =>
      [...madeNow()].reduce((last, [id, made]) => knowing(last, id, made), change),
    );
    await amendQueue((queue) => [...queue, ...known]);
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
      await amendQueue((queue) => without(queue, ids[at] as string));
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
 * is dropped, with all that relies on it. What may have arrived is undone after it.
 */
export async function undo(
  client: QueryClient,
  id: string,
  about: About = unnamed,
): Promise<Submitted> {
  const change = (await readQueue()).find((each) => each.id === id);
  if (change && isOnlyHere(change)) {
    let isGone = false;
    await amendQueue((queue) => {
      // Read anew, as another tab may just have sent it.
      const now = queue.find((each) => each.id === id);
      isGone = now !== undefined && isOnlyHere(now);
      return isGone ? without(queue, id) : queue;
    });
    if (isGone) {
      tellTabs();
      return { state: 'done', replies: [] };
    }
  }
  const made = change ? undefined : madeNow().get(id);
  if (made?.writeId === null) return { state: 'done', replies: [] };
  return submit(client, [
    changeOf('undo', change?.about ?? about, { writeId: made?.writeId ?? id }),
  ]);
}

/** Lets go of a change that is never to be sent again, and of all that relies on it. */
export async function drop(id: string): Promise<void> {
  await amendQueue((queue) => without(queue, id));
  tellTabs();
}

/** Puts another change in the place of one that was refused, or has waited too long. */
export async function correct(
  client: QueryClient,
  id: string,
  change: (change: Change) => Change,
): Promise<void> {
  await amendQueue(replaced(id, (each) => renewed(change(each))));
  tellTabs();
  await flush(client);
}

/** The title that was to be added is in the library already, so what relied on it is about that. */
export async function takeExisting(client: QueryClient, id: string, title: About): Promise<void> {
  await amendQueue((queue) =>
    settled(queue, id, { of: id, titleId: title.titleId, writeId: null, isSaved: false }).map(
      (change) => (change.about.titleId === title.titleId ? { ...change, about: title } : change),
    ),
  );
  tellTabs();
  await flush(client);
}

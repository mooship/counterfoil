import { onlineManager } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { App } from '../app.tsx';
import '../design/global.css.ts';
import { createAppRouter } from '../frame/routes.tsx';
import { createQueryClient, type ListedStub, type TitleEntry } from '../server/queries.ts';
import { announceSignOut } from '../server/sign-out-channel.ts';
import { type Bodies, type Change, changeOf, type Kind } from './change.ts';
import { amend, read, readAll, writeAll } from './device.ts';
import { KEPT_FORM } from './kept-library.ts';
import type { Owner } from './owner.ts';
import { amendQueue } from './queue.ts';

const id = (end: number) => `01a2a558-f400-7001-8000-${String(end).padStart(12, '0')}`;
const at = '2026-12-20T18:30:00.000Z';

function entry(end: number, name: string, version = 3) {
  const title = { id: id(end), kind: 'film', name, year: 2011, endYear: null, genres: [] };
  return {
    title: { ...title, originalName: null, alternativeNames: [], hasImage: false },
    stub: {
      ...{ id: id(end + 100), titleId: id(end), status: 'watched', rating: null, reaction: null },
      ...{ whereWatched: null, colour: null, tags: [], version, createdAt: at, updatedAt: at },
    },
    viewings: [
      {
        ...{ id: id(end + 200), stubId: id(end + 100), createdAt: at, updatedAt: at },
        ...{ watchedOn: '2026-12-01', datePrecision: 'day', seasonNumber: null },
        ...{ completed: true, rating: 6 as number | null, reaction: null },
      },
    ],
    ...{ suggestions: [], seasons: [], credits: [] },
  };
}
type Entry = ReturnType<typeof entry>;
type Sent = { request: string; key: string | null; body: Record<string, unknown> };

/** A server with one owner, whose passkey is `phone`. */
function serve(over: Partial<ReturnType<typeof world>> = {}) {
  const state = { ...world(), ...over };
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    if (state.isDown) throw new TypeError('Failed to fetch');
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (path === '/api/sign-out') return new Response(null, { status: 204 });
    if (!state.passkey) return refusal('not_signed_in', 401);
    if (path === '/api/sessions') {
      const session = { id: 'here', isCurrent: true, createdAt: at, lastUsedAt: at };
      return Response.json({ sessions: [{ ...session, passkeyId: state.passkey }] });
    }
    if (path === '/api/passkeys') {
      const named = (each: string) => ({ id: each, name: each, createdAt: at, lastUsedAt: at });
      return Response.json({ passkeys: state.passkeys.map(named) });
    }
    if (path === '/api/preferences') return Response.json({ timeZone: 'UTC' });
    if (path === '/api/stubs/search') {
      const items = state.entries.map(({ title, stub }) => ({ title, stub, lastWatchedOn: null }));
      return Response.json({ items, next: null });
    }
    if (method === 'GET') {
      const found = state.entries.find(({ title }) => path === `/api/titles/${title.id}`);
      return found ? Response.json(found) : refusal('title_not_found', 404);
    }
    const key = new Headers(init?.headers).get('Idempotency-Key');
    const one = { request: `${method} ${path}`, key, body };
    state.sent.push(one);
    return (await state.write(one, state.sent.length)) ?? saved(one);
  });
  return state;
}

const world = () => ({
  isDown: false,
  passkey: 'phone' as string | null,
  passkeys: ['phone'],
  entries: [entry(1, 'The Lamp Room')] as Entry[],
  sent: [] as Sent[],
  write: (() => undefined) as (
    sent: Sent,
    count: number,
  ) => Response | Promise<Response> | undefined,
});

const refusal = (code: string, status = 409, current: object[] = []) =>
  Response.json({ error: { code, message: 'No.', current } }, { status });

/** As the server answers what it has done. */
function saved({ request }: Sent) {
  const records = [
    { entity: 'title', record: { ...entry(50, 'Made').title } },
    { entity: 'viewing', record: { id: id(300) } },
    { entity: 'stub', record: { ...entry(1, '').stub, version: 4 } },
  ];
  const reply = { ok: true, outcome: 'saved', notSaved: [], wasUndone: false, writeId: id(900) };
  const isBatch = /viewings|stubs|suggestions/.test(request) && request !== 'PATCH /api/viewings';
  return Response.json(isBatch ? { items: [{ ...reply, records }] } : { ...reply, records });
}

async function open(address = '/') {
  const history = createMemoryHistory({ initialEntries: [address] });
  const queryClient = createQueryClient();
  const screen = await render(
    <App router={createAppRouter({ history })} queryClient={queryClient} />,
  );
  return { screen, history, queryClient };
}
type Screen = Awaited<ReturnType<typeof open>>['screen'];

const queued = () => read<Change[]>('changes', 'queue').then((all) => all ?? []);
function returnToApp(): void {
  dispatchEvent(new Event('focus'));
}
const button = (screen: Screen, name: string | RegExp) =>
  screen.getByRole('button', { name, exact: typeof name === 'string' });

const lamp = {
  titleId: id(1),
  name: 'The Lamp Room',
  kind: 'film',
  year: 2011,
  endYear: null,
} as const;

/** Puts a change where an earlier visit would have left it. */
async function left<Each extends Kind>(
  kind: Each,
  body: Bodies[Each],
  over: Partial<Change> = {},
  about: typeof lamp | (Omit<typeof lamp, 'name'> & { name: string }) = lamp,
) {
  const change = { ...changeOf(kind, about, body), ...over } as Change;
  await amend<Change[]>('changes', 'queue', (all) => [...(all ?? []), change]);
  return change;
}
const viewing = { viewings: [{ titleId: id(1) }] };
const edit = { viewingId: id(201), seen: { id: id(101), version: 3 }, rating: 9 };

/** Opens the app once, so that the library is on the device, and closes it. */
async function visit() {
  const { screen } = await open();
  await expect.element(screen.getByText('The Lamp Room')).toBeVisible();
  await expect.poll(async () => (await readAll('library')).length).toBeGreaterThan(0);
  await expect.poll(() => read<Owner>('changes', 'owner')).toBeDefined();
  await cleanup();
}

/** As the browser says it, also to an app that is only then opened. */
function goOffline() {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  onlineManager.setOnline(false);
}
function comeBack() {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  dispatchEvent(new Event('online'));
}

beforeEach(() => page.viewport(430, 900));

afterEach(async () => {
  await cleanup();
  onlineManager.setOnline(true);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('the library is shown at once from the device, and then refreshed', async () => {
  const server = serve();
  await visit();
  let answer = () => {};
  const asked = new Promise<void>((resolve) => {
    answer = resolve;
  });
  const fetchNow = globalThis.fetch;
  vi.stubGlobal('fetch', async (...given: Parameters<typeof fetch>) => {
    await asked;
    return fetchNow(...given);
  });
  server.entries = [entry(1, 'The Lamp Room'), entry(2, 'Silt')];

  const { screen } = await open();

  await expect.element(screen.getByText('The Lamp Room')).toBeVisible();
  expect(screen.getByText('Silt').elements()).toEqual([]);
  answer();
  await expect.element(screen.getByText('Silt')).toBeVisible();
});

test('without a connection the library is there, can be searched, and its titles opened', async () => {
  const server = serve();
  await visit();
  server.isDown = true;

  const { screen } = await open();

  await expect.element(screen.getByText('The Lamp Room')).toBeVisible();
  await screen.getByRole('searchbox').fill('lamp');
  await expect.element(screen.getByRole('link', { name: 'The Lamp Room' })).toBeVisible();
});

test('a title that was opened by its address alone opens again without a connection', async () => {
  const server = serve();
  const { screen: first } = await open(`/titles/${id(1)}`);
  await expect.element(first.getByRole('region', { name: 'Viewings' })).toBeVisible();
  await expect.poll(async () => (await readAll('library')).length).toBeGreaterThan(0);
  await expect.poll(() => read<Owner>('changes', 'owner')).toBeDefined();
  await cleanup();
  server.isDown = true;

  const { screen } = await open(`/titles/${id(1)}`);

  await expect.element(screen.getByRole('region', { name: 'Viewings' })).toBeVisible();
});

test('nothing that was searched for, and no passkey or session, is kept on the device', async () => {
  serve();
  const { screen, queryClient } = await open('/settings/passkeys');
  await expect.element(screen.getByRole('heading', { name: 'phone' })).toBeVisible();
  await screen.getByRole('link', { name: 'Stubs', exact: true }).click();
  await screen.getByRole('searchbox').fill('a private word');
  await expect
    .poll(() => queryClient.getQueryCache().findAll({ queryKey: ['stubs', 'search'] }).length)
    .toBeGreaterThan(0);
  await expect.poll(async () => (await readAll('library')).length).toBeGreaterThan(0);
  // Longer than it waits before it writes.
  await expect.poll(() => queryClient.isFetching()).toBe(0);
  await new Promise((done) => setTimeout(done, 400));

  const kept = (await readAll<{ key: unknown[] }>('library')).map(({ key }) => key[0]);
  expect(new Set(kept)).toEqual(new Set(['stubs']));
  expect(JSON.stringify(await readAll('library'))).not.toContain('private word');
});

test('a library that an older build kept is not given to a screen, but the queue is still sent', async () => {
  const server = serve();
  await visit();
  const old = { form: KEPT_FORM - 1, key: ['stubs'], data: { pages: 'of another shape' } };
  await writeAll('library', [['["stubs"]', old]]);
  const change = await left('log', viewing);

  const { screen } = await open();

  await expect.element(screen.getByText('The Lamp Room')).toBeVisible();
  await expect.poll(() => server.sent).toHaveLength(1);
  expect(server.sent[0]?.key).toBe(change.key);
});

/**
 * If one of these no longer compiles, what the server answers has changed shape. Raise
 * `KEPT_FORM`, so that no screen is given what an older build kept, and then put it right here.
 */
test('the shape of what is kept is that of its number', () => {
  type Is<One, Other> = [One, Other] extends [Other, One] ? true : false;
  type ListedKeys = 'title' | 'stub' | 'lastWatchedOn' | 'lastWatchedPrecision';
  type EntryKeys = 'title' | 'stub' | 'viewings' | 'suggestions' | 'seasons' | 'credits';
  const listed: Is<keyof ListedStub, ListedKeys> = true;
  const whole: Is<keyof TitleEntry, EntryKeys> = true;
  expect([KEPT_FORM, listed, whole]).toEqual([1, true, true]);
});

test('a session that ended while the app was closed shows nothing the next time', async () => {
  const server = serve();
  await visit();
  await left('log', viewing);
  server.passkey = null;

  const { screen } = await open();
  // What is on the device is seen for no longer than the server takes to say so.
  await expect.element(button(screen, 'Sign in')).toBeVisible();
  await expect.poll(async () => (await read<Owner>('changes', 'owner'))?.hasEnded).toBe(true);
  await cleanup();
  const next = await open();
  await expect.element(button(next.screen, 'Sign in')).toBeVisible();

  expect(next.screen.getByText('The Lamp Room').elements()).toEqual([]);
  expect(await queued()).toHaveLength(1);
  expect(server.sent).toEqual([]);
  // Clearing the device would lose it, which is said first.
  await button(next.screen, 'Clear this device').click();
  await expect
    .element(next.screen.getByRole('alert'))
    .toHaveTextContent('1 change on this device was not sent yet, and would be lost.');
  expect(await queued()).toHaveLength(1);
  await button(next.screen, 'Clear it anyway').click();
  await expect.poll(queued).toEqual([]);
  expect(await readAll('library')).toEqual([]);
});

/** When what waits is sent. */
const returns: [string, () => void][] = [
  ['launch', () => undefined],
  ['focus', returnToApp],
  ['reconnect', () => void dispatchEvent(new Event('online'))],
];

test.for(returns)(
  'what waits is sent on %s, with the key it was made with',
  async ([when, happens]) => {
    const server = serve();
    const { screen } = when === 'launch' ? { screen: undefined } : await open();
    if (screen) await expect.element(screen.getByText('The Lamp Room')).toBeVisible();
    const change = await left('log', viewing);

    if (when === 'launch') await open();
    happens();

    await expect.poll(queued).toEqual([]);
    expect(server.sent).toEqual([
      { request: 'POST /api/viewings', key: change.key, body: viewing },
    ]);
  },
);

test('launch, focus and reconnecting at once send it once', async () => {
  const server = serve();
  await left('log', viewing);
  await open();
  for (const name of ['focus', 'online', 'pageshow', 'focus']) dispatchEvent(new Event(name));

  await expect.poll(queued).toEqual([]);
  await expect.poll(() => server.sent).toHaveLength(1);
});

test('a title typed offline and its viewing arrive in order, the one named in the other', async () => {
  const server = serve();
  await visit();
  goOffline();
  const { screen } = await open('/add');
  const dialog = screen.getByRole('dialog');
  await expect.element(dialog.getByRole('textbox', { name: 'Title' })).toHaveFocus();
  await userEvent.keyboard('Tide Table');
  await dialog.getByRole('button', { name: /by hand/ }).click();
  await dialog.getByRole('button', { name: 'Log viewing' }).click();
  await expect.element(screen.getByText('2 changes are waiting to be sent.')).toBeVisible();
  expect(server.sent).toEqual([]);

  comeBack();

  await expect.poll(queued).toEqual([]);
  expect(server.sent.map(({ request }) => request)).toEqual([
    'POST /api/titles',
    'POST /api/viewings',
  ]);
  expect(server.sent[0]?.body).toEqual({ kind: 'film', name: 'Tide Table' });
  expect(server.sent[1]?.body).toMatchObject({ viewings: [{ titleId: id(50) }] });
});

test('a title typed offline is found by the form, and can be logged again', async () => {
  serve();
  await visit();
  goOffline();
  const title = changeOf(
    'add',
    { ...lamp, name: 'Tide Table' },
    { kind: 'film', name: 'Tide Table' },
  );
  await amendQueue(() => [title]);
  const { screen } = await open('/add');
  const dialog = screen.getByRole('dialog');
  await expect.element(dialog.getByRole('textbox', { name: 'Title' })).toHaveFocus();

  await userEvent.keyboard('tide');
  await dialog.getByRole('button', { name: 'Tide Table', exact: true }).click();
  await dialog.getByRole('button', { name: 'Log viewing' }).click();

  await expect.element(screen.getByText('2 changes are waiting to be sent.')).toBeVisible();
  expect((await queued())[1]?.body).toMatchObject({ viewings: [{ titleId: title.id }] });
});

test('what waits is marked on the list, and listed on a page of its own', async () => {
  const server = serve();
  await visit();
  await left('log', viewing);
  server.isDown = true;
  const { screen } = await open();
  await expect.element(screen.getByText('Watched, change not sent yet')).toBeVisible();

  await screen.getByRole('link', { name: 'See what waits' }).click();

  await expect.element(screen.getByRole('heading', { name: 'Not saved yet' })).toHaveFocus();
  await expect.element(screen.getByText('Log a viewing')).toBeVisible();
  expect((await axe.run(document.body)).violations).toEqual([]);
  await button(screen, 'Send now').click();
  await expect.element(screen.getByRole('alert').filter({ hasText: /reached/ })).toBeVisible();
  server.isDown = false;
  await button(screen, 'Send now').click();
  await expect.element(screen.getByText(/Nothing is waiting/)).toBeVisible();
});

test('a conflict shows both versions, and mine is sent over the one that was shown', async () => {
  const server = serve({
    write: (_, count) => (count === 1 ? refusal('conflict') : undefined),
    entries: [entry(1, 'The Lamp Room', 7)],
  });
  const change = await left('edit', edit);
  const { screen } = await open('/waiting');
  await expect.element(screen.getByText('1 change needs you.')).toBeVisible();
  await expect.element(screen.getByText('Rated 9 out of 10')).toBeVisible();
  await expect.element(screen.getByText('Rated 6 out of 10')).toBeVisible();
  expect((await axe.run(document.body)).violations).toEqual([]);

  await button(screen, 'Keep mine').click();

  await expect.element(screen.getByText(/Nothing is waiting/)).toBeVisible();
  expect(server.sent[1]?.body).toEqual({ ...edit, seen: { id: id(101), version: 7 } });
  expect(server.sent[1]?.key).not.toBe(change.key);
});

test('a conflict can be left as the library has it, which sends nothing more', async () => {
  const server = serve({ write: () => refusal('conflict') });
  await left('edit', edit);
  const { screen } = await open('/waiting');

  await button(screen, 'Keep what is in the library').click();

  await expect.element(screen.getByText(/Nothing is waiting/)).toBeVisible();
  expect(server.sent).toHaveLength(1);
});

test('a viewing that was there already keeps what was said of it, for the owner to choose', async () => {
  const already = {
    ...{ ok: true, outcome: 'already_logged', notSaved: ['rating'], writeId: null },
    records: [{ entity: 'viewing', record: { id: id(201) } }],
  };
  const server = serve({
    write: (_, count) => (count === 1 ? Response.json({ items: [already] }) : undefined),
  });
  await left('log', { viewings: [{ titleId: id(1), rating: 9 }] });
  const { screen } = await open('/waiting');

  await button(screen, 'Keep mine').click();

  await expect.element(screen.getByText(/Nothing is waiting/)).toBeVisible();
  expect(server.sent[1]).toMatchObject({ request: 'PATCH /api/viewings', body: edit });
});

test('what is refused does not block the rest, and can be corrected', async () => {
  const server = serve({
    entries: [entry(1, 'The Lamp Room'), entry(2, 'Silt')],
    write: (_, count) => (count === 1 ? refusal('date_in_future', 422) : undefined),
  });
  const day = { watchedOn: '2026-12-05', datePrecision: 'day' } as const;
  await left('log', { viewings: [{ titleId: id(1), ...day }] });
  await left('log', { viewings: [{ titleId: id(2) }] }, {}, { ...lamp, titleId: id(2) as never });
  const { screen } = await open('/waiting');
  await expect.element(screen.getByText(/That day has not come yet/)).toBeVisible();
  expect(server.sent).toHaveLength(2);
  expect(await queued()).toHaveLength(1);

  await button(screen, 'Change the viewing of The Lamp Room').click();
  const dialog = screen.getByRole('dialog');
  await dialog.getByLabelText('Date watched').fill('2026-12-04');
  await dialog.getByRole('button', { name: 'Save changes' }).click();

  await expect.element(screen.getByText(/Nothing is waiting/)).toBeVisible();
  expect(server.sent[2]?.body).toMatchObject({ viewings: [{ watchedOn: '2026-12-04' }] });
  expect(server.sent[2]?.key).not.toBe(server.sent[0]?.key);
});

test('a title that the library has by now takes the viewing, if the owner says so', async () => {
  const there = { entity: 'title', record: entry(1, 'Tide Table').title };
  const server = serve({
    write: (_, count) => (count === 1 ? refusal('title_exists', 409, [there]) : undefined),
  });
  const title = await left('add', { kind: 'film', name: 'Tide Table' });
  await left(
    'log',
    { viewings: [{ titleId: title.id }] },
    {},
    {
      ...lamp,
      titleId: title.id as never,
    },
  );
  const { screen } = await open('/waiting');
  await expect.element(screen.getByText(/Waits for another change/)).toBeVisible();

  await button(screen, 'Use the one in your library').click();

  await expect.element(screen.getByText(/Nothing is waiting/)).toBeVisible();
  expect(server.sent[1]?.body).toEqual(viewing);
});

test('removing a change says what goes with it, and sends nothing', async () => {
  const server = serve({ write: () => refusal('title_exists') });
  const title = await left('add', { kind: 'film', name: 'Tide Table' });
  await left(
    'log',
    { viewings: [{ titleId: title.id }] },
    {},
    {
      ...lamp,
      titleId: title.id as never,
    },
  );
  const { screen } = await open('/waiting');
  await button(screen, /^Remove: Add this title/).click();
  const dialog = screen.getByRole('dialog');
  await expect.element(dialog.getByText(/1 other change relies on it/)).toBeVisible();

  await dialog.getByRole('button', { name: 'Remove' }).click();

  await expect.element(screen.getByText(/Nothing is waiting/)).toBeVisible();
  expect(await queued()).toEqual([]);
  expect(server.sent).toHaveLength(1);
});

test('what was tried before the server forgets keys is not sent again unasked', async () => {
  const server = serve();
  const change = await left('log', viewing, { triedAt: Date.now() - 40 * 24 * 60 * 60 * 1000 });
  const { screen } = await open('/waiting');
  await expect.element(screen.getByText(/more than four weeks ago/)).toBeVisible();
  expect(server.sent).toEqual([]);

  await button(screen, 'Send again').click();

  await expect.element(screen.getByText(/Nothing is waiting/)).toBeVisible();
  expect(server.sent).toHaveLength(1);
  expect(server.sent[0]?.key).not.toBe(change.key);
});

test('what a newer build left is kept and shown, and not sent', async () => {
  const server = serve();
  await left('log', viewing, { form: 2 });
  const { screen } = await open('/waiting');

  await expect.element(screen.getByText(/A newer version of the app made this/)).toBeVisible();
  expect(server.sent).toEqual([]);
  expect(await queued()).toHaveLength(1);
});

test('changes to one library are never sent to another at the same address', async () => {
  const server = serve();
  await visit();
  await left('log', viewing);
  Object.assign(server, { passkey: 'other', passkeys: ['other'], entries: [entry(9, 'Silt')] });

  const { screen } = await open();

  await expect.element(screen.getByText('Silt')).toBeVisible();
  await expect.element(screen.getByText('The Lamp Room')).not.toBeInTheDocument();
  await screen.getByRole('link', { name: 'See what waits' }).click();
  await expect.element(screen.getByText(/made for another library/)).toBeVisible();
  expect(button(screen, 'Send again').elements()).toEqual([]);
  expect(server.sent).toEqual([]);
});

test('another passkey of the same owner sends what waits', async () => {
  const server = serve();
  await visit();
  await left('log', viewing);
  Object.assign(server, { passkey: 'laptop', passkeys: ['phone', 'laptop'] });

  await open();

  await expect.poll(() => server.sent).toHaveLength(1);
});

test('signing out warns of what was not sent, and clears the device in every tab', async () => {
  const server = serve();
  await visit();
  server.write = () => refusal('internal', 500);
  await left('log', viewing);
  const { screen } = await open('/settings');
  await expect.element(screen.getByText('1 change is waiting to be sent.')).toBeVisible();

  await button(screen, 'Sign out').click();
  const dialog = screen.getByRole('dialog');
  await expect.element(dialog.getByText(/1 change on this device was not sent/)).toBeVisible();
  expect(await queued()).toHaveLength(1);
  await dialog.getByRole('button', { name: 'Sign out anyway' }).click();

  await expect.element(button(screen, 'Sign in')).toBeVisible();
  await expect.poll(queued).toEqual([]);
  expect(await readAll('library')).toEqual([]);
  expect(await read('changes', 'owner')).toBeUndefined();
});

test('signing out in another tab clears what this one kept', async () => {
  serve();
  const { screen } = await open();
  await expect.element(screen.getByText('The Lamp Room')).toBeVisible();
  await expect.poll(async () => (await readAll('library')).length).toBeGreaterThan(0);

  announceSignOut();

  await expect.element(button(screen, 'Sign in')).toBeVisible();
  await expect.poll(() => readAll('library')).toEqual([]);
});

test.for(['fails', 'hangs'] as const)(
  'where the browser’s database %s, the app still works, and says what it cannot do',
  async (way) => {
    const server = serve({ write: () => refusal('internal', 500) });
    vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      if (way === 'fails') throw new DOMException('No.', 'SecurityError');
      return {} as IDBOpenDBRequest;
    });
    const { screen } = await open(`/titles/${id(1)}`);
    await button(screen, 'Log a viewing').click();
    await screen.getByRole('dialog').getByRole('button', { name: 'Log viewing' }).click();

    await expect.element(screen.getByText('1 change is waiting to be sent.')).toBeVisible();
    await expect.element(screen.getByText(/This browser cannot keep them/)).toBeVisible();
    const leaving = new Event('beforeunload', { cancelable: true });
    dispatchEvent(leaving);
    expect(leaving.defaultPrevented).toBe(true);

    server.write = () => undefined;
    returnToApp();
    await expect.element(screen.getByText(/This browser cannot/)).not.toBeInTheDocument();
    expect(server.sent[1]).toEqual(server.sent[0]);
  },
);

test('a lost answer is asked for again after the app was closed, with the same key', async () => {
  let isLost = true;
  const server = serve({
    write: () => {
      if (isLost) throw new TypeError('The answer never came.');
      return undefined;
    },
  });
  const { screen } = await open(`/titles/${id(1)}`);
  await button(screen, 'Log a viewing').click();
  await screen.getByRole('dialog').getByRole('button', { name: 'Log viewing' }).click();
  await expect.element(screen.getByText('1 change is waiting to be sent.')).toBeVisible();
  await cleanup();
  isLost = false;

  await open();

  await expect.poll(queued).toEqual([]);
  expect(server.sent).toHaveLength(2);
  expect(server.sent[1]).toEqual(server.sent[0]);
});

test('while another tab sends, this one does not, and it sends nothing that the other has', async () => {
  const server = serve();
  const { promise, resolve } = Promise.withResolvers<void>();
  const held = Promise.withResolvers<void>();
  const other = navigator.locks.request('counterfoil-changes', async () => {
    held.resolve();
    await promise;
  });
  await held.promise;
  const first = await left('log', viewing);
  const second = await left('edit', edit, {}, { ...lamp, titleId: id(2) });
  await open();
  await expect
    .poll(async () => (await navigator.locks.query()).pending?.map(({ name }) => name))
    .toContain('counterfoil-changes');
  expect(server.sent).toEqual([]);

  // The other tab is done with the first of them, and is then closed.
  await amend<Change[]>('changes', 'queue', (all) => (all ?? []).filter((c) => c.id !== first.id));
  resolve();
  await other;

  await expect.poll(queued).toEqual([]);
  expect(server.sent.map(({ key }) => key)).toEqual([second.key]);
});

test('a viewing deleted offline is gone from the page, and is deleted once there is a connection', async () => {
  const server = serve();
  const { screen } = await open(`/titles/${id(1)}`);
  await button(screen, /Edit the viewing/).click();
  const dialog = screen.getByRole('dialog');
  await expect.element(dialog.getByRole('button', { name: 'Delete viewing' })).toBeVisible();
  goOffline();

  await dialog.getByRole('button', { name: 'Delete viewing' }).click();

  await expect
    .element(
      screen.getByText('Deleted a viewing of The Lamp Room on this device, to be sent later.'),
    )
    .toBeVisible();
  await expect.element(button(screen, /Edit the viewing/)).not.toBeInTheDocument();
  expect(server.sent).toEqual([]);
  comeBack();
  await expect.poll(queued).toEqual([]);
  expect(server.sent).toMatchObject([
    { request: 'DELETE /api/viewings', body: { viewingId: id(201), seen: { version: 3 } } },
  ]);
});

test('ending this session from its list warns of what was not sent too', async () => {
  serve({ write: () => refusal('internal', 500) });
  await left('log', viewing);
  const { screen } = await open('/settings/passkeys');
  await expect.element(screen.getByText('1 change is waiting to be sent.')).toBeVisible();

  await button(screen, /^Sign out/)
    .first()
    .click();

  const dialog = screen.getByRole('dialog');
  await expect.element(dialog.getByText(/1 change on this device was not sent/)).toBeVisible();
  expect(await queued()).toHaveLength(1);
});

describe('a title that was typed by hand', () => {
  const found = {
    ...{ kind: 'film', name: 'The Lamp Room', originalName: null, year: 2011, endYear: null },
    ...{ originalLanguage: 'en', genres: [], credits: [], held: null, source: 'wikidata' },
    ...{ sourceLicence: 'CC0-1.0', externalIds: [] },
    records: [{ provider: 'wikidata', externalId: 'Q900002' }],
  };

  async function search(matches: object[] = [found], write = () => undefined as never) {
    const server = serve({ write });
    const answer = window.fetch;
    vi.stubGlobal('fetch', (path: string, init?: RequestInit) =>
      path === '/api/catalogue/search'
        ? Promise.resolve(Response.json({ matches, failures: [] }))
        : answer(path, init),
    );
    const { screen } = await open(`/titles/${id(1)}`);
    await button(screen, 'Find it in the catalogues').click();
    return { server, screen, dialog: screen.getByRole('dialog') };
  }

  test('is matched with one of the catalogues later, which can be undone', async () => {
    const { server, screen, dialog } = await search();
    await dialog.getByRole('button', { name: /^The Lamp Room/ }).click();

    await expect.element(dialog).not.toBeInTheDocument();
    await expect.element(screen.getByText(/now has what the catalogues know/)).toBeVisible();
    await expect.element(button(screen, 'Undo')).toBeVisible();
    expect(server.sent).toEqual([
      {
        request: 'POST /api/titles/link',
        key: expect.any(String),
        body: { titleId: id(1), provider: 'wikidata', externalId: 'Q900002' },
      },
    ]);
  });

  test('is only offered what is of its kind and not in the library, or told there is none', async () => {
    const series = { ...found, kind: 'series' };
    const { dialog } = await search([series, { ...found, held: { titleId: id(9) } }]);

    await expect.element(dialog.getByText(/have nothing of this kind/)).toBeVisible();
    expect((await axe.run(document.body)).violations).toEqual([]);
  });

  test('says why it was refused, and lets another be chosen', async () => {
    const refuse = (() => refusal('imdb_differs')) as never;
    const { dialog } = await search([found], refuse);

    await dialog.getByRole('button', { name: /^The Lamp Room/ }).click();

    await expect.element(dialog.getByRole('alert')).toMatchTextContent(/their IMDb numbers differ/);
  });
});

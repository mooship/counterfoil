import { onlineManager, type QueryClient } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { App } from '../app.tsx';
import '../design/global.css.ts';
import { createAppRouter } from '../frame/routes.tsx';
import { m } from '../paraglide/messages.js';
import { openLibrary } from '../screens/open-library.ts';
import { createQueryClient, refreshLibrary, sessionQuery, WHOLE_KEY } from '../server/queries.ts';
import { watchlistQuery } from '../server/up-next-queries.ts';
import { forgetKept, type Held, transact } from './device.ts';
import { keepLibrary } from './keep.ts';
import { KEPT_FORM, type Kept, OWNER_KEY } from './kept.ts';

const DAY = 24 * 60 * 60 * 1000;
const IDLE = { timeout: 8000 };
const id = (end: number) => `01a2a558-f400-7001-8000-${String(end).padStart(12, '0')}`;
const at = '2026-12-20T18:30:00.000Z';

/** An invented title, as the library lists it and as its own page has it. */
function entry(end: number, name: string, status = 'watched') {
  const title = { id: id(end), kind: 'film', name, year: 2011, endYear: null, genres: [] };
  return {
    title: { ...title, originalName: null, alternativeNames: [], hasImage: false },
    stub: {
      ...{ id: id(end + 100), titleId: id(end), status, rating: null, reaction: null },
      ...{ whereWatched: null, colour: null, tags: [], version: 1, createdAt: at, updatedAt: at },
    },
    lastWatchedOn: null,
  };
}

/** A server with one owner and these stubs. */
function serve() {
  const state = {
    isSignedIn: true,
    isDown: false,
    library: 'one',
    sessionId: 'first',
    entries: [entry(1, 'The Lamp Room'), entry(2, 'Silt', 'want')],
    /** In place of what the session check says of who is signed in. */
    details: undefined as object | undefined,
    /** Only the session check cannot be reached. */
    isCheckDown: false,
    /** In place of the answer to signing out. */
    signOut: undefined as (() => Response) | undefined,
    /** The read of the whole library, which names no status, fails. */
    isWholeDown: false,
    /** Held answers are given once this has settled. */
    gate: Promise.resolve() as Promise<unknown>,
  };
  const refused = () =>
    Response.json({ error: { code: 'not_signed_in', message: 'Sign in.' } }, { status: 401 });
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    await state.gate;
    if (state.isDown) throw new TypeError('Failed to fetch');
    if (path === '/api/auth/sign-in/options') {
      return Response.json({ options: { challenge: 'AAAA' } });
    }
    if (path === '/api/auth/sign-in') {
      state.isSignedIn = true;
      return new Response(null, { status: 204 });
    }
    if (path === '/api/auth/session') {
      if (state.isCheckDown) throw new TypeError('Failed to fetch');
      if (state.isSignedIn && state.details) return Response.json(state.details);
      if (!state.isSignedIn) return new Response(null, { status: 204 });
      const now = new Date(Date.now()).toISOString();
      const expiresAt = new Date(Date.now() + 30 * DAY).toISOString();
      return Response.json({ sessionId: state.sessionId, library: state.library, expiresAt, now });
    }
    if (path === '/api/sign-out') {
      if (state.signOut) return state.signOut();
      state.isSignedIn = false;
      return new Response(null, { status: 204 });
    }
    if (!state.isSignedIn) return refused();
    if (path === '/api/preferences') return Response.json({ timeZone: 'UTC' });
    if (path === '/api/stubs/search') {
      const { statuses } = JSON.parse(String(init?.body)) as { statuses?: string[] };
      if (!statuses && state.isWholeDown) throw new TypeError('Failed to fetch');
      const items = state.entries.filter(({ stub }) => statuses?.includes(stub.status) ?? true);
      return Response.json({ items, next: null });
    }
    return Response.json({ items: [], next: null });
  });
  return state;
}

/** Holds every answer until the returned function is called. */
function hold(server: ReturnType<typeof serve>) {
  let release = () => {};
  server.gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return release;
}

/** Opens the app as main.tsx does, on a page of its own. */
async function open(address = '/') {
  const history = createMemoryHistory({ initialEntries: [address] });
  const client = createQueryClient();
  await openLibrary(client);
  const screen = await render(<App router={createAppRouter({ history })} queryClient={client} />);
  return { screen, client };
}

async function records(): Promise<Kept[]> {
  const all = await transact<Kept[]>('readonly', (library, _changes, keep) => {
    const request = library.getAll();
    request.onsuccess = () => keep(request.result);
  });
  return all ?? [];
}
const keys = async () => (await records()).map(({ key }) => JSON.stringify(key)).toSorted();
const owner = async () =>
  (
    await transact<Held>('readonly', (_library, changes, keep) => {
      const request = changes.get('held');
      request.onsuccess = () => keep(request.result);
    })
  )?.owner;

/** Opens the app once, so that the library is on the device, and closes it. */
async function visit() {
  const { screen } = await open();
  await expect.element(screen.getByText('The Lamp Room')).toBeVisible();
  // Read once the page is idle, which a busy machine is late to be.
  await expect.poll(keys, IDLE).toContain('["stubs","whole"]');
  await expect.poll(keys, IDLE).toContain('["stubs","watched","all","latest"]');
  await cleanup();
}

const shown = (screen: Awaited<ReturnType<typeof open>>['screen'], name: string) =>
  screen.getByRole('link', { name });
const signInButton = (screen: Awaited<ReturnType<typeof open>>['screen']) =>
  screen.getByRole('button', { name: 'Sign in' });

function goOffline() {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  onlineManager.setOnline(false);
}

beforeEach(async () => {
  await page.viewport(430, 900);
  await forgetKept();
});

afterEach(async () => {
  await cleanup();
  onlineManager.setOnline(true);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

test('the library is shown from the device before the server answers, and then refreshed', async () => {
  const server = serve();
  await visit();
  const release = hold(server);
  server.entries = [entry(1, 'The Lamp Room'), entry(3, 'Ferry Lights')];

  const { screen } = await open();

  await expect.element(shown(screen, 'The Lamp Room')).toBeVisible();
  expect(shown(screen, 'Ferry Lights').elements()).toEqual([]);
  release();
  await expect.element(shown(screen, 'Ferry Lights')).toBeVisible();
});

test('without a connection, search finds a title that was never opened or listed', async () => {
  const server = serve();
  await visit();
  server.isDown = true;
  goOffline();

  const { screen } = await open();
  await expect.element(shown(screen, 'The Lamp Room')).toBeVisible();
  await screen.getByRole('searchbox').fill('silt');

  await expect.element(shown(screen, 'Silt')).toBeVisible();
  expect(screen.getByText('Not all of your library has loaded yet.').elements()).toEqual([]);
});

test('a revoked session hides the library at the first contact, and for good', async () => {
  const server = serve();
  await visit();
  server.isSignedIn = false;

  const { screen } = await open();

  await expect.element(signInButton(screen)).toBeVisible();
  await expect.element(screen.getByText('The Lamp Room')).not.toBeVisible();
  await expect.poll(async () => (await owner())?.hasEnded).toBe(true);
  await cleanup();
  server.isDown = true;
  goOffline();
  const { screen: again } = await open();
  await expect.element(again.getByRole('heading', { level: 1 })).toBeVisible();
  expect(again.getByText('The Lamp Room').elements()).toEqual([]);
});

test('an opening that the server refuses offers to clear what was kept', async () => {
  const server = serve();
  await visit();
  server.isSignedIn = false;
  localStorage.clear();
  const { screen: first } = await open();
  await expect.element(signInButton(first)).toBeVisible();
  await cleanup();

  const { screen } = await open();
  await screen.getByRole('button', { name: 'Clear this device' }).click();

  await expect.poll(records).toEqual([]);
  await expect.poll(owner).toBeUndefined();
});

test('a session that has run out stays hidden when the clock is set back', async () => {
  const server = serve();
  await visit();
  server.isDown = true;
  goOffline();
  const real = Date.now.bind(Date);
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => real() + 31 * DAY);

  const { screen } = await open();
  await expect.element(screen.getByRole('heading', { level: 1 })).toBeVisible();
  expect(screen.getByText('The Lamp Room').elements()).toEqual([]);
  await cleanup();
  clock.mockRestore();

  const { screen: again } = await open();
  await expect.element(again.getByRole('heading', { level: 1 })).toBeVisible();
  expect(again.getByText('The Lamp Room').elements()).toEqual([]);
});

test('a session that runs out while the app is open hides the library', async () => {
  const server = serve();
  await visit();
  server.isDown = true;
  goOffline();
  const { screen } = await open();
  await expect.element(shown(screen, 'The Lamp Room')).toBeVisible();
  const real = Date.now.bind(Date);
  vi.spyOn(Date, 'now').mockImplementation(() => real() + 31 * DAY);

  dispatchEvent(new Event('focus'));

  await expect.element(signInButton(screen)).toBeVisible();
});

test('signing out leaves nothing on the device, and tells the other tabs', async () => {
  serve();
  await visit();
  const heard = vi.fn();
  const tab = new BroadcastChannel('counterfoil-session');
  tab.onmessage = heard;

  const { screen } = await open('/settings');
  await screen.getByRole('button', { name: 'Sign out' }).click();

  await expect.element(signInButton(screen)).toBeVisible();
  await expect.poll(records).toEqual([]);
  await expect.poll(owner).toBeUndefined();
  await expect.poll(() => heard).toHaveBeenCalled();
  expect(localStorage.getItem('counterfoil-leaving')).toBeNull();
  tab.close();
});

test('a tab that hears of a sign-out drops the library, on the screen and on the device', async () => {
  serve();
  await visit();
  const { screen } = await open();
  await expect.element(shown(screen, 'The Lamp Room')).toBeVisible();

  const tab = new BroadcastChannel('counterfoil-session');
  tab.postMessage('signed-out');
  tab.close();

  await expect.element(signInButton(screen)).toBeVisible();
  await expect.poll(records).toEqual([]);
  await expect.poll(owner).toBeUndefined();
});

test('a sign-out that the page died in the middle of is finished before anything is drawn', async () => {
  const server = serve();
  await visit();
  localStorage.setItem('counterfoil-leaving', 'yes');
  server.isDown = true;
  goOffline();

  const { screen } = await open();

  await expect.element(screen.getByRole('heading', { level: 1 })).toBeVisible();
  expect(screen.getByText('The Lamp Room').elements()).toEqual([]);
  expect(await records()).toEqual([]);
  expect(localStorage.getItem('counterfoil-leaving')).toBeNull();
});

test('what a slow tab writes after another has signed out keeps nothing', async () => {
  serve();
  const { screen, client } = await open();
  await expect.element(shown(screen, 'The Lamp Room')).toBeVisible();
  await expect.poll(keys, IDLE).toContain('["stubs","whole"]');

  // As another tab does, before this one has heard of it.
  await forgetKept();
  client.setQueryData(['titles', id(1)], { late: true });
  await new Promise((resolve) => setTimeout(resolve, 600));

  expect(await records()).toEqual([]);
  expect(await owner()).toBeUndefined();
});

test('an answer about the session that comes after a sign-out elsewhere keeps nothing', async () => {
  const server = serve();
  await visit();
  const release = hold(server);
  const { screen, client } = await open();
  await expect.element(shown(screen, 'The Lamp Room')).toBeVisible();

  await forgetKept();
  release();
  await expect.poll(() => client.getQueryData(OWNER_KEY)).toMatchObject({ isConfirmed: true });
  await new Promise((resolve) => setTimeout(resolve, 600));

  expect(await records()).toEqual([]);
  expect(await owner()).toBeUndefined();
});

test('another library at the same address drops the one that was kept', async () => {
  const server = serve();
  await visit();
  server.library = 'two';
  server.sessionId = 'second';
  server.entries = [entry(4, 'Harbour Wall')];

  const { screen } = await open();

  await expect.element(shown(screen, 'Harbour Wall')).toBeVisible();
  expect(screen.getByText('The Lamp Room').elements()).toEqual([]);
  await expect
    .poll(async () => new Set((await records()).map((each) => each.library)))
    .toEqual(new Set(['two']));
  await expect.poll(async () => JSON.stringify(await records())).not.toContain('The Lamp Room');
});

test('what was kept in an older form is not shown, and is dropped', async () => {
  const server = serve();
  await visit();
  await transact('readwrite', (library) => {
    const request = library.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      cursor.update({ ...cursor.value, form: KEPT_FORM - 1 });
      cursor.continue();
    };
  });
  server.isDown = true;
  goOffline();
  const { screen } = await open();
  await expect.element(screen.getByRole('heading', { level: 1 })).toBeVisible();
  expect(screen.getByText('The Lamp Room').elements()).toEqual([]);
  await cleanup();
  vi.restoreAllMocks();
  onlineManager.setOnline(true);
  server.isDown = false;

  await open();

  await expect
    .poll(async () => (await records()).every(({ form }) => form === KEPT_FORM), IDLE)
    .toBe(true);
});

test('keeps only what is named: no search, catalogue answer, passkey, session or app', async () => {
  const client: QueryClient = createQueryClient();
  keepLibrary(client);
  client.setQueryData(sessionQuery.queryKey, 'in');
  client.setQueryData(OWNER_KEY, {
    ...{ library: 'one', sessionId: 'first', endsAt: Date.now() + DAY },
    ...{ left: (await transact<Held>('readonly', readHeldInto))?.left, isConfirmed: true },
  });
  const kept = [
    ['stubs'],
    ['stubs', 'active', 'all'],
    ['stubs', 'watched', 'film', 'name'],
    ['stubs', 'gave-up', 'all'],
    ['stubs', 'want'],
    ['stubs', 'whole'],
    ['titles', id(1)],
    ['preferences'],
  ];
  const others = [
    ['stubs', 'search', { text: 'a secret' }],
    ['stubs', 'labels'],
    ['catalogue', 'a secret', 'film'],
    ['seasons', 'new'],
    ['suggestions', 'open'],
    ['passkeys'],
    ['sessions'],
    ['connected-apps'],
    ['changes'],
    ['taste-rules', 'active'],
    ['import'],
    ['about'],
    ['last-backup'],
    ['titles'],
    ['titles', id(1), 'more'],
  ];

  for (const key of [...others, ...kept]) client.setQueryData(key, { of: key });

  await expect.poll(keys).toEqual(kept.map((key) => JSON.stringify(key)).toSorted());
});

function readHeldInto(
  _library: IDBObjectStore,
  changes: IDBObjectStore,
  keep: (value: Held) => void,
) {
  const request = changes.get('held');
  request.onsuccess = () => keep(request.result);
}

test('says so where the browser does not clear its copy, and offers to try again', async () => {
  serve();
  await visit();
  const { screen } = await open('/settings');
  const stuck = vi.spyOn(IDBObjectStore.prototype, 'clear').mockImplementation(() => {
    throw new DOMException('stuck');
  });
  const stuckToo = vi.spyOn(indexedDB, 'deleteDatabase').mockImplementation(() => {
    throw new DOMException('stuck');
  });

  await screen.getByRole('button', { name: 'Sign out' }).click();

  await expect.element(screen.getByText(/has not cleared its copy/)).toBeVisible();
  expect(localStorage.getItem('counterfoil-leaving')).toBe('yes');
  stuck.mockRestore();
  stuckToo.mockRestore();
  await screen.getByRole('button', { name: 'Clear this device' }).click();
  await expect.poll(records).toEqual([]);
  await expect.poll(() => localStorage.getItem('counterfoil-leaving')).toBeNull();
});

/** A connection that does not close when asked to, as a tab that is frozen keeps one. */
function holdDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve) => {
    const request = indexedDB.open('counterfoil');
    request.onsuccess = () => resolve(request.result);
  });
}

function stickClear() {
  vi.spyOn(IDBObjectStore.prototype, 'clear').mockImplementation(() => {
    throw new DOMException('stuck');
  });
}

test('gives up on a database that another connection holds, and draws all the same', async () => {
  const server = serve();
  await visit();
  const held = await holdDatabase();
  stickClear();
  try {
    await expect(forgetKept()).rejects.toThrow();
    localStorage.setItem('counterfoil-leaving', 'yes');
    server.isDown = true;
    goOffline();

    const { screen } = await open();

    await expect.element(screen.getByRole('heading', { level: 1 })).toBeVisible();
    expect(screen.getByText('The Lamp Room').elements()).toEqual([]);
  } finally {
    held.close();
  }
}, 20_000);

test('gives up on a database that never answers a removal', async () => {
  stickClear();
  vi.spyOn(indexedDB, 'deleteDatabase').mockReturnValue({} as IDBOpenDBRequest);

  await expect(forgetKept()).rejects.toThrow();
});

function usePasskey() {
  const bytes = new Uint8Array([1]).buffer;
  vi.spyOn(navigator.credentials, 'get').mockResolvedValue({
    id: 'AQ',
    rawId: bytes,
    type: 'public-key',
    response: { clientDataJSON: bytes, authenticatorData: bytes, signature: bytes },
    getClientExtensionResults: () => ({}),
  } as unknown as Credential);
}

test('after signing in, shows nothing kept unless the server has said whose it is', async () => {
  const server = serve();
  usePasskey();
  await visit();
  const { screen } = await open();
  await expect.element(shown(screen, 'The Lamp Room')).toBeVisible();
  server.isSignedIn = false;
  dispatchEvent(new Event('focus'));
  await expect.element(signInButton(screen)).toBeVisible();
  // Everything was deleted elsewhere, and the check that would say so does not get through.
  server.entries = [entry(4, 'Harbour Wall')];
  server.isCheckDown = true;

  await signInButton(screen).click();

  await expect.element(shown(screen, 'Harbour Wall')).toBeVisible();
  expect(screen.getByText('The Lamp Room').elements()).toEqual([]);
});

const kept = async () => JSON.stringify(await records());

test('what a write deleted is gone from the device at once, and the rest is read again', async () => {
  const server = serve();
  await visit();
  const { screen, client } = await open();
  await expect.element(shown(screen, 'The Lamp Room')).toBeVisible();
  await expect
    .poll(() => client.getQueryData(OWNER_KEY), IDLE)
    .toMatchObject({
      isConfirmed: true,
    });
  server.entries = [entry(1, 'The Lamp Room'), entry(3, 'Ferry Lights', 'want')];

  await refreshLibrary(client);

  expect(await kept()).not.toContain('Silt');
  await expect.poll(kept, IDLE).toContain('Ferry Lights');
  await expect.poll(keys, IDLE).toContain('["stubs","whole"]');
  expect(await kept()).not.toContain('Silt');
});

test('what a write deleted stays gone where the library cannot be read again', async () => {
  const server = serve();
  await visit();
  const { screen, client } = await open();
  await expect.element(shown(screen, 'The Lamp Room')).toBeVisible();
  await expect
    .poll(() => client.getQueryData(OWNER_KEY), IDLE)
    .toMatchObject({
      isConfirmed: true,
    });
  server.entries = [entry(1, 'The Lamp Room')];
  server.isWholeDown = true;

  await refreshLibrary(client);
  await new Promise((resolve) => setTimeout(resolve, 3000));

  expect(await kept()).not.toContain('Silt');
  expect(client.getQueryData(WHOLE_KEY)).toBeUndefined();
});

test('a list that is loaded and not on the screen is read again after a write', async () => {
  const server = serve();
  await visit();
  const { screen, client } = await open();
  await expect.element(shown(screen, 'The Lamp Room')).toBeVisible();
  await expect
    .poll(() => client.getQueryData(OWNER_KEY), IDLE)
    .toMatchObject({
      isConfirmed: true,
    });
  await client.prefetchInfiniteQuery(watchlistQuery);
  await expect.poll(keys, IDLE).toContain('["stubs","want"]');
  server.entries = [entry(1, 'The Lamp Room')];

  await refreshLibrary(client);

  await expect
    .poll(() => JSON.stringify(client.getQueryData(['stubs', 'want'])))
    .not.toContain('Silt');
  await expect.poll(kept, IDLE).not.toContain('Silt');
});

test('a sign-out whose answer is lost is finished at the next start', async () => {
  const server = serve();
  await visit();
  server.signOut = () => {
    throw new TypeError('Failed to fetch');
  };
  const { screen } = await open('/settings');

  await screen.getByRole('button', { name: 'Sign out' }).click();

  await expect.element(screen.getByText(m.failure_unreachable())).toBeVisible();
  expect(localStorage.getItem('counterfoil-leaving')).toBe('yes');
  await cleanup();
  server.isDown = true;
  goOffline();
  const { screen: again } = await open();
  await expect.element(again.getByRole('heading', { level: 1 })).toBeVisible();
  expect(await records()).toEqual([]);
});

test('a sign-out that the server refuses keeps the library', async () => {
  const server = serve();
  await visit();
  server.signOut = () =>
    Response.json({ error: { code: 'wrong_origin', message: 'No.' } }, { status: 403 });
  const { screen } = await open('/settings');

  await screen.getByRole('button', { name: 'Sign out' }).click();

  await expect.poll(() => localStorage.getItem('counterfoil-leaving')).toBeNull();
  await expect.element(screen.getByRole('button', { name: 'Sign out' })).toBeEnabled();
  expect(await keys()).toContain('["stubs","whole"]');
});

test.for([
  ['says nothing of whose it is', {}],
  ['gives a time that is none', { sessionId: 'first', library: 'one', expiresAt: 'x', now: 'y' }],
] as const)('a check that %s keeps nothing', async ([, details]) => {
  const server = serve();
  await visit();
  server.details = details;

  const { screen } = await open();

  await expect.element(shown(screen, 'The Lamp Room')).toBeVisible();
  await expect.poll(owner).toBeUndefined();
  await expect.poll(records).toEqual([]);
});

/** As a browser with no room left has it, for so many writes of the library. */
function fillStorage(times: number) {
  const put = IDBObjectStore.prototype.put;
  let left = times;
  return vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    ...given
  ) {
    if (this.name === 'library' && left > 0) {
      left -= 1;
      throw new DOMException('full', 'QuotaExceededError');
    }
    return put.apply(this, given);
  });
}

test('with no room left, clears what was kept and tries once more', async () => {
  serve();
  fillStorage(1);

  await visit();

  expect(await kept()).toContain('The Lamp Room');
});

test('where there is still no room, goes on as if nothing were kept', async () => {
  serve();
  const full = fillStorage(Number.POSITIVE_INFINITY);

  const { screen } = await open();

  await expect.element(shown(screen, 'The Lamp Room')).toBeVisible();
  await expect.poll(() => full.mock.calls.length, IDLE).toBeGreaterThan(1);
  expect(await records()).toEqual([]);
  expect(screen.getByRole('alert').elements()).toEqual([]);
});

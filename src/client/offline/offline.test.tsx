import { onlineManager, type QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render, renderHook } from 'vitest-browser-react';
import { App } from '../app.tsx';
import '../design/global.css.ts';
import { createAppRouter } from '../frame/routes.tsx';
import { SavedActions } from '../frame/saved-actions.tsx';
import { m } from '../paraglide/messages.js';
import { openLibrary } from '../screens/open-library.ts';
import { forgetWritten, refreshLibrary } from '../server/after-write.ts';
import { createQueryClient, preferencesQuery, sessionQuery, WHOLE_KEY } from '../server/queries.ts';
import { fetchWithSession } from '../server/session.ts';
import { watchlistQuery } from '../server/up-next-queries.ts';
import { useWrite } from '../server/write.ts';
import {
  deleteEverything,
  endSession as endSessionRequest,
  removePasskey,
} from '../sign-in/owner-requests.ts';
import { signOut } from '../sign-in/requests.ts';
import { forgetKept, type Held, noteEnded, transact } from './device.ts';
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
    isPreferencesDown: false,
    /** In place of the answer to signing out. */
    signOut: undefined as (() => Response) | undefined,
    /** The read of the whole library, which names no status, fails. */
    isWholeDown: false,
    /** Held answers are given once this has settled. */
    gate: Promise.resolve() as Promise<unknown>,
    /** The same for the session check, and for the read of one listed title. */
    checkGate: Promise.resolve() as Promise<unknown>,
    listedGate: Promise.resolve() as Promise<unknown>,
    /** The reads of the library: `whole`, or `listed` and the title. */
    reads: [] as string[],
    /** The bodies of the other list requests. */
    lists: [] as string[],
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
      await state.checkGate;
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
    if (path === '/api/preferences') {
      if (state.isPreferencesDown) throw new TypeError('Failed to fetch');
      return Response.json({ timeZone: 'UTC' });
    }
    if (path === '/api/stubs/search') {
      const { statuses } = JSON.parse(String(init?.body)) as { statuses?: string[] };
      if (!statuses) state.reads.push('whole');
      else state.lists.push(String(init?.body));
      if (!statuses && state.isWholeDown) throw new TypeError('Failed to fetch');
      const items = state.entries.filter(({ stub }) => statuses?.includes(stub.status) ?? true);
      return Response.json({ items, next: null });
    }
    const one = /^\/api\/titles\/([^/]+)\/listed$/.exec(path)?.[1];
    if (one) {
      state.reads.push(`listed ${one}`);
      // As it stands when it is asked for, however late the answer is.
      const listed = state.entries.find(({ title }) => title.id === one) ?? null;
      await state.listedGate;
      return Response.json(listed);
    }
    return Response.json({ items: [], next: null });
  });
  return state;
}

/**
 * The channels of the pages that are open, which a closed one no longer hears on. For good, as a
 * page that a test leaves may start its keeper late.
 */
const channels: BroadcastChannel[] = [];
globalThis.BroadcastChannel = class extends BroadcastChannel {
  constructor(name: string) {
    super(name);
    channels.push(this);
  }

  #isClosed = false;

  // A closed page says nothing either, where a closed channel would throw.
  override postMessage(message: unknown) {
    if (!this.#isClosed) super.postMessage(message);
  }

  override close() {
    this.#isClosed = true;
    super.close();
  }
};
const closeTabs = () => {
  for (const channel of channels.splice(0)) channel.close();
};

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
  closeTabs();
}

const shown = (screen: Awaited<ReturnType<typeof open>>['screen'], name: string) =>
  screen.getByRole('link', { name });
const signInButton = (screen: Awaited<ReturnType<typeof open>>['screen']) =>
  screen.getByRole('button', { name: 'Sign in' });

function goOffline() {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  dispatchEvent(new Event('offline'));
}

beforeEach(async () => {
  await page.viewport(430, 900);
  closeTabs();
  await forgetKept();
});

afterEach(async () => {
  await cleanup();
  closeTabs();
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
  const update = screen.getByRole('button', { name: m.updated_show() });
  await expect.element(update).toBeVisible();
  // Nothing has moved: what is new waits to be asked for.
  expect(shown(screen, 'Ferry Lights').elements()).toEqual([]);
  await update.click();
  await expect.element(shown(screen, 'Ferry Lights')).toBeVisible();
  expect(update.elements()).toEqual([]);
});

test.for([
  ['a scroll', () => dispatchEvent(new Event('scroll'))],
  ['a write', (client: QueryClient) => refreshLibrary(client, null)],
] as const)('what has arrived is drawn at %s', async ([, happens]) => {
  const server = serve();
  await visit();
  const release = hold(server);
  server.entries = [entry(1, 'The Lamp Room'), entry(3, 'Ferry Lights')];
  const { screen, client } = await open();
  release();
  await expect.element(screen.getByRole('button', { name: m.updated_show() })).toBeVisible();

  await happens(client);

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
  closeTabs();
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

  closeTabs();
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

/** Opens the app with the library kept, and waits until the server has said whose it is. */
async function openKeeping() {
  const app = await open();
  // Two may be open, in one document here.
  await expect.element(shown(app.screen, 'The Lamp Room').first()).toBeVisible();
  await expect
    .poll(() => app.client.getQueryData(OWNER_KEY), IDLE)
    .toMatchObject({ isConfirmed: true });
  await expect.poll(keys, IDLE).toContain('["stubs","whole"]');
  return app;
}

const wholeOf = (client: QueryClient) => JSON.stringify(client.getQueryData(WHOLE_KEY));
const keptWhole = async () =>
  JSON.stringify((await records()).find(({ key }) => String(key) === 'stubs,whole')?.data);
const wait = () => new Promise((resolve) => setTimeout(resolve, 1500));

test('a browser that has never been cleared keeps the library', async () => {
  serve();
  await new Promise((resolve) => {
    indexedDB.deleteDatabase('counterfoil').onsuccess = resolve;
  });

  await visit();
});

test('a connection lost before any reread leaves the library, less the title written to', async () => {
  const server = serve();
  server.entries = [entry(1, 'The Lamp Room'), entry(3, 'Ferry Lights')];
  const first = await open();
  await expect.element(shown(first.screen, 'The Lamp Room')).toBeVisible();
  await expect.poll(keys, IDLE).toContain('["stubs","watched","all","latest"]');
  await expect.poll(keys, IDLE).toContain('["stubs","whole"]');
  for (const end of [1, 3]) first.client.setQueryData(['titles', id(end)], entry(end, 'page'));
  await expect.poll(keys, IDLE).toContain(`["titles","${id(3)}"]`);
  server.isDown = true;

  await refreshLibrary(first.client, id(1));

  // On the screen too, once the reread has failed.
  await expect.poll(() => shown(first.screen, 'The Lamp Room').elements(), IDLE).toEqual([]);
  await expect.element(shown(first.screen, 'Ferry Lights')).toBeVisible();
  await cleanup();
  closeTabs();
  goOffline();
  expect(await keys()).toContain(`["titles","${id(3)}"]`);
  expect(await keys()).not.toContain(`["titles","${id(1)}"]`);
  expect(await kept()).not.toContain('The Lamp Room');
  const { screen } = await open();
  await expect.element(shown(screen, 'Ferry Lights')).toBeVisible();
  expect(shown(screen, 'The Lamp Room').elements()).toEqual([]);
});

test('a list that is not on the screen loses the title of a write at once', async () => {
  serve();
  await visit();
  const { client } = await openKeeping();
  await client.prefetchInfiniteQuery(watchlistQuery);

  const read = refreshLibrary(client, id(2));

  expect(JSON.stringify(client.getQueryData(['stubs', 'want']))).not.toContain('Silt');
  await read;
});

test('after a write to one title, only that title is read again', async () => {
  const server = serve();
  await visit();
  const { client } = await openKeeping();
  server.entries = [entry(1, 'The Lamp Room'), entry(2, 'Silt, again', 'want')];
  server.reads = [];

  await refreshLibrary(client, id(2));

  await expect.poll(keptWhole, IDLE).toContain('Silt, again');
  expect(await keptWhole()).toContain('The Lamp Room');
  await wait();
  expect(new Set(server.reads)).toEqual(new Set([`listed ${id(2)}`]));
});

test('a title that a write deleted is read once, and stays gone', async () => {
  const server = serve();
  await visit();
  const { client } = await openKeeping();
  server.entries = [entry(1, 'The Lamp Room')];
  server.reads = [];

  await refreshLibrary(client, id(2));

  expect(await keptWhole()).not.toContain('Silt');
  await wait();
  expect(server.reads).toEqual([`listed ${id(2)}`]);
  expect(wholeOf(client)).not.toContain('Silt');
  expect(await keptWhole()).toContain('The Lamp Room');
});

test('where the connection goes before the title is read, only it is missing', async () => {
  const server = serve();
  await visit();
  const { client } = await openKeeping();
  server.isDown = true;

  await refreshLibrary(client, id(2)).catch(() => {});
  await wait();

  expect(await keptWhole()).toContain('The Lamp Room');
  expect(await keptWhole()).not.toContain('Silt');
  // And everything is read again, as soon as there is a connection.
  server.isDown = false;
  dispatchEvent(new Event('online'));
  await expect.poll(keptWhole, IDLE).toContain('Silt');
});

/** Waits longer than the keeper gives the word of another tab to arrive. */
const giveUp = () => new Promise((resolve) => setTimeout(resolve, 4000));

test('a write elsewhere that was never heard of is not undone by the next one here', async () => {
  const server = serve();
  await visit();
  const { client } = await openKeeping();
  server.entries = [entry(2, 'Silt', 'want'), entry(3, 'Ferry Lights')];
  // Another tab deletes the first title, and its word does not get here.
  await forgetWritten(id(1));

  await refreshLibrary(client, id(2));
  await giveUp();

  expect(await keptWhole()).toContain('Ferry Lights');
  expect(await kept()).not.toContain('The Lamp Room');
});

test('a list loaded before a write elsewhere is not kept by a keeper that starts after it', async () => {
  const server = serve();
  const client = createQueryClient();
  await client.fetchQuery(sessionQuery);
  await expect.poll(() => client.getQueryData(OWNER_KEY), IDLE).toBeDefined();
  await client.prefetchInfiniteQuery(watchlistQuery);
  server.entries = [entry(1, 'The Lamp Room')];
  await forgetWritten(id(2));

  keepLibrary(client);

  await expect.poll(keys, IDLE).toContain('["stubs","whole"]');
  expect(await kept()).not.toContain('Silt');
  expect(JSON.stringify(client.getQueryData(['stubs', 'want']) ?? null)).not.toContain('Silt');
});

test('a tab that finds itself behind when it keeps something drops it and reads again', async () => {
  const server = serve();
  await visit();
  const { screen, client } = await openKeeping();
  server.entries = [entry(3, 'Ferry Lights')];
  await forgetWritten(id(1));

  client.setQueryData(['preferences'], { timeZone: 'UTC' });

  await expect.element(shown(screen, 'Ferry Lights'), IDLE).toBeVisible();
  expect(shown(screen, 'The Lamp Room').elements()).toEqual([]);
});

test('where a refusal cannot be noted, what was kept is cleared', async () => {
  serve();
  await visit();
  const put = IDBObjectStore.prototype.put;
  let isFailing = true;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    ...given
  ) {
    const request = put.apply(this, given);
    // Given up by the browser, as where there is no room to write it.
    if (this.name === 'changes' && isFailing) {
      isFailing = false;
      this.transaction.abort();
    }
    return request;
  });

  await noteEnded('first', true);

  expect(await records()).toEqual([]);
});

/** Everything that is kept, and what is noted beside it. */
const device = async () => ({
  records: await records(),
  held: await transact<Held>('readonly', (_library, changes, keep) => {
    const request = changes.get('held');
    request.onsuccess = () => keep(request.result);
  }),
  leaving: localStorage.getItem('counterfoil-leaving'),
});

/** The message's Undo button, as after any write. */
const undoButton = async (client: QueryClient) => {
  const screen = await render(
    <QueryClientProvider client={client}>
      <SavedActions
        saved={{ message: 'Saved.', writeIds: ['one'] }}
        onSaid={() => {}}
        onClose={() => {}}
      />
    </QueryClientProvider>,
  );
  return screen.getByRole('button', { name: m.undo(), exact: true });
};

const writer = async (client: QueryClient) =>
  (
    await renderHook(useWrite, {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    })
  ).result.current;

const lost = () => Promise.reject(new TypeError('Failed to fetch'));

/** The notes of writes that are not known to be seen to. */
const notes = async () => Object.keys((await device()).held?.doubts ?? {});

/** The clock moves on, for the server too. */
function pass(ms: number) {
  const now = Date.now.bind(Date);
  vi.spyOn(Date, 'now').mockImplementation(() => now() + ms);
}

/** Long enough for any request to be given up, and for the server to be done with it. */
const LONG = 200_000;

const contact = () => {
  dispatchEvent(new Event('online'));
  document.dispatchEvent(new Event('visibilitychange'));
};

/** A page that is closed does nothing more to the device. */
function freezeDevice() {
  const never = {} as IDBOpenDBRequest;
  return [
    vi.spyOn(indexedDB, 'open').mockReturnValue(never),
    vi.spyOn(indexedDB, 'deleteDatabase').mockReturnValue(never),
  ];
}

const done = () => Promise.resolve(Response.json({}));

test.for([
  ['before the request has left', false, false],
  ['while the answer is awaited', true, false],
  ['once it is answered, before anything is applied', true, true],
] as const)('a page closed %s is in doubt at the next start', async ([, isDone, isAnswered]) => {
  const server = serve();
  await visit();
  const first = await openKeeping();
  const write = await writer(first.client);
  let noted: string[] = [];
  let frozen: ReturnType<typeof freezeDevice> = [];

  void write(
    {},
    async () => {
      noted = await notes();
      // Deleted by the write, where it got that far.
      if (isDone) server.entries = [entry(1, 'The Lamp Room')];
      frozen = freezeDevice();
      return isAnswered ? done() : new Promise<Response>(() => {});
    },
    id(2),
  );
  await expect.poll(() => frozen.length).toBe(2);
  await cleanup();
  closeTabs();
  await wait();
  for (const spy of frozen) spy.mockRestore();
  expect(noted).toHaveLength(1);
  const { client } = await openKeeping();
  await wait();

  // Read at the start, which is too soon to say what became of the write.
  expect(await notes()).toEqual(noted);
  pass(LONG);
  contact();

  await expect.poll(notes, IDLE).toEqual([]);
  expect((await keptWhole()).includes('Silt')).toBe(!isDone);
  expect(wholeOf(client).includes('Silt')).toBe(!isDone);
});

test('an answered write leaves no note, and leaves that of another', async () => {
  const server = serve();
  await visit();
  const { client } = await openKeeping();
  server.isDown = true;
  await (await writer(client))({ first: true }, lost);
  const [unanswered] = await notes();
  server.isDown = false;

  await (await writer(client))({}, done);
  await wait();

  expect(await notes()).toEqual([unanswered]);
});

test('a write without an answer stays in doubt for 30 seconds, whatever is read', async () => {
  const server = serve();
  await visit();
  const { client } = await openKeeping();
  await (await writer(client))({}, lost);

  contact();
  await wait();
  expect(await notes()).toHaveLength(1);
  // It lands late.
  server.entries = [entry(1, 'The Lamp Room')];
  pass(31_000);
  contact();

  await expect.poll(notes, IDLE).toEqual([]);
  expect(await keptWhole()).not.toContain('Silt');
});

test('a doubt that was noted while the clock was a year ahead is settled at the next contact', async () => {
  const server = serve();
  await visit();
  const { client } = await openKeeping();
  await (await writer(client))({}, lost);
  await transact('readwrite', (_library, changes) => {
    const request = changes.get('held');
    request.onsuccess = () => {
      const [note = ''] = Object.keys(request.result.doubts);
      changes.put({ ...request.result, doubts: { [note]: Date.now() + 365 * 86_400_000 } }, 'held');
    };
  });
  server.entries = [entry(1, 'The Lamp Room')];

  contact();

  await expect.poll(notes, IDLE).toEqual([]);
  expect(await keptWhole()).not.toContain('Silt');
});

test.for([
  [
    'is given up, and gives back what was there',
    async (client: QueryClient, server: ReturnType<typeof serve>) => {
      // No later read can be had, which would settle it.
      server.isWholeDown = true;
      await client.cancelQueries({ queryKey: WHOLE_KEY });
    },
  ],
  [
    'is overtaken by a write',
    async () =>
      transact('readwrite', (_library, changes) => {
        const request = changes.get('held');
        request.onsuccess = () => changes.put({ ...request.result, written: 7 }, 'held');
      }),
  ],
] as const)('a read that %s settles nothing', async ([, meanwhile]) => {
  const server = serve();
  await visit();
  const { client } = await openKeeping();
  await (await writer(client))({}, lost);
  await wait();
  const before = await keptWhole();
  server.entries = [entry(1, 'The Lamp Room')];
  let open = () => {};
  server.gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  pass(LONG);
  document.dispatchEvent(new Event('visibilitychange'));
  await expect.poll(() => client.getQueryState(WHOLE_KEY)?.fetchStatus).toBe('fetching');

  await meanwhile(client, server);
  open();
  await wait();

  expect(await notes()).toHaveLength(1);
  expect(await keptWhole()).toBe(before);
});

test('where the note cannot be written, the kept library is dropped and the write goes on', async () => {
  const server = serve();
  await visit();
  const { client } = await openKeeping();
  const put = IDBObjectStore.prototype.put;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    ...given
  ) {
    const { doubts } = given[0] as Held;
    const request = put.apply(this, given);
    // As a full disk has it: the transaction is undone.
    if (doubts && Object.keys(doubts).length > 0) this.transaction.abort();
    return request;
  });
  const send = vi.fn(() => {
    server.isDown = true;
    return lost();
  });

  await (await writer(client))({}, send);
  await wait();

  expect(send).toHaveBeenCalled();
  expect(await records()).toEqual([]);
  expect(client.getQueryData(WHOLE_KEY)).toBeUndefined();
});

test.for([
  [
    'Delete everything, offline',
    '/settings/delete',
    () => goOffline(),
    () => [m.delete_action(), m.delete_confirm()],
  ],
  [
    'a sign-out that is refused',
    '/settings',
    (server: ReturnType<typeof serve>) => {
      server.signOut = () =>
        Response.json({ error: { code: 'wrong_origin', message: 'No.' } }, { status: 403 });
    },
    () => ['Sign out'],
  ],
] as const)(
  '%s keeps the mark of an earlier sign-out without an answer',
  async ([, address, arrange, button]) => {
    const server = serve();
    await visit();
    const { screen } = await open(address);
    const [first = '', ...more] = button();
    await expect.element(screen.getByRole('button', { name: first, exact: true })).toBeVisible();
    await wait();
    localStorage.setItem('counterfoil-leaving', 'sign-out');
    arrange(server);

    for (const name of [first, ...more]) {
      await screen.getByRole('button', { name, exact: true }).click();
    }
    await wait();

    expect(localStorage.getItem('counterfoil-leaving')).toBe('sign-out');
  },
);

test.for([
  ['a write to one title', async (client: QueryClient) => (await writer(client))({}, lost, id(2))],
  ['a write to more than one', async (client: QueryClient) => (await writer(client))({}, lost)],
  ['Undo', async (client: QueryClient) => (await undoButton(client)).click()],
  ['signing out', () => signOut().catch(() => {})],
  ['removing a passkey', () => removePasskey('one', () => {}).catch(() => {})],
  ['ending a session', () => endSessionRequest('other').catch(() => {})],
  [
    'deleting everything',
    () => deleteEverything(new AbortController().signal, () => {}).catch(() => {}),
  ],
] as const)('offline, %s sends nothing and leaves what is kept as it was', async ([, press]) => {
  serve();
  await visit();
  const { client } = await openKeeping();
  await wait();
  const before = await device();
  const sent = vi.spyOn(window, 'fetch');
  goOffline();

  await press(client);
  await wait();

  expect(sent).not.toHaveBeenCalled();
  expect(await device()).toEqual(before);
  // And nothing has waited to be sent once there is a connection.
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  onlineManager.setOnline(true);
  dispatchEvent(new Event('online'));
  await wait();
  const writes = sent.mock.calls.filter(
    ([url, init]) => (init?.method ?? 'GET') !== 'GET' && !String(url).endsWith('/search'),
  );
  expect(writes).toEqual([]);
});

test('offline, the Sign out button says that it needs a connection and keeps all', async () => {
  serve();
  await visit();
  const { screen } = await open('/settings');
  await expect.element(screen.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await wait();
  const before = await device();
  goOffline();

  await screen.getByRole('button', { name: 'Sign out' }).click();

  await expect.element(screen.getByText(m.failure_offline())).toBeVisible();
  expect(await device()).toEqual(before);
});

test.for([
  ['to one title', id(2)],
  ['to more than one', undefined],
] as const)(
  'a write %s that gets no answer keeps the library, and reads it again at the next contact',
  async ([, of]) => {
    const server = serve();
    await visit();
    const { client } = await openKeeping();
    server.isDown = true;

    await (await writer(client))({}, lost, of);
    await wait();

    expect(await keptWhole()).toContain('Silt');
    expect(await notes()).toHaveLength(1);
    // It was done after all.
    server.entries = [entry(1, 'The Lamp Room')];
    server.isDown = false;
    pass(LONG);
    contact();

    await expect.poll(keptWhole, IDLE).not.toContain('Silt');
    await expect.poll(notes).toEqual([]);
    expect(await keptWhole()).toContain('The Lamp Room');
  },
);

test('while in doubt and the server cannot be read, the library stays kept', async () => {
  const server = serve();
  await visit();
  const { client } = await openKeeping();
  server.isDown = true;
  await (await writer(client))({}, lost);
  await cleanup();
  closeTabs();
  goOffline();

  const { screen } = await open();

  await expect.element(shown(screen, 'The Lamp Room')).toBeVisible();
  expect(await keptWhole()).toContain('Silt');
});

test('a tab that finds itself behind while offline drops only once it has a connection', async () => {
  const server = serve();
  await visit();
  const { client } = await openKeeping();
  goOffline();
  // Another tab wrote, and its word never came.
  await transact('readwrite', (_library, changes) => {
    const request = changes.get('held');
    request.onsuccess = () => changes.put({ ...request.result, written: 7 }, 'held');
  });
  server.entries = [entry(1, 'The Lamp Room')];

  document.dispatchEvent(new Event('visibilitychange'));
  await wait();

  expect(wholeOf(client)).toContain('Silt');
  expect(await keptWhole()).toContain('Silt');
  vi.restoreAllMocks();
  onlineManager.setOnline(true);
  dispatchEvent(new Event('online'));

  await expect.poll(() => wholeOf(client), IDLE).not.toContain('Silt');
  await expect.poll(keptWhole, IDLE).not.toContain('Silt');
});

test('a sign-out that gets no answer says what will become of the device', async () => {
  const server = serve();
  await visit();
  server.signOut = () => {
    throw new TypeError('Failed to fetch');
  };
  const { screen } = await open('/settings');

  await screen.getByRole('button', { name: 'Sign out' }).click();

  await expect.element(screen.getByText(m.sign_out_unsure())).toBeVisible();
  expect(localStorage.getItem('counterfoil-leaving')).not.toBeNull();
});

test('offline, Up next that was never opened is shown from the whole library', async () => {
  const server = serve();
  await visit();
  server.isDown = true;
  goOffline();

  const { screen } = await open('/up-next');

  await expect.element(shown(screen, 'Silt')).toBeVisible();
  expect(await keys()).not.toContain('["stubs","want"]');
});

test('a read that something awaits fails at once offline, also beside one that waits', async () => {
  serve();
  const client = createQueryClient();
  goOffline();
  // As a screen that is open asks, which then waits for the network.
  client.prefetchQuery(preferencesQuery);

  await expect(client.ensureQueryData(preferencesQuery)).rejects.toThrow(m.failure_offline());
  await expect(client.fetchQuery({ ...preferencesQuery, staleTime: 0 })).rejects.toThrow(
    m.failure_offline(),
  );
});

test('the preferences are kept with the library, through a write that is not answered too', async () => {
  const server = serve();
  await visit();
  expect(await keys()).toContain('["preferences"]');
  const { client } = await openKeeping();
  server.isDown = true;

  await (await writer(client))({}, lost);
  server.isDown = false;
  pass(LONG);
  contact();
  await expect.poll(notes, IDLE).toEqual([]);

  expect(await keys()).toContain('["preferences"]');
});

test('a write to more than one leaves the preferences kept', async () => {
  const server = serve();
  await visit();
  const { client } = await openKeeping();
  server.isWholeDown = true;

  await refreshLibrary(client);

  expect(await keys()).toContain('["preferences"]');
});

test('without the preferences, the copy is dated with the name of the time zone', async () => {
  const server = serve();
  server.isPreferencesDown = true;
  await visit();
  server.isDown = true;
  goOffline();

  const { screen } = await open();

  await expect
    .element(screen.getByText(/as it was today at \d\d?:\d\d(\s?[AP]M)? (GMT|UTC|[A-Z]{3,4})/))
    .toBeVisible();
});

test('the copy is as old as the oldest of what is shown', async () => {
  const server = serve();
  await visit();
  // One of the lists of the screen was read two days before the rest.
  const early = Date.now() - 2 * DAY;
  await transact('readwrite', (library) => {
    const request = library.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      if (cursor.value.key[1] === 'watched') cursor.update({ ...cursor.value, at: early });
      cursor.continue();
    };
  });
  server.isDown = true;
  goOffline();

  const { screen } = await open();

  await expect.element(screen.getByText(/as it was on .+ at /)).toBeVisible();
});

test('a request without an answer is given up after 20 seconds', async () => {
  vi.stubGlobal(
    'fetch',
    (_path: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      }),
  );
  const limit = new AbortController();
  const timed = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal);
  const asked = fetchWithSession('/api/sign-out', { method: 'POST' });

  expect(timed).toHaveBeenCalledWith(20_000);
  limit.abort(new DOMException('Too long', 'TimeoutError'));

  await expect(asked).rejects.toThrow('Too long');
});

test('the start after a sign-out without an answer says that the device was cleared', async () => {
  const server = serve();
  await visit();
  server.signOut = () => {
    server.isSignedIn = false;
    throw new TypeError('Failed to fetch');
  };
  const first = await open('/settings');
  await first.screen.getByRole('button', { name: 'Sign out' }).click();
  await expect.element(first.screen.getByText(m.sign_out_unsure())).toBeVisible();
  await cleanup();
  closeTabs();

  const { screen } = await open();

  await expect.element(screen.getByText(m.cleared_on_sign_out())).toBeVisible();
  expect(await records()).toEqual([]);
});

test('offline, a time zone that is chosen is said not to have been changed', async () => {
  serve();
  await visit();
  const { screen } = await open('/settings');
  const change = screen.getByRole('button', { name: m.time_zone_change() });
  await expect.element(change).toBeVisible();
  goOffline();

  await change.click();
  await screen.getByRole('button', { name: m.time_zone_save() }).click();

  await expect.element(screen.getByText(m.failure_offline())).toBeVisible();
});

test('offline, says how old the copy is', async () => {
  const server = serve();
  await visit();
  server.isDown = true;
  goOffline();

  const { screen } = await open();

  await expect
    .element(screen.getByText(/^You are offline\. This is your library as it was today at /))
    .toBeVisible();
});

test('offline, a session that has run out says that signing in needs a connection', async () => {
  const server = serve();
  await visit();
  const { screen } = await openKeeping();
  server.isDown = true;
  goOffline();

  const later = Date.now() + 40 * DAY;
  vi.spyOn(Date, 'now').mockReturnValue(later);
  // Not `online`, which would tell the app that there is a connection.
  document.dispatchEvent(new Event('visibilitychange'));

  await expect.element(screen.getByText(m.sign_in_offline())).toBeVisible();
});

test('offline after the server ended the session, this device can still be cleared', async () => {
  const server = serve();
  await visit();
  await noteEnded(server.sessionId, true);
  server.isDown = true;
  goOffline();

  const { screen } = await open();
  await screen.getByRole('button', { name: m.clear_device() }).click();

  await expect.poll(records).toEqual([]);
  await wait();
  expect(screen.getByText(m.clear_unfinished()).elements()).toEqual([]);
});

test('a write that lists nothing reads nothing of the whole library', async () => {
  const server = serve();
  await visit();
  const { client } = await openKeeping();
  server.reads = [];

  await refreshLibrary(client, null);
  await wait();

  expect(server.reads).toEqual([]);
  expect(await keptWhole()).toContain('Silt');
});

test('an answer for a title that was written to again since is not put back', async () => {
  const server = serve();
  await visit();
  const { client } = await openKeeping();
  server.reads = [];
  let release = () => {};
  server.listedGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await refreshLibrary(client, id(2));
  await expect.poll(() => server.reads, IDLE).toEqual([`listed ${id(2)}`]);
  server.entries = [entry(1, 'The Lamp Room')];
  await refreshLibrary(client, id(2));
  await expect.poll(() => server.reads.length, IDLE).toBe(2);

  release();
  await wait();

  expect(wholeOf(client)).not.toContain('Silt');
  expect(await keptWhole()).not.toContain('Silt');
});

test.for([
  ['to one title', id(2)],
  ['to more than one', undefined],
] as const)('after a write %s in one tab, another drops it too', async ([, of]) => {
  const server = serve();
  await visit();
  const first = await openKeeping();
  const second = await openKeeping();
  server.entries = [entry(1, 'The Lamp Room')];

  await refreshLibrary(first.client, of);

  await expect.poll(() => wholeOf(second.client), IDLE).not.toContain('Silt');
  await wait();
  expect(wholeOf(second.client)).not.toContain('Silt');
  expect(await kept()).not.toContain('Silt');
});

test('a tab that has not yet heard of a write elsewhere puts nothing back', async () => {
  serve();
  await visit();
  const { client } = await openKeeping();
  // Until its keeper has started, which what the visit kept does not say.
  await wait();
  // As another tab's write leaves the device, with its word to this one still on the way.
  await forgetWritten(id(2));

  client.setQueryData(['stubs', 'want'], { pages: [{ items: [entry(2, 'Silt', 'want')] }] });
  await wait();

  expect(await kept()).not.toContain('Silt');
});

/** The two lists that public/theme.js asks for before the app is there. */
const AHEAD = ['{"statuses":["watching","paused"]}', '{"statuses":["watched"],"order":"latest"}'];

/** Their answers, as they stood when the page started. */
function askedAhead(items: object[]) {
  window.ahead = Object.fromEntries(
    AHEAD.map((body) => [
      `/api/stubs/search${body}`,
      Promise.resolve(
        Response.json({ items: body.includes('"watched"') ? items : [], next: null }),
      ),
    ]),
  );
}

test('what was asked ahead is not used after a write since the page started', async () => {
  const server = serve();
  server.entries = [entry(1, 'The Lamp Room'), entry(3, 'Ferry Lights')];
  await visit();
  askedAhead(server.entries);
  // Another tab deletes a title, after the answer left the server.
  server.entries = [entry(3, 'Ferry Lights')];
  await forgetWritten(id(1));

  const { screen } = await open();
  await expect.element(shown(screen, 'Ferry Lights')).toBeVisible();
  await wait();

  expect(shown(screen, 'The Lamp Room').elements()).toEqual([]);
  expect(await kept()).not.toContain('The Lamp Room');
});

test('an ordinary start uses what was asked ahead, and asks for it once', async () => {
  const server = serve();
  await visit();
  // The last write was before this page started.
  await forgetWritten(null);
  await transact('readwrite', (_library, changes) => {
    const request = changes.get('held');
    request.onsuccess = () =>
      changes.put({ ...request.result, wroteAt: performance.timeOrigin - 1000 }, 'held');
  });
  askedAhead(server.entries);
  server.lists = [];

  const { screen } = await open();
  await expect.element(shown(screen, 'The Lamp Room')).toBeVisible();
  await wait();

  expect(server.lists.filter((body) => AHEAD.includes(body))).toEqual([]);
});

test('while the check after signing in runs, the button is busy', async () => {
  const server = serve();
  usePasskey();
  await visit();
  const { screen } = await open();
  await expect.element(shown(screen, 'The Lamp Room')).toBeVisible();
  server.isSignedIn = false;
  dispatchEvent(new Event('focus'));
  await expect.element(signInButton(screen)).toBeVisible();
  let release = () => {};
  server.checkGate = new Promise<void>((resolve) => {
    release = resolve;
  });

  await signInButton(screen).click();

  // Signed in, as far as the passkey goes, and not yet heard whose library it is.
  await expect.poll(() => server.isSignedIn).toBe(true);
  await wait();
  await expect.element(signInButton(screen)).toHaveAttribute('aria-busy', 'true');
  release();
  await expect.element(shown(screen, 'The Lamp Room')).toBeVisible();
});

test('a sign-out that is turned away for asking too often is finished at the next start', async () => {
  const server = serve();
  await visit();
  server.signOut = () =>
    Response.json({ error: { code: 'too_many_attempts', message: 'No.' } }, { status: 429 });
  const { screen } = await open('/settings');

  await screen.getByRole('button', { name: 'Sign out' }).click();

  await expect.element(screen.getByRole('button', { name: 'Sign out' })).toBeEnabled();
  await wait();
  expect(localStorage.getItem('counterfoil-leaving')).toBe('sign-out');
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

  await expect.element(screen.getByText(m.sign_out_unsure())).toBeVisible();
  expect(localStorage.getItem('counterfoil-leaving')).toBe('sign-out');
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

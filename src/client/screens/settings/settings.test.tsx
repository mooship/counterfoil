import { onlineManager } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { App } from '../../app.tsx';
import { loadTimeZone } from './load-time-zone.ts';
import '../../design/global.css.ts';
import { createAppRouter } from '../../frame/routes.tsx';
import { SLOW_AFTER } from '../../frame/use-fetched.ts';
import { createQueryClient } from '../../server/queries.ts';

vi.mock('./load-time-zone.ts', async (original) => {
  const real = await original<typeof import('./load-time-zone.ts')>();
  return { ...real, loadTimeZone: vi.fn(real.loadTimeZone) };
});

beforeEach(async () => {
  await page.viewport(430, 932);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  onlineManager.setOnline(true);
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.style.fontSize = '';
});

const now = new Date('2026-12-24T12:00:00.000Z');
const HOUR = 3_600_000;
const ago = (hours: number) => new Date(now.getTime() - hours * HOUR).toISOString();

// Everything here is invented.
const silt = { titleId: 'silt', name: 'Silt', kind: 'series', year: 2023, endYear: null };
const stub = {
  status: 'watched',
  rating: 9,
  reaction: null,
  whereWatched: null,
  tags: [],
  colour: null,
};

type Change = { id: string; writeId: string | null; undoneAt: string | null } & Record<
  string,
  unknown
>;

const changed = (id: string, hours: number, over: Record<string, unknown> = {}): Change => ({
  id,
  writeId: `write-${id}`,
  actor: 'assistant',
  clientId: 'app',
  clientName: 'Example assistant',
  operation: 'update_stub',
  entity: 'stub',
  entityId: 'stub-1',
  before: stub,
  after: { ...stub, rating: 6 },
  createdAt: ago(hours),
  undoneAt: null,
  title: silt,
  ...over,
});

const byOwner = { actor: 'owner', clientId: null, clientName: null };

const rule = (id: string, kind: string, text: string, active = true) => ({
  id,
  kind,
  text,
  active,
  createdAt: ago(9),
  updatedAt: ago(9),
});

const app = (id: string, clientName: string, over: object = {}) => ({
  id,
  clientName,
  redirectHost: 'claude.ai',
  scopes: ['library:read', 'library:write'],
  connectedAt: ago(200),
  lastUsedAt: ago(1),
  expiresAt: ago(-200),
  ...over,
});

function library() {
  return {
    session: true,
    timeZone: 'Pacific/Auckland',
    passkeys: [
      { id: 'phone', name: 'Phone', createdAt: ago(900), lastUsedAt: ago(2) },
      { id: 'laptop', name: 'Laptop', createdAt: ago(800), lastUsedAt: null as string | null },
    ],
    sessions: [
      { id: 'there', passkeyId: 'laptop', isCurrent: false },
      { id: 'here', passkeyId: 'phone', isCurrent: true },
    ].map((session) => ({
      ...session,
      createdAt: ago(48),
      lastUsedAt: ago(24),
      expiresAt: ago(-400),
    })),
    apps: [
      app('app', 'Example assistant'),
      app('reader', 'Reader', { scopes: ['library:read'], lastUsedAt: null }),
    ],
    rules: [
      rule('heists', 'avoid', 'no heists'),
      rule('sea', 'prefer', 'films by the sea'),
      rule('dogs', 'avoid', 'no sad dogs', false),
    ],
    changes: [changed('newest', 1), changed('older', 30, byOwner)],
    next: null as string | null,
    jobs: [] as object[],
    backup: { takenAt: ago(48) as string | null, isOverdue: false },
  };
}

type Sent = { method: string; path: string; body: unknown; key: string | null };
type Answer = Response | Promise<Response>;

const refuse = (status: number, error: object) => Response.json({ error }, { status });
const done = () => new Response(null, { status: 204 });

/** A server that holds these, and can be told to answer one request otherwise. */
function serve(over: Partial<ReturnType<typeof library>> = {}) {
  const state = { ...library(), ...over };
  const sent: Sent[] = [];
  const instead = new Map<string, (url: URL) => Answer | undefined>();

  const reads: Record<string, () => object> = {
    '/api/preferences': () => ({ timeZone: state.timeZone }),
    '/api/settings/backup': () => state.backup,
    '/api/import': () => ({ isLibraryEmpty: true, waiting: 'left-behind', finished: null }),
    '/api/passkeys': () => ({ passkeys: state.passkeys }),
    '/api/sessions': () => ({ sessions: state.sessions }),
    '/api/connected-apps': () => ({ connectedApps: state.apps }),
    '/api/changes': () => ({ items: state.changes, next: state.next }),
    '/api/about': () => ({
      version: '1.2.3',
      sources: [
        {
          source: 'tvmaze',
          name: 'TVmaze',
          licence: 'CC-BY-SA-4.0',
          licenceUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
          url: 'https://www.tvmaze.com/',
        },
      ],
      jobs: state.jobs,
    }),
  };

  const writes: Record<string, (body: never) => Answer> = {
    'PUT /api/preferences': ({ timeZone }: { timeZone: string }) => {
      state.timeZone = timeZone;
      return Response.json({ timeZone });
    },
    'POST /api/changes/undo': ({ changeId }: { changeId: string }) => {
      state.changes = state.changes.map((change) =>
        change.id === changeId ? { ...change, undoneAt: ago(0) } : change,
      );
      return Response.json({ writeId: 'undo' });
    },
    'POST /api/taste-rules': (body: { id?: string }) => {
      const { seen: _, ...fields } = body as { id?: string; seen?: object };
      state.rules = body.id
        ? state.rules.map((one) => (one.id === body.id ? { ...one, ...fields } : one))
        : [...state.rules, { ...rule('new', 'avoid', ''), ...fields }];
      return Response.json({ rule: {}, writeId: 'write' });
    },
    'POST /api/sign-out': () => {
      state.session = false;
      return done();
    },
    'POST /api/passkeys/addition-options': () => Response.json({ options: { challenge: 'AAAA' } }),
    'POST /api/passkeys/deletion-options': () => Response.json({ options: { challenge: 'AAAA' } }),
    'POST /api/passkeys/options': () =>
      Response.json({
        options: {
          challenge: 'AAAA',
          rp: { name: 'Stubs' },
          user: { id: 'AAAA', name: 'Stubs', displayName: 'Stubs' },
          pubKeyCredParams: [],
        },
      }),
    'POST /api/passkeys': ({ name }: { name: string }) => {
      state.passkeys = [...state.passkeys, { id: name, name, createdAt: ago(0), lastUsedAt: null }];
      return new Response(null, { status: 201 });
    },
  };

  function remove(path: string): Answer {
    const [, , list, id] = path.split('/');
    if (list === 'passkeys') {
      state.passkeys = state.passkeys.filter((one) => one.id !== id);
      state.sessions = state.sessions.filter((one) => one.passkeyId !== id);
      state.session = state.sessions.some(({ isCurrent }) => isCurrent);
    }
    if (list === 'sessions') state.sessions = state.sessions.filter((one) => one.id !== id);
    if (list === 'connected-apps') state.apps = state.apps.filter((one) => one.id !== id);
    return done();
  }

  vi.stubGlobal('fetch', async (address: string, init: RequestInit = {}) => {
    const url = new URL(address, location.origin);
    const path = url.pathname;
    const method = init.method ?? 'GET';
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    if (method !== 'GET') {
      sent.push({ method, path, body, key: new Headers(init.headers).get('Idempotency-Key') });
    }
    const other = instead.get(`${method} ${path}`)?.(url);
    if (other) return other;
    if (!state.session && path === '/api/auth/session') return new Response(null, { status: 204 });
    if (!state.session) return refuse(401, { code: 'not_signed_in', message: 'Sign in.' });
    if (method === 'DELETE') return remove(path);
    if (path === '/api/taste-rules' && method === 'GET') {
      const active = url.searchParams.get('active') !== 'false';
      return Response.json({
        items: state.rules.filter((one) => one.active === active),
        next: null,
      });
    }
    const write = writes[`${method} ${path}`];
    if (write) return write(body as never);
    return Response.json(reads[path]?.() ?? { items: [], next: null });
  });
  return { state, sent, instead };
}

const bytes = new Uint8Array([1]).buffer;
const credential = (response: object) =>
  ({
    id: 'AQ',
    rawId: bytes,
    type: 'public-key',
    response: { clientDataJSON: bytes, ...response },
    getClientExtensionResults: () => ({}),
  }) as unknown as Credential;

const usePasskey = () =>
  vi
    .spyOn(navigator.credentials, 'get')
    .mockResolvedValue(credential({ authenticatorData: bytes, signature: bytes }));

async function open(address: string) {
  const history = createMemoryHistory({ initialEntries: [address] });
  const queryClient = createQueryClient();
  const screen = await render(
    <App router={createAppRouter({ history })} queryClient={queryClient} />,
  );
  return { screen, history, queryClient };
}

type Screen = Awaited<ReturnType<typeof open>>['screen'];
const heading = (screen: Screen, name: string) =>
  screen.getByRole('heading', { level: 1, name, exact: true });
const button = (screen: Screen, name: string | RegExp) => screen.getByRole('button', { name });
/** The one in the open sheet. */
const confirm = (screen: Screen, name: string) =>
  screen.getByRole('dialog').getByRole('button', { name });

const sections = [
  ['Taste rules', '/settings/taste-rules'],
  ['Activity', '/settings/activity'],
  ['Claude and other apps', '/settings/apps'],
  ['Passkeys and sessions', '/settings/passkeys'],
  ['Export', '/settings/export'],
  ['Import', '/settings/import'],
  ['About', '/settings/about'],
  ['Delete everything', '/settings/delete'],
] as const;

test('About leads to the source and the licence of the copy that is running', async () => {
  serve();

  const { screen } = await open('/settings/about');

  await expect
    .element(screen.getByRole('link', { name: 'Source code' }))
    .toHaveAttribute('href', '/source');
  await expect
    .element(screen.getByRole('link', { name: 'Licence: AGPL-3.0-only' }))
    .toHaveAttribute('href', '/source/licence');
});

test('About leads to the notices of the code and fonts of others', async () => {
  serve();

  const { screen } = await open('/settings/about');

  await expect
    .element(screen.getByRole('link', { name: 'Third-party notices' }))
    .toHaveAttribute('href', '/third-party-notices.txt');
  // In its own window, an installed app would show the file with no way back.
  await expect
    .element(screen.getByRole('link', { name: 'Third-party notices' }))
    .toHaveAttribute('target', '_blank');
});

test.for(sections)('%s has a page of its own, and a way back', async ([name, address]) => {
  serve();
  const { screen, history } = await open('/settings');

  await screen
    .getByRole('main')
    .getByRole('link', { name: new RegExp(`^${name}`) })
    .click();

  await expect.element(heading(screen, name)).toHaveFocus();
  expect(history.location.pathname).toBe(address);
  const tab = screen.getByRole('navigation').getByRole('link', { name: 'Settings' });
  // Marked, though the page that is open is another.
  await expect.element(tab).toHaveAttribute('aria-current', 'true');
  const row = screen.getByRole('main').getByRole('link', { name: new RegExp(`^${name}`) });
  history.back();
  await expect.element(row).toHaveFocus();
  history.forward();
  await expect.element(heading(screen, name)).toHaveFocus();
  await screen.getByRole('link', { name: 'Back to Settings' }).click();
  await expect.element(row).toHaveFocus();
  expect(history.location.pathname).toBe('/settings');
});

test('Back returns to Settings where it was', async () => {
  await page.viewport(320, 400);
  serve();
  const { screen } = await open('/settings');
  const about = screen.getByRole('main').getByRole('link', { name: /^About/ });
  await expect.element(about).toBeVisible();
  about.element().scrollIntoView({ block: 'center' });
  const place = window.scrollY;
  expect(place).toBeGreaterThan(0);
  // The frame has been told of it.
  await new Promise((done) => requestAnimationFrame(done));

  (about.element() as HTMLElement).click();
  await expect.element(heading(screen, 'About')).toHaveFocus();
  expect(window.scrollY).toBe(0);
  await screen.getByRole('link', { name: 'Back to Settings' }).click();

  await expect.element(about).toHaveFocus();
  expect(window.scrollY).toBe(place);
});

test('the pages of Settings are reached by keyboard', async () => {
  serve();
  const { screen } = await open('/settings');
  const first = screen.getByRole('main').getByRole('link', { name: /^Taste rules/ });
  await expect.element(first).toBeVisible();

  (first.element() as HTMLElement).focus();
  await userEvent.tab();
  await userEvent.keyboard('{Enter}');

  await expect.element(heading(screen, 'Activity')).toHaveFocus();
});

/** Settings with a clock that only the test moves, up to the code of the time zone. */
async function openWithStillClock() {
  // Had already, so that the wait for it cannot use up the time that the clock measures.
  await loadTimeZone();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const { screen } = await open('/settings');
  // React holds back a screen that was slow to fetch, by the same clock.
  await turnUntil(() => screen.getByText(/^It decides what day it is/).query() !== null, 20);
  return screen;
}

async function turnUntil(done: () => boolean, step = 0) {
  while (!done()) {
    await vi.advanceTimersByTimeAsync(step);
    await new Promise(requestAnimationFrame);
  }
}

// The sizes at which the room that was once kept for the time zone was not what it took.
test.for([
  [430, ''],
  [430, '200%'],
  [320, ''],
  [1280, ''],
] as const)(
  'at %ipx %s nothing on the screen moves when the time zone arrives',
  async ([width, fontSize]) => {
    await page.viewport(width, 932);
    document.documentElement.style.fontSize = fontSize;
    const { instead } = serve();
    // Another than the device's, which is offered, on a line of its own where the screen is narrow.
    const { timeZone } = new Intl.DateTimeFormat().resolvedOptions();
    const saved = timeZone === 'Pacific/Auckland' ? 'Europe/London' : 'Pacific/Auckland';
    let answer = () => {};
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    instead.set('GET /api/preferences', () => held.then(() => Response.json({ timeZone: saved })));
    // The code of the part has come, and its answer has not.
    const screen = await openWithStillClock();
    await document.fonts.ready;
    const there = screen.getByRole('main').getByRole('heading').elements();
    const tops = () => there.map((each) => Math.round(each.getBoundingClientRect().top));
    const before = tops();

    answer();

    await expect.element(button(screen, /^Use this device/)).toBeVisible();
    await expect.element(screen.getByRole('button', { name: 'Sign out' })).toBeVisible();
    expect(tops()).toEqual(before);
  },
);

test('what is under the time zone is there when that cannot be had', async () => {
  const { instead } = serve();
  instead.set('GET /api/preferences', () => Promise.reject(new TypeError('Failed to fetch')));
  const { screen } = await open('/settings');

  await expect.element(screen.getByRole('button', { name: 'Sign out' })).toBeVisible();
});

test('what is under the time zone is there without a network', async () => {
  serve();
  onlineManager.setOnline(false);
  const { screen } = await open('/settings');

  await expect.element(screen.getByRole('button', { name: 'Sign out' })).toBeVisible();
});

test('the time zone is chosen from a list, and Back closes it without a change', async () => {
  const { state, sent } = serve();
  const { screen, history, queryClient } = await open('/settings');
  queryClient.setQueryData(['titles', 'silt'], {});
  await expect.element(screen.getByText('Time zone now: Pacific/Auckland')).toBeVisible();
  await button(screen, 'Change time zone').click();
  await screen.getByLabelText('Time zone', { exact: true }).selectOptions('America/New York');
  history.back();
  await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
  expect(sent).toEqual([]);

  await button(screen, 'Change time zone').click();
  const list = screen.getByLabelText('Time zone', { exact: true });
  await expect.element(list).toHaveValue('Pacific/Auckland');
  await list.selectOptions('America/New York');
  await button(screen, 'Save time zone').click();

  await expect.element(screen.getByText('Time zone now: America/New York')).toBeVisible();
  await expect.element(screen.getByText('Saved.')).toBeVisible();
  // Titles say which seasons are still to come, which goes by the day it is.
  expect(queryClient.getQueryState(['titles', 'silt'])?.isInvalidated).toBe(true);
  await expect.element(button(screen, 'Change time zone')).toHaveFocus();
  expect(state.timeZone).toBe('America/New_York');
});

test('time zones go by the names of today, whatever the browser or the server calls them', async () => {
  const { state } = serve({ timeZone: 'Asia/Calcutta' });
  const { screen } = await open('/settings');
  await expect.element(screen.getByText('Time zone now: Asia/Kolkata')).toBeVisible();
  await button(screen, 'Change time zone').click();
  const list = screen.getByLabelText('Time zone', { exact: true });
  await expect.element(list).toHaveValue('Asia/Kolkata');
  const names = [...(list.element() as HTMLSelectElement).options].map(({ value }) => value);
  expect(names).toContain('Europe/Kyiv');
  expect(names).not.toContain('Europe/Kiev');
  expect(names).not.toContain('Asia/Calcutta');
  expect(new Set(names).size).toBe(names.length);

  await list.selectOptions('Europe/Kyiv');
  await button(screen, 'Save time zone').click();

  await expect.element(screen.getByText('Time zone now: Europe/Kyiv')).toBeVisible();
  expect(state.timeZone).toBe('Europe/Kyiv');
});

test('a time zone that only the browser knows is said not to be supported', async () => {
  const { instead } = serve();
  instead.set('PUT /api/preferences', () =>
    refuse(400, { code: 'invalid_input', message: 'The request is not valid.' }),
  );
  const { screen } = await open('/settings');

  await button(screen, /^Use this device/).click();

  await expect.element(screen.getByText(/^This time zone is not supported here/)).toBeVisible();
});

test('the time zone of the device is offered if it is another, and taken with one press', async () => {
  const { state } = serve();
  const here = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  const { screen } = await open('/settings');

  await button(screen, /^Use this device/).click();

  await expect.element(screen.getByText('Saved.')).toBeVisible();
  expect(state.timeZone).toBe(here);
  expect(button(screen, /^Use this device/).elements()).toEqual([]);
  await expect.element(screen.getByRole('heading', { name: 'Time zone' })).toHaveFocus();
});

test('a long time zone stays inside its button on a small phone with large text', async () => {
  await page.viewport(320, 640);
  document.documentElement.style.fontSize = '200%';
  serve();
  const { resolvedOptions } = Intl.DateTimeFormat.prototype;
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(function (
    this: Intl.DateTimeFormat,
  ) {
    return { ...resolvedOptions.call(this), timeZone: 'America/Argentina/ComodRivadavia' };
  });
  const { screen } = await open('/settings');

  const offer = button(screen, /^Use this device/);
  await expect.element(offer).toBeVisible();

  const words = document.createRange();
  words.selectNodeContents(offer.element());
  const { left, right } = offer.element().getBoundingClientRect();
  expect(words.getBoundingClientRect().left).toBeGreaterThanOrEqual(left);
  expect(words.getBoundingClientRect().right).toBeLessThanOrEqual(right);
});

/** The words of an element that are drawn on more than one line. */
function brokenWords(element: Element): string[] {
  const nodes = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const broken: string[] = [];
  for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
    for (const word of (node.textContent ?? '').matchAll(/[^\s/_.:-]+/g)) {
      const range = document.createRange();
      range.setStart(node, word.index);
      range.setEnd(node, word.index + word[0].length);
      const lines = new Set([...range.getClientRects()].map(({ top }) => Math.round(top)));
      if (lines.size > 1) broken.push(word[0]);
    }
  }
  return broken;
}

test('a long time zone breaks between its parts on a small phone, not inside a word', async () => {
  await page.viewport(320, 640);
  document.documentElement.style.fontSize = '200%';
  serve({ timeZone: 'America/Argentina/Rio_Gallegos' });
  const { screen } = await open('/settings');
  const now = screen.getByText(/^Time zone now/);
  await expect.element(now).toBeVisible();

  expect(brokenWords(now.element())).toEqual([]);
  expect(brokenWords(button(screen, /^Use this device/).element())).toEqual([]);
});

test('the address of the app breaks between its parts, not inside a word', async () => {
  await page.viewport(320, 640);
  document.documentElement.style.fontSize = '200%';
  serve();
  const { screen } = await open('/settings/apps');
  await expect.element(button(screen, 'Copy address')).toBeVisible();
  const address = document.querySelector('code') as HTMLElement;

  expect(address.textContent).toBe(`${location.origin}/mcp`);
  expect(brokenWords(address)).toEqual([]);
  for (const each of screen.getByText(/^(Address:|.*claude\.)/).elements()) {
    expect(brokenWords(each)).toEqual([]);
  }
});

test('a time zone that was refused stays as it was, and it says why', async () => {
  const { instead } = serve();
  instead.set('PUT /api/preferences', () => Promise.reject(new TypeError('Failed to fetch')));
  const { screen } = await open('/settings');
  await button(screen, 'Change time zone').click();

  await button(screen, 'Save time zone').click();

  await expect
    .element(screen.getByRole('dialog').getByRole('alert'))
    .toMatchTextContent('The server could not be reached.');
  await expect.element(screen.getByText('Time zone now: Pacific/Auckland')).toBeInTheDocument();
});

test('without the time zone, the rest of the first page works, and it can be asked for again', async () => {
  const { instead } = serve();
  instead.set('GET /api/preferences', () => refuse(500, { code: 'internal', message: 'No.' }));
  const { screen } = await open('/settings');
  await expect.element(screen.getByText('Something went wrong on the server.')).toBeVisible();
  await expect.element(button(screen, 'Sign out')).toBeVisible();
  instead.clear();

  await button(screen, 'Try again').click();

  await expect.element(screen.getByText('Time zone now: Pacific/Auckland')).toBeVisible();
});

/** The words of each change that is listed, from the top. */
const rows = (screen: Screen) =>
  screen
    .getByRole('main')
    .getByRole('listitem')
    .elements()
    .map((row) => row.textContent?.replaceAll(/[\u2068\u2069]/g, ''));

test('Activity says what changed and who did it, newest first, by day', async () => {
  serve({
    changes: [
      changed('a', 1),
      changed('b', 2, {
        ...byOwner,
        writeId: null,
        entity: 'taste_rule',
        title: null,
        before: null,
        after: rule('x', 'avoid', 'no heists'),
      }),
      changed('c', 100, { clientName: null }),
    ],
  });

  const { screen } = await open('/settings/activity');

  await expect
    .element(screen.getByRole('heading', { level: 3, name: 'Silt' }).first())
    .toBeVisible();
  const [first, second, third] = rows(screen);
  expect(first).toContain('Rating changed from 9 to 6.');
  expect(first).toContain('The app “Example assistant”, ');
  expect(second).toContain('New: avoid “no heists”');
  expect(second).toContain('You, ');
  expect(third).toContain('An app without a name, ');
  expect(document.body.textContent).not.toMatch(/update_stub|assistant”, undefined|null/);
});

test('a record that was found without being asked is Counterfoil’s own change', async () => {
  const found = { ...byOwner, operation: 'find_record', entity: 'title' };
  serve({ changes: [changed('found', 30, { ...found, before: silt, after: silt })] });

  const { screen } = await open('/settings/activity');

  await expect.element(screen.getByRole('heading', { level: 3, name: 'Silt' })).toBeVisible();
  const [first] = rows(screen);
  expect(first).toContain('Details from Wikidata were added.');
  expect(first).toContain('Counterfoil, ');
  expect(first).not.toContain('You, ');
});

test('undoing says so in the row, and keeps focus there', async () => {
  const { sent } = serve();
  const { screen } = await open('/settings/activity');

  await button(screen, /Undo this change to .*Silt.*Rating changed/)
    .first()
    .click();

  await expect.element(screen.getByText('Undone', { exact: true })).toBeVisible();
  await expect
    .element(screen.getByRole('heading', { level: 3, name: 'Silt' }).first())
    .toHaveFocus();
  expect(sent).toEqual([
    {
      method: 'POST',
      path: '/api/changes/undo',
      body: { changeId: 'newest' },
      key: expect.stringMatching(/^[0-9a-f-]{36}$/),
    },
  ]);
  expect(button(screen, /^Undo this change/).elements()).toHaveLength(1);
});

test('an undo whose answer was lost is sent again as the same one', async () => {
  const { sent, instead } = serve();
  instead.set('POST /api/changes/undo', () => Promise.reject(new TypeError('Failed to fetch')));
  const { screen } = await open('/settings/activity');
  const undo = button(screen, /^Undo this change/).first();
  await undo.click();
  await expect.element(screen.getByText(/^The server could not be reached/)).toBeVisible();
  instead.clear();

  await undo.click();

  await expect.element(screen.getByText('Undone', { exact: true })).toBeVisible();
  expect(sent).toHaveLength(2);
  expect(sent[0]?.key).toBe(sent[1]?.key);
});

test('what has changed since is said, and nothing is changed', async () => {
  const { state, instead } = serve({ changes: [changed('older', 30, byOwner)] });
  const { screen } = await open('/settings/activity');
  const undo = button(screen, /^Undo this change/);
  await expect.element(undo).toBeVisible();
  // An app changes it after the list was read.
  state.changes = [
    changed('since', 0, { before: { ...stub, rating: 6 }, after: { ...stub, rating: 2 } }),
    ...state.changes,
  ];
  instead.set('POST /api/changes/undo', () =>
    refuse(409, {
      code: 'newer_change',
      message: 'No.',
      current: [],
      blockedBy: { changeId: 'since', operation: 'update_stub' },
    }),
  );

  await undo.click();

  const alert = screen.getByRole('alert').filter({ hasText: 'Nothing was undone' });
  await expect.element(alert).toBeVisible();
  await expect.element(alert).toMatchTextContent(/Rating changed from 6 to 2\./);
  await expect.element(alert).toMatchTextContent(/The app .*Example assistant/);
  expect(screen.getByText('Undone', { exact: true }).elements()).toEqual([]);
});

test('an open suggestion in the way is said, with what to do, and nothing newer is claimed', async () => {
  const { instead } = serve({ changes: [changed('older', 30, byOwner)] });
  instead.set('POST /api/changes/undo', () =>
    refuse(409, {
      code: 'newer_change',
      message: 'No.',
      current: [{ entity: 'suggestion', record: { id: 'other', outcome: 'open' } }],
      blockedBy: null,
    }),
  );
  const { screen } = await open('/settings/activity');

  await button(screen, /^Undo this change/).click();

  const alert = screen.getByRole('alert').filter({ hasText: 'Nothing was undone' });
  await expect
    .element(alert)
    .toHaveTextContent(
      'Nothing was undone. Answer the open suggestion for this title first, under Suggested by Claude in Up next.',
    );
  expect(screen.getByText(/something newer/).elements()).toEqual([]);
});

test('a refusal goes away once another change is undone', async () => {
  const { instead } = serve({ changes: [changed('newer', 1), changed('older', 30, byOwner)] });
  instead.set('POST /api/changes/undo', () =>
    refuse(409, {
      code: 'newer_change',
      message: 'No.',
      current: [],
      blockedBy: { changeId: 'newer', operation: 'update_stub' },
    }),
  );
  const { screen } = await open('/settings/activity');
  await button(screen, /^Undo this change/)
    .last()
    .click();
  await expect.element(screen.getByText(/^Nothing was undone/)).toBeVisible();
  instead.clear();
  const said: string[] = [];
  const watcher = new MutationObserver(() => {
    for (const alert of document.querySelectorAll('[role="alert"]')) {
      if (alert.textContent) said.push(alert.textContent);
    }
  });
  watcher.observe(document.body, { subtree: true, childList: true, characterData: true });

  await button(screen, /^Undo this change/)
    .first()
    .click();

  await expect.element(screen.getByText('Undone', { exact: true })).toBeVisible();
  expect(screen.getByText(/Nothing was undone/).elements()).toEqual([]);
  watcher.disconnect();
  // Nor is it said once more on the way.
  expect(said).toEqual([]);
});

test('an undo makes everything of the library that was read out of date', async () => {
  serve();
  const { screen, queryClient } = await open('/settings/activity');
  await expect.element(button(screen, /^Undo this change/).first()).toBeVisible();
  queryClient.setQueryData(['stubs'], []);
  queryClient.setQueryData(['titles', 'silt'], {});

  await button(screen, /^Undo this change/)
    .first()
    .click();

  await expect.element(screen.getByText('Undone', { exact: true })).toBeVisible();
  expect(queryClient.getQueryState(['stubs'])?.isInvalidated).toBe(true);
  expect(queryClient.getQueryState(['titles', 'silt'])?.isInvalidated).toBe(true);
});

test('an undo that was refused is another one when it is tried again', async () => {
  const { sent, instead } = serve({ changes: [changed('only', 1)] });
  instead.set('POST /api/changes/undo', () =>
    refuse(409, { code: 'conflict', message: 'No.', current: [], blockedBy: null }),
  );
  const { screen } = await open('/settings/activity');
  const undo = button(screen, /^Undo this change/);
  await undo.click();
  await expect.element(screen.getByText(/^The library has changed/)).toBeVisible();
  instead.clear();

  await undo.click();

  await expect.element(screen.getByText('Undone', { exact: true })).toBeVisible();
  expect(sent).toHaveLength(2);
  expect(sent[0]?.key).not.toBe(sent[1]?.key);
});

test('changes are listed under Today, Yesterday or their date', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now });
  serve({ changes: [changed('a', 1), changed('b', 24), changed('c', 96)] });

  const { screen } = await open('/settings/activity');

  await expect.element(screen.getByRole('heading', { name: 'Today' })).toBeVisible();
  const days = screen.getByRole('main').getByRole('heading', { level: 2 }).elements();
  expect(days.map(({ textContent }) => textContent)).toEqual([
    'Today',
    'Yesterday',
    '20 December 2026',
  ]);
});

test('a write to more than one title says what happened to each', async () => {
  const both = { writeId: 'both' };
  serve({
    changes: [
      changed('a', 1, both),
      changed('b', 1, {
        ...both,
        after: { ...stub, status: 'dropped' },
        title: { ...silt, titleId: 'lamp', name: 'Lamp' },
      }),
    ],
  });

  const { screen } = await open('/settings/activity');

  await expect.element(screen.getByRole('heading', { name: '2 titles' })).toBeVisible();
  const [row] = rows(screen);
  expect(row).toMatch(/Lamp.*Marked as dropped\..*Silt.*Rating changed from 9 to 6\./);
  await expect
    .element(button(screen, /^Undo these changes to 2 titles: .*Lamp.*, .*Silt/))
    .toBeVisible();
});

test('a write to many titles shows three, and the others when asked', async () => {
  serve({
    changes: Array.from({ length: 5 }, (_, index) =>
      changed(`many-${index}`, 1, {
        writeId: 'many',
        title: { ...silt, titleId: `title-${index}`, name: `Title ${index}` },
      }),
    ),
  });
  const { screen } = await open('/settings/activity');
  await expect.element(screen.getByRole('heading', { name: '5 titles' })).toBeVisible();
  await expect.element(screen.getByText('Title 2', { exact: true })).toBeVisible();
  await expect.element(screen.getByText('Title 0', { exact: true })).not.toBeVisible();

  // The button says to a screen reader how many it does not name.
  await expect
    .element(button(screen, /^Undo these changes to 5 titles: .*Title \d.* and 2 more$/))
    .toBeVisible();
  await screen.getByText('2 more').click();

  await expect.element(screen.getByText('Title 0', { exact: true })).toBeVisible();
});

test('the last page of changes takes focus to the first that is new', async () => {
  const { state } = serve({ changes: [changed('first', 1), changed('held', 2)], next: 'more' });
  const { screen } = await open('/settings/activity');
  const more = button(screen, 'Show more');
  await expect.element(more).toBeVisible();
  state.changes = [changed('last', 60, { title: { ...silt, name: 'Lamp' } })];
  state.next = null;

  await more.click();

  await expect.poll(() => rows(screen).length).toBe(3);
  await expect.element(screen.getByRole('heading', { level: 3 }).nth(1)).toHaveFocus();
});

test('the last page of rules that are off takes focus to the first that is new', async () => {
  const { instead } = serve();
  instead.set('GET /api/taste-rules', ({ searchParams }) => {
    if (searchParams.get('active') !== 'false') return undefined;
    return searchParams.has('after')
      ? Response.json({ items: [rule('last', 'avoid', 'no sagas', false)], next: null })
      : Response.json({ items: [rule('dogs', 'avoid', 'no sad dogs', false)], next: 'more' });
  });
  const { screen } = await open('/settings/taste-rules');

  await button(screen, 'Show more').click();

  await expect.element(screen.getByRole('heading', { name: 'no sagas' })).toHaveFocus();
});

test('a write cut off by the end of a page is shown once all of it is there', async () => {
  const cut = { writeId: 'cut', before: null, operation: 'log_viewing' };
  const { state } = serve({
    changes: [changed('first', 1), changed('stub', 2, cut)],
    next: 'more',
  });
  const { screen } = await open('/settings/activity');
  await expect.element(button(screen, 'Show more')).toBeVisible();
  expect(rows(screen)).toHaveLength(1);
  state.changes = [changed('title', 2, { ...cut, entity: 'title', after: silt })];
  state.next = null;

  await button(screen, 'Show more').click();

  await expect.poll(() => rows(screen).length).toBe(2);
  expect(rows(screen)[1]).toContain('Added to your library. Marked as watched. Rated 6 out of 10.');
  expect(button(screen, 'Show more').elements()).toEqual([]);
});

test('an app is disconnected after it was confirmed, at once, and focus is not lost', async () => {
  const { state } = serve();
  const { screen } = await open('/settings/apps');
  await expect.element(screen.getByText('Address: claude.ai').first()).toBeVisible();
  await expect
    .element(screen.getByText('It can read your library, and change nothing.'))
    .toBeVisible();
  await expect.element(screen.getByText(/^Connected .*Not used yet\.$/)).toBeVisible();
  await expect.element(screen.getByText(/nobody has checked it/)).toBeVisible();
  await expect.element(screen.getByText(`${location.origin}/mcp`)).toBeVisible();

  await button(screen, /^Disconnect .*Example assistant/).click();
  await expect.element(screen.getByRole('dialog')).toMatchTextContent(/at once.*cannot be undone/);
  expect(state.apps).toHaveLength(2);
  await confirm(screen, 'Disconnect').click();

  await expect.element(screen.getByText(/Example assistant.* is disconnected\./)).toBeVisible();
  await expect.element(heading(screen, 'Claude and other apps')).toHaveFocus();
  expect(state.apps.map(({ id }) => id)).toEqual(['reader']);
  expect(button(screen, /^Disconnect .*Example/).elements()).toEqual([]);
});

test('an app that was approved and has not connected yet says so, and can be stopped', async () => {
  const { state } = serve({
    apps: [
      app('waiting', 'Stranger', { connectedAt: null, lastUsedAt: null, expiresAt: ago(-0.1) }),
    ],
  });
  const { screen } = await open('/settings/apps');
  await expect.element(screen.getByText(/^Approved, but not connected yet/)).toBeVisible();
  expect(screen.getByText(/Not used yet/).elements()).toEqual([]);

  await button(screen, /^Disconnect .*Stranger/).click();
  await confirm(screen, 'Disconnect').click();

  await expect.element(screen.getByText(/Stranger.* is disconnected\./)).toBeVisible();
  expect(state.apps).toEqual([]);
});

test('an app that has gone already is as good as disconnected, and a failure is not', async () => {
  const { state, instead } = serve();
  const path = 'DELETE /api/connected-apps/app';
  instead.set(path, () => refuse(500, { code: 'internal', message: 'No.' }));
  const { screen } = await open('/settings/apps');
  await button(screen, /^Disconnect .*Example assistant/).click();
  await confirm(screen, 'Disconnect').click();
  await expect
    .element(screen.getByRole('dialog').getByRole('alert'))
    .toMatchTextContent('Something went wrong on the server.');

  state.apps = state.apps.slice(1);
  instead.set(path, () => refuse(404, { code: 'not_found', message: 'No.' }));
  await confirm(screen, 'Disconnect').click();

  await expect.element(screen.getByText(/is disconnected\./)).toBeVisible();
});

// A sheet can be closed while what it sent is still on its way, and then the screen says it.
test.for([
  [
    'disconnecting an app',
    '/settings/apps',
    'DELETE /api/connected-apps/app',
    /^Disconnect .*Example assistant/,
    'Disconnect',
  ],
  [
    'removing a passkey',
    '/settings/passkeys',
    'DELETE /api/passkeys/laptop',
    /^Remove the passkey .*Laptop/,
    'Remove with a passkey',
  ],
  [
    'ending a session',
    '/settings/passkeys',
    'DELETE /api/sessions/there',
    /^Sign out of the browser that signed in .*Laptop/,
    'Sign out',
  ],
  [
    'ending this session',
    '/settings/passkeys',
    'POST /api/sign-out',
    'Sign out of this browser',
    'Sign out',
  ],
] as const)('%s that fails after its sheet was closed is said on the screen', async (row) => {
  const [, address, path, opens, action] = row;
  await page.viewport(320, 640);
  document.documentElement.style.fontSize = '200%';
  const { instead } = serve();
  usePasskey();
  let fail: (answer: Response) => void = () => {};
  instead.set(path, () => new Promise<Response>((resolve) => (fail = resolve)));
  const { screen } = await open(address);
  await button(screen, opens).click();
  await confirm(screen, action).click();
  await expect.element(confirm(screen, action)).toHaveAttribute('aria-disabled', 'true');
  await screen.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
  const failed = screen.getByRole('alert').filter({ hasText: 'Something went wrong' });
  expect(failed.elements()).toEqual([]);

  fail(refuse(500, { code: 'internal', message: 'No.' }));

  await expect.element(failed).toBeVisible();
  // Its last line is clear of the tabs that lie over the foot of the page.
  const tabs = screen.getByRole('navigation').element();
  await expect
    .poll(() => failed.element().getBoundingClientRect().bottom)
    .toBeLessThanOrEqual(tabs.getBoundingClientRect().top);
  // The sheet starts afresh, and what was not tried again is still said after it.
  await button(screen, opens).click();
  await expect.element(screen.getByRole('dialog')).toBeVisible();
  expect(
    screen
      .getByRole('dialog')
      .getByText(/Something went wrong/)
      .elements(),
  ).toEqual([]);
  await screen.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await expect.element(failed).toBeVisible();
});

test('a passkey check that is cancelled after its sheet was closed is not said', async () => {
  serve();
  let cancel: (reason: Error) => void = () => {};
  const prompt = vi
    .spyOn(navigator.credentials, 'get')
    .mockImplementation(() => new Promise((_, reject) => (cancel = reject)));
  const { screen } = await open('/settings/passkeys');
  await button(screen, /^Remove the passkey .*Laptop/).click();
  await confirm(screen, 'Remove with a passkey').click();
  await expect.poll(() => prompt.mock.calls.length).toBe(1);
  await screen.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();

  cancel(new DOMException('Cancelled', 'NotAllowedError'));
  await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));

  expect(screen.getByRole('alert').filter({ hasText: /./ }).elements()).toEqual([]);
});

test('the address for apps can be copied', async () => {
  serve();
  const copied = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  const { screen } = await open('/settings/apps');

  await button(screen, 'Copy address').click();

  await expect.element(screen.getByText('Copied.')).toBeVisible();
  expect(copied).toHaveBeenCalledWith(`${location.origin}/mcp`);
  copied.mockRejectedValue(new Error('Denied'));
  await button(screen, 'Copy address').click();
  await expect.element(screen.getByText(/could not be copied/)).toBeVisible();
});

test('a passkey is removed only with a passkey used now', async () => {
  const { state, sent } = serve();
  const prompt = usePasskey();
  const { screen } = await open('/settings/passkeys');
  await button(screen, /^Remove the passkey .*Laptop/).click();
  await expect.element(screen.getByRole('dialog')).toMatchTextContent(/cannot be undone/);
  expect(prompt).not.toHaveBeenCalled();

  await confirm(screen, 'Remove with a passkey').click();

  await expect.element(screen.getByText(/Laptop.* is removed\./)).toBeVisible();
  await expect.element(heading(screen, 'Passkeys and sessions')).toHaveFocus();
  expect(prompt).toHaveBeenCalledOnce();
  expect(sent.at(-2)).toMatchObject({
    path: '/api/passkeys/deletion-options',
    body: { id: 'laptop' },
  });
  expect(sent.at(-1)).toMatchObject({
    path: '/api/passkeys/laptop',
    body: { proof: { id: 'AQ' } },
  });
  expect(state.passkeys.map(({ id }) => id)).toEqual(['phone']);
});

test('removing a passkey stops if the check was cancelled', async () => {
  const { state } = serve();
  vi.spyOn(navigator.credentials, 'get').mockRejectedValue(
    new DOMException('Cancelled', 'NotAllowedError'),
  );
  const { screen } = await open('/settings/passkeys');
  await button(screen, /^Remove the passkey .*Laptop/).click();

  await confirm(screen, 'Remove with a passkey').click();

  await expect.element(screen.getByRole('dialog').getByRole('alert')).not.toBeEmptyDOMElement();
  expect(state.passkeys).toHaveLength(2);
});

test('removing the passkey of this session says so, and signs out here', async () => {
  serve();
  usePasskey();
  const { screen } = await open('/settings/passkeys');
  await button(screen, /^Remove the passkey .*Phone/).click();
  await expect.element(screen.getByText('That includes this browser.')).toBeVisible();

  await confirm(screen, 'Remove with a passkey').click();

  await expect.element(button(screen, 'Sign in')).toBeVisible();
  expect(document.body.textContent).not.toContain('Laptop');
});

test('the only passkey cannot be removed, and it says how to get back in', async () => {
  const { sent } = serve({ passkeys: library().passkeys.slice(0, 1) });
  const { screen } = await open('/settings/passkeys');

  await button(screen, /^Remove the passkey .*Phone/).click();

  const sheet = screen.getByRole('dialog');
  await expect.element(sheet).toMatchTextContent(/only passkey.*Add another first/);
  await expect
    .element(sheet.getByRole('link'))
    .toHaveAttribute('href', expect.stringContaining('/recovering-access.md'));
  expect(sheet.getByRole('button').elements()).toHaveLength(1);
  expect(sent).toEqual([]);
});

test('a passkey is added in two presses, as the device asks twice', async () => {
  const { state } = serve();
  const confirming = usePasskey();
  const making = vi
    .spyOn(navigator.credentials, 'create')
    .mockResolvedValue(credential({ attestationObject: bytes, getTransports: () => [] }));
  const { screen } = await open('/settings/passkeys');
  await button(screen, 'Add a passkey').click();
  await button(screen, 'Continue with your passkey').click();
  await expect.element(screen.getByText('Give the passkey a name.')).toBeVisible();
  expect(confirming).not.toHaveBeenCalled();

  await screen.getByLabelText('Name for this passkey').fill('Tablet');
  await button(screen, 'Continue with your passkey').click();
  await expect.element(button(screen, 'Make the new passkey')).toBeVisible();
  expect(making).not.toHaveBeenCalled();
  await button(screen, 'Make the new passkey').click();

  await expect.element(screen.getByText(/Tablet.* is added\./)).toBeVisible();
  expect(state.passkeys.map(({ name }) => name)).toContain('Tablet');
  await expect.element(button(screen, 'Add a passkey')).toHaveFocus();
});

test('a device that has a passkey already is told to use another, and starts again', async () => {
  serve();
  usePasskey();
  vi.spyOn(navigator.credentials, 'create').mockRejectedValue(
    new DOMException('Registered', 'InvalidStateError'),
  );
  const { screen } = await open('/settings/passkeys');
  await button(screen, 'Add a passkey').click();
  await screen.getByLabelText('Name for this passkey').fill('Phone again');
  await button(screen, 'Continue with your passkey').click();
  await button(screen, 'Make the new passkey').click();

  await expect
    .element(screen.getByRole('dialog').getByRole('alert'))
    .toMatchTextContent(/^This device already has a passkey.*another device/);
  // What was confirmed may be used up.
  await expect.element(button(screen, 'Continue with your passkey')).toBeVisible();
});

test('another session is ended, and this one goes on', async () => {
  const { state } = serve();
  const { screen } = await open('/settings/passkeys');
  await button(screen, /^Sign out of the browser that signed in .*Laptop/).click();

  await confirm(screen, 'Sign out').click();

  await expect.element(screen.getByText('That browser is signed out.')).toBeVisible();
  expect(state.sessions.map(({ id }) => id)).toEqual(['here']);
});

test('ending the session of this browser signs out here, and in its other tabs', async () => {
  serve();
  const other = new BroadcastChannel('counterfoil-session');
  const heard = new Promise((resolve) => {
    other.onmessage = ({ data }) => resolve(data);
  });
  const { screen, queryClient } = await open('/settings/passkeys');
  await button(screen, 'Sign out of this browser').click();

  await confirm(screen, 'Sign out').click();

  await expect.element(button(screen, 'Sign in')).toBeVisible();
  expect(queryClient.getQueryData(['passkeys'])).toBeUndefined();
  await expect(heard).resolves.toBe('signed-out');
  other.close();
});

test('a taste rule is added, once it has a kind and words that fit', async () => {
  const { state } = serve({ rules: [] });
  const { screen } = await open('/settings/taste-rules');
  await expect.element(screen.getByText('No taste rules yet')).toBeVisible();
  await button(screen, 'Add a taste rule').click();
  await button(screen, 'Save rule').click();
  await expect.element(screen.getByText('Write the rule.')).toBeVisible();
  await expect.element(screen.getByRole('radio', { name: 'Avoid this' })).toHaveFocus();
  await screen.getByRole('radio', { name: 'Look for this' }).click();
  const words = screen.getByLabelText('Rule', { exact: true });
  await words.fill('x'.repeat(301));
  await button(screen, 'Save rule').click();
  await expect.element(screen.getByText('Use 300 characters or fewer.')).toBeVisible();
  expect(state.rules).toEqual([]);

  await words.fill('films by the sea');
  await button(screen, 'Save rule').click();

  await expect.element(screen.getByText('The rule is saved.')).toBeVisible();
  await expect.element(screen.getByRole('heading', { level: 2, name: 'Look for' })).toBeVisible();
  await expect.element(screen.getByRole('heading', { name: 'films by the sea' })).toBeVisible();
});

test('a taste rule is changed, turned off and turned on again', async () => {
  const { state, sent } = serve();
  const { screen } = await open('/settings/taste-rules');
  await button(screen, /^Edit the rule .*no heists/).click();
  await screen.getByLabelText('Rule', { exact: true }).fill('no long heists');
  await button(screen, 'Save rule').click();
  await expect.element(screen.getByRole('heading', { name: 'no long heists' })).toBeVisible();
  expect(sent[0]?.body).toEqual({
    id: 'heists',
    seen: { kind: 'avoid', text: 'no heists', active: true },
    kind: 'avoid',
    text: 'no long heists',
  });

  await button(screen, /^Edit the rule .*no long heists/).click();
  await button(screen, 'Turn off').click();
  await expect.element(screen.getByText(/The rule is turned off/)).toBeVisible();
  await expect.element(heading(screen, 'Taste rules')).toHaveFocus();
  expect(state.rules.find(({ id }) => id === 'heists')?.active).toBe(false);

  await button(screen, /^Turn on the rule .*no long heists/).click();
  await expect.element(screen.getByText('The rule is turned on.')).toBeVisible();
  expect(state.rules.find(({ id }) => id === 'heists')?.active).toBe(true);
});

test('turning a rule off takes focus to the heading, though its row has gone by then', async () => {
  const { state, instead } = serve();
  const { screen } = await open('/settings/taste-rules');
  await button(screen, /^Edit the rule .*no heists/).click();
  let answerLate: (() => void) | undefined;
  // The rules that are on arrive first, and this one is not among them any more.
  instead.set('GET /api/taste-rules', ({ searchParams }) => {
    if (searchParams.get('active') !== 'false') return undefined;
    return new Promise((resolve) => {
      answerLate = () =>
        resolve(Response.json({ items: state.rules.filter(({ active }) => !active), next: null }));
    });
  });

  await button(screen, 'Turn off').click();
  await expect.poll(() => answerLate).toBeDefined();
  await expect
    .poll(() => document.body.textContent)
    .not.toContain('Edit the rule \u2068“no heists');
  answerLate?.();

  await expect.element(screen.getByText(/The rule is turned off/)).toBeVisible();
  await expect.element(heading(screen, 'Taste rules')).toHaveFocus();
});

test('a sheet that is closed without a change gives focus back, also after one that saved', async () => {
  serve();
  const { screen } = await open('/settings/taste-rules');
  await button(screen, 'Add a taste rule').click();
  await screen.getByRole('radio', { name: 'Avoid this' }).click();
  await screen.getByLabelText('Rule', { exact: true }).fill('no sagas');
  await button(screen, 'Save rule').click();
  await expect.element(heading(screen, 'Taste rules')).toHaveFocus();

  await button(screen, 'Add a taste rule').click();
  await button(screen, 'Close').click();

  await expect.element(button(screen, 'Add a taste rule')).toHaveFocus();
});

test('a rule that changed meanwhile is shown, and replaced only if that is asked again', async () => {
  const { sent, instead } = serve();
  const { screen } = await open('/settings/taste-rules');
  await button(screen, /^Edit the rule .*no heists/).click();
  await screen.getByLabelText('Rule', { exact: true }).fill('no long heists');
  instead.set('POST /api/taste-rules', () =>
    refuse(409, {
      code: 'conflict',
      message: 'No.',
      current: [{ entity: 'taste_rule', record: rule('heists', 'avoid', 'no short heists') }],
    }),
  );
  await button(screen, 'Save rule').click();
  await expect
    .element(screen.getByRole('dialog').getByRole('alert'))
    .toMatchTextContent(/nothing was saved.*no short heists/);
  await expect
    .element(screen.getByLabelText('Rule', { exact: true }))
    .toHaveValue('no long heists');
  instead.clear();

  await button(screen, 'Save rule').click();

  await expect.element(screen.getByText('The rule is saved.')).toBeVisible();
  expect(sent.at(-1)?.body).toMatchObject({ seen: { text: 'no short heists' } });
});

const overdue = /^Warning: no good backup is recorded for the last 14 days/;
const unrecorded = /^Warning: no good backup is recorded\./;

test.for([
  [
    'a recent one',
    { takenAt: ago(48), isOverdue: false },
    [/22 December 2026/],
    [overdue, unrecorded],
  ],
  [
    'an old one',
    { takenAt: ago(480), isOverdue: true },
    [/4 December 2026/, overdue],
    [unrecorded],
  ],
  ['none', { takenAt: null, isOverdue: true }, [unrecorded], [overdue, /Last good backup/]],
] as const)('Settings tells of the last backup, with %s', async ([, backup, said, unsaid]) => {
  serve({ backup });

  const { screen } = await open('/settings');

  await expect.element(screen.getByRole('heading', { name: 'Backups' })).toBeVisible();
  for (const words of said) await expect.element(screen.getByText(words)).toBeVisible();
  for (const words of unsaid) expect(screen.getByText(words).elements()).toEqual([]);
  // It is a fact of the page, and interrupts nobody.
  for (const alert of screen.getByRole('alert').elements()) expect(alert.textContent).toBe('');
});

test('the last backup waits, fails, goes stale and is offline in words', async () => {
  const { instead } = serve();
  const request = 'GET /api/settings/backup';
  let answer: ((response: Response) => void) | undefined;
  instead.set(request, () => new Promise((resolve) => (answer = resolve)));
  const { screen, queryClient } = await open('/settings');
  await expect.element(screen.getByText('Loading.')).toBeInTheDocument();
  await expect.poll(() => answer).toBeDefined();
  answer?.(refuse(500, { code: 'internal', message: 'No.' }));
  await expect.element(screen.getByText('Something went wrong on the server.')).toBeVisible();

  instead.clear();
  await button(screen, 'Try again').click();
  await expect.element(screen.getByText(/^Last good backup/)).toBeVisible();
  await expect.element(screen.getByRole('heading', { name: 'Backups' })).toHaveFocus();

  instead.set(request, () => Promise.reject(new TypeError('Failed to fetch')));
  await queryClient.refetchQueries({ queryKey: ['last-backup'] });
  await expect.element(screen.getByText(/could not be refreshed/)).toBeVisible();
  await expect.element(screen.getByText(/^Last good backup/)).toBeVisible();

  onlineManager.setOnline(false);
  await expect.element(screen.getByText(/What you see may be out of date/)).toBeVisible();
  await expect.element(screen.getByText(/^Last good backup/)).toBeVisible();
});

test('what is under the time zone waits only a moment for an answer', async () => {
  const { instead } = serve();
  instead.set('GET /api/preferences', () => new Promise(() => {}));
  const screen = await openWithStillClock();
  expect(button(screen, 'Sign out').query()).toBeNull();

  await vi.advanceTimersByTimeAsync(SLOW_AFTER);

  await turnUntil(() => button(screen, 'Sign out').query() !== null);
  for (const name of ['Install the app', 'Backups', 'Account']) {
    await expect.element(screen.getByRole('heading', { name })).toBeInTheDocument();
  }
});

test('nothing is held without a network, where no answer is on its way', async () => {
  serve();
  onlineManager.setOnline(false);
  const screen = await openWithStillClock();

  // The clock stands still, so that no wait can come to an end.
  await turnUntil(() => button(screen, 'Sign out').query() !== null);
});

test('a stale last backup says so in its section, and trying again keeps focus there', async () => {
  const { instead } = serve();
  const { screen, queryClient } = await open('/settings');
  await expect.element(screen.getByText(/^Last good backup/)).toBeVisible();
  instead.set('GET /api/settings/backup', () => Promise.reject(new TypeError('Failed to fetch')));
  await queryClient.refetchQueries({ queryKey: ['last-backup'] });
  const words = screen.getByText(/could not be refreshed/);
  await expect.element(words).toBeVisible();
  const heading = screen.getByRole('heading', { name: 'Backups' });
  expect(heading.element().closest('section')?.contains(words.element())).toBe(true);
  expect(getComputedStyle(words.element().parentElement as Element).position).toBe('static');

  instead.clear();
  await button(screen, 'Try again').click();

  await expect.element(heading).toHaveFocus();
  await expect.element(words).not.toBeInTheDocument();
});

test('what is under the last backup stays where it is when that arrives', async () => {
  const { instead } = serve();
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  instead.set('GET /api/settings/backup', () =>
    held.then(() => Response.json({ takenAt: ago(48), isOverdue: false })),
  );
  const { screen } = await open('/settings');
  const topOf = () =>
    screen.getByRole('heading', { name: 'Account' }).element().getBoundingClientRect().top;
  await expect.element(screen.getByRole('heading', { name: 'Backups' })).toBeVisible();
  await expect.element(screen.getByText('Time zone now: Pacific/Auckland')).toBeVisible();
  const before = topOf();

  answer();

  await expect.element(screen.getByText(/^Last good backup/)).toBeVisible();
  expect(Math.abs(topOf() - before)).toBeLessThan(1);
});

test('offline with nothing loaded, the last backup says so', async () => {
  const { instead } = serve();
  instead.set('GET /api/settings/backup', () => new Promise(() => {}));
  const { screen } = await open('/settings');
  await expect.element(screen.getByRole('heading', { name: 'Backups' })).toBeVisible();

  onlineManager.setOnline(false);

  await expect.element(screen.getByText(/this has not been loaded yet/)).toBeVisible();
});

const run = { name: 'season_refresh', startedAt: ago(30), done: 12, failed: 0, errorCode: null };

test.for([
  ['has never run', [], /Not run yet/],
  ['is under way', [{ ...run, finishedAt: null }], /Under way since/],
  ['is done', [{ ...run, finishedAt: ago(29) }], /Last finished.*12 series were checked/],
  [
    'had trouble',
    [{ ...run, finishedAt: ago(29), failed: 2, errorCode: 'internal' }],
    /2 could not be checked.*Something went wrong during this run/,
  ],
] as const)('About says that the weekly refresh %s', async ([, jobs, words]) => {
  serve({ jobs: [...jobs] });

  const { screen } = await open('/settings/about');

  await expect
    .element(screen.getByRole('listitem').filter({ hasText: 'New seasons' }))
    .toMatchTextContent(words);
  await expect.element(screen.getByText('Version 1.2.3')).toBeVisible();
  await expect
    .element(screen.getByRole('link', { name: 'Licence: CC-BY-SA-4.0' }))
    .toHaveAttribute('href', 'https://creativecommons.org/licenses/by-sa/4.0/');
});

const lists = [
  ['/settings/taste-rules', 'taste-rules', 'no heists'],
  ['/settings/activity', 'changes', 'Silt'],
  ['/settings/apps', 'connected-apps', /Reader/],
  ['/settings/passkeys', 'passkeys', 'Phone'],
  ['/settings/about', 'about', 'TVmaze'],
] as const;

test.for(lists)(
  '%s waits, fails, goes stale and is offline in words',
  async ([address, name, words]) => {
    const { instead } = serve();
    const request = `GET /api/${name}`;
    let answer: ((response: Response) => void) | undefined;
    instead.set(request, () => new Promise((resolve) => (answer = resolve)));
    const { screen, queryClient } = await open(address);
    await expect.element(screen.getByText('Loading.')).toBeInTheDocument();
    await expect.element(screen.getByRole('link', { name: 'Back to Settings' })).toBeVisible();
    // It says the same while the code of the page arrives, before anything is asked for.
    await expect.poll(() => answer).toBeDefined();
    answer?.(refuse(500, { code: 'internal', message: 'No.' }));
    await expect.element(screen.getByText('Something went wrong on the server.')).toBeVisible();

    instead.clear();
    await button(screen, 'Try again').click();
    await expect.element(screen.getByText(words).first()).toBeVisible();

    instead.set(request, () => Promise.reject(new TypeError('Failed to fetch')));
    await queryClient.refetchQueries({ queryKey: [name] });
    await expect.element(screen.getByText(/could not be refreshed/)).toBeVisible();
    await expect.element(screen.getByText(words).first()).toBeVisible();

    onlineManager.setOnline(false);
    await expect.element(screen.getByText(/What you see may be out of date/)).toBeVisible();
    await expect.element(screen.getByText(words).first()).toBeVisible();
  },
);

test('with nothing in them, the lists say what will be there', async () => {
  serve({ apps: [], changes: [], rules: [] });

  const activity = await open('/settings/activity');
  await expect.element(activity.screen.getByText('Nothing has changed yet')).toBeVisible();
  await activity.screen.unmount();
  const apps = await open('/settings/apps');
  await expect.element(apps.screen.getByText('No app is connected')).toBeVisible();
  await expect.element(apps.screen.getByRole('heading', { name: 'Connect Claude' })).toBeVisible();
});

test('large text wraps between the words of a row, and a sheet scrolls as a whole', async () => {
  await page.viewport(320, 568);
  document.documentElement.style.fontSize = '200%';
  serve({ rules: [rule('x', 'avoid', 'No superhero franchises')] });
  const { screen } = await open('/settings/taste-rules');
  const name = screen.getByRole('heading', { level: 3 });
  await expect.element(name).toBeVisible();
  await document.fonts.ready;
  const text = name.element().firstChild as Text;
  for (const { 0: word, index } of text.data.matchAll(/\S+/g)) {
    const range = document.createRange();
    range.setStart(text, index);
    range.setEnd(text, index + word.length);
    expect([word, range.getClientRects().length]).toEqual([word, 1]);
  }

  await button(screen, /^Edit the rule/).click();
  const title = screen.getByRole('dialog').getByRole('heading');
  await expect.element(title).toBeVisible();
  expect(getComputedStyle(title.element().parentElement as Element).position).toBe('static');
});

async function problems() {
  await document.fonts.ready;
  await Promise.all(document.getAnimations().map((animation) => animation.finished));
  const { violations } = await axe.run(document.body);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);
  return violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)]);
}

/** The first thing to press on a page that opens a sheet. */
const openers = {
  '/settings': 'Change time zone',
  '/settings/taste-rules': 'Add a taste rule',
  '/settings/apps': /^Disconnect .*Reader/,
  '/settings/passkeys': /^Remove the passkey .*Phone/,
};

test.for(
  (['light', 'dark'] as const).flatMap((theme) =>
    ['/settings', ...sections.map(([, address]) => address)].map(
      (address) => [address, theme] as const,
    ),
  ),
)(
  '%s fits a small phone with large text and is accessible in the %s theme',
  async ([address, theme]) => {
    await page.viewport(320, 640);
    document.documentElement.dataset['theme'] = theme;
    document.documentElement.style.fontSize = '200%';
    const long = 'a'.repeat(60);
    serve({
      apps: [app('app', `<b>${long}`), app('reader', 'Reader')],
      changes: [
        changed('a', 1, { clientName: long, title: { ...silt, name: long } }),
        changed('b', 2),
      ],
      rules: [rule('x', 'avoid', long)],
      jobs: [{ ...run, finishedAt: ago(29), failed: 1 }],
    });
    const { screen } = await open(address);
    await expect
      .element(screen.getByRole('main').getByRole('heading', { level: 2 }).first())
      .toBeVisible();
    await expect.poll(() => document.body.textContent).not.toContain('Loading');
    expect(await problems()).toEqual([]);

    const opener = openers[address as keyof typeof openers];
    if (!opener) return;
    await button(screen, opener).click();
    await expect.element(screen.getByRole('dialog')).toBeVisible();
    expect(await problems()).toEqual([]);
  },
);

test('if the time zone cannot be fetched that is said, and the rest of Settings works', async () => {
  serve();
  const fetched = vi.mocked(loadTimeZone).getMockImplementation() as typeof loadTimeZone;
  // Every time until asked again, as strict mode asks twice at first.
  vi.mocked(loadTimeZone).mockRejectedValue(new TypeError('Failed to fetch'));
  const { screen } = await open('/settings');

  await expect.element(screen.getByText('The time zone did not load.')).toBeVisible();
  await expect.element(button(screen, 'Sign out')).toBeVisible();
  vi.mocked(loadTimeZone).mockImplementation(fetched);
  await button(screen, 'Try again').click();

  // The button is gone, and the heading of what it asked for has its place.
  await expect.element(screen.getByRole('heading', { name: 'Time zone' })).toHaveFocus();
  await expect.element(screen.getByText('Time zone now: Pacific/Auckland')).toBeVisible();
});

test('installing the app is a section of their own, as far off as the others', async () => {
  serve();
  const { screen } = await open('/settings');
  const sectionOf = (name: string) =>
    screen.getByRole('heading', { name, exact: true }).element().closest('section');
  await expect.element(screen.getByRole('heading', { name: 'Install the app' })).toBeVisible();

  const zone = sectionOf('Time zone')?.getBoundingClientRect();
  const install = sectionOf('Install the app')?.getBoundingClientRect();

  expect((install?.top ?? 0) - (zone?.bottom ?? 0)).toBeGreaterThanOrEqual(32);
});

test('why there is no export is brought above the bar of tabs, on a small phone too', async () => {
  await page.viewport(320, 640);
  document.documentElement.style.fontSize = '200%';
  const { instead } = serve();
  instead.set('POST /api/export/options', () =>
    refuse(403, { code: 'passkey_refused', message: 'No.' }),
  );
  const { screen } = await open('/settings/export');
  await expect.element(heading(screen, 'Export')).toBeVisible();

  await button(screen, 'Export viewings').click();

  const alert = screen.getByRole('alert').filter({ hasText: /./ });
  await expect.element(alert).toBeVisible();
  const bar = screen.getByRole('navigation').element();
  await expect
    .poll(() => alert.element().getBoundingClientRect().bottom)
    .toBeLessThanOrEqual(bar.getBoundingClientRect().top);
  expect(alert.element().getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
});

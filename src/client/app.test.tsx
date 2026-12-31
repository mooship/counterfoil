import wholeFont from '@fontsource-variable/archivo/files/archivo-latin-standard-normal.woff2?url';
import { focusManager, onlineManager, useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import axe from 'axe-core';
import { lazy, type ReactNode, useEffect, useState } from 'react';
import { afterEach, expect, onTestFinished, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { App } from './app.tsx';
import { Sheet } from './components/sheet.tsx';
import './design/global.css.ts';
import { loadSignInPage } from './frame/load-sign-in-page.ts';
import { reloadPage } from './frame/reload.ts';
import { createAppRouter, type Page } from './frame/routes.tsx';
import { type Tab, tabs } from './frame/tabs.ts';
import { useSheet } from './frame/use-sheet.ts';
import { openLibrary } from './screens/open-library.ts';
import { forgetAhead } from './server/ahead.ts';
import { api, ask } from './server/api.ts';
import { createQueryClient, LoadFailure } from './server/queries.ts';

vi.mock('./frame/load-sign-in-page.ts', { spy: true });
vi.mock('./frame/reload.ts', () => ({ reloadPage: vi.fn() }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  onlineManager.setOnline(true);
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.style.fontSize = '';
  window.scrollTo(0, 0);
});

const id = (end: number) => `01a2a558-f400-7001-8000-${String(end).padStart(12, '0')}`;

/** An invented title, as the library lists it. */
function listed(end: number, name: string, over: { status?: string; rating?: number } = {}) {
  return {
    title: {
      id: id(end),
      name,
      originalName: null,
      alternativeNames: [],
      genres: [],
      kind: 'film',
      year: 1998,
      endYear: null,
    },
    stub: {
      id: id(end + 100),
      status: over.status ?? 'watched',
      rating: over.rating ?? null,
      reaction: null,
      tags: [],
    },
    lastWatchedOn: null,
  };
}

const signedOut = () =>
  Response.json({ error: { code: 'not_signed_in', message: 'Sign in.' } }, { status: 401 });

type Server = {
  session?: boolean;
  items?: ReturnType<typeof listed>[];
  next?: string | null;
  /** In place of the answer about the session. */
  sessions?: ((init?: RequestInit) => Response | Promise<Response>) | undefined;
  /** In place of the library's answer, or nothing for the usual one. */
  library?: ((init?: RequestInit) => Response | Promise<Response> | undefined) | undefined;
};

/** As the server does, so that each section gets only its own. */
function inSection<Item extends { stub: { status: string } }>(
  items: readonly Item[],
  init?: RequestInit,
) {
  const { statuses } = JSON.parse(String(init?.body ?? '{}')) as { statuses?: string[] };
  return items.filter(({ stub }) => statuses?.includes(stub.status) ?? true);
}

/** A server that knows whether there is a session, and holds these stubs. */
function serve(server: Server = {}) {
  const state = { session: true, items: [], next: null, ...server };
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/auth/session') {
      return state.sessions?.(init) ?? new Response(null, { status: state.session ? 200 : 204 });
    }
    if (path === '/api/auth/sign-in/options') {
      return Response.json({ options: { challenge: 'AAAA' } });
    }
    if (path === '/api/auth/sign-in') {
      state.session = true;
      return new Response(null, { status: 204 });
    }
    if (path === '/api/sign-out') {
      state.session = false;
      return new Response(null, { status: 204 });
    }
    if (!state.session) return signedOut();
    if (path === '/api/preferences') return Response.json({ timeZone: 'Europe/London' });
    // The library's stubs are no seasons and no suggestions, of which there are none here.
    const isStubs = path === '/api/stubs/search';
    return (
      state.library?.(init) ??
      Response.json(
        isStubs
          ? {
              items: inSection(state.items, init),
              // What is watched or paused is read to its end, so it must have one.
              next: String(init?.body).includes('"watched"') ? state.next : null,
            }
          : { items: [], next: null },
      )
    );
  });
  vi.stubGlobal('fetch', fetch);
  return { state, fetch };
}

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

/** Scrolls, and waits until the page has been told of it, which is a frame later. */
async function scrollPage(top: number) {
  const told = new Promise((done) => addEventListener('scroll', done, { once: true }));
  window.scrollTo(0, top);
  await told;
}

async function open(address = '/', screens?: readonly Tab[], pages?: readonly Page[]) {
  const history = createMemoryHistory({ initialEntries: [address] });
  const router = createAppRouter({
    history,
    ...(screens && { tabs: screens }),
    ...(pages && { pages }),
  });
  const queryClient = createQueryClient();
  const screen = await render(<App router={router} queryClient={queryClient} />);
  return { screen, router, history, queryClient };
}

type Opened = Awaited<ReturnType<typeof open>>;

const heading = (screen: Opened['screen'], name: string) =>
  screen.getByRole('heading', { level: 1, name, exact: true });
const tabLink = (screen: Opened['screen'], name: string) =>
  screen.getByRole('navigation').getByRole('link', { name, exact: true });
const goTo = (screen: Opened['screen'], name: string) => tabLink(screen, name).click();

/** Screens of the tests' own, in place of the four. */
const withScreen = (path: Tab['path'], Screen: Tab['Screen']) =>
  tabs.map((tab) => (tab.path === path ? { ...tab, Screen } : tab));

test.for([
  ['/', 'Stubs'],
  ['/up-next', 'Up next'],
  ['/add', 'Add'],
  ['/settings', 'Settings'],
] as const)('%s is the tab %s, marked as the current one', async ([address, name]) => {
  serve();

  const { screen } = await open(address);

  await expect.element(heading(screen, name)).toBeVisible();
  await expect.element(tabLink(screen, name)).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('navigation').getByRole('link').elements()).toHaveLength(4);
  await expect.poll(() => document.title).toBe(`${name} · Counterfoil`);
});

test('a change of page moves focus to its heading, and names the page', async () => {
  serve();
  const { screen, history } = await open('/');
  await expect.element(heading(screen, 'Stubs')).toBeVisible();
  // Arriving is not a change of page.
  expect(document.activeElement).toBe(document.body);

  await goTo(screen, 'Up next');

  await expect.element(heading(screen, 'Up next')).toHaveFocus();
  expect(document.title).toBe('Up next · Counterfoil');
  history.back();
  await expect.element(heading(screen, 'Stubs')).toHaveFocus();
  expect(document.title).toBe('Stubs · Counterfoil');
});

test('an address with nothing at it says so, inside the frame', async () => {
  serve();
  const { screen } = await open('/no/such/page');

  await expect.element(heading(screen, 'There is no page here')).toBeVisible();
  await screen.getByRole('link', { name: 'Go to your stubs' }).click();

  await expect.element(heading(screen, 'Stubs')).toHaveFocus();
});

test('setup is outside the frame, and asks nothing about a session', async () => {
  const { fetch } = serve({ session: false });

  const { screen } = await open('/setup');

  await expect.element(screen.getByRole('button', { name: 'Add passkey' })).toBeVisible();
  expect(screen.getByRole('navigation').elements()).toEqual([]);
  expect(fetch).not.toHaveBeenCalled();
});

test.for(['/setup/', '/SETUP', '/%73etup'])('%s does not show the setup form', async (address) => {
  serve({ session: false });

  const { screen } = await open(address);

  await expect.element(screen.getByRole('button', { name: 'Sign in' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Add passkey' }).elements()).toEqual([]);
});

test('a slow start says what it waits for, and a quick one does not flash', async () => {
  vi.stubGlobal('fetch', () => new Promise(() => {}));

  const { screen } = await open('/');

  const waiting = screen.getByText('Checking whether you are signed in.');
  await expect.element(waiting).toBeInTheDocument();
  await expect.element(waiting).toHaveAttribute('role', 'status');
  const { animationDelay, animationFillMode } = getComputedStyle(waiting.element());
  expect(Number.parseFloat(animationDelay)).toBeGreaterThanOrEqual(0.3);
  // Unseen until the delay is over.
  expect(animationFillMode).toBe('backwards');
});

test('a visitor signs in, and is then on the page that was asked for', async () => {
  const { fetch } = serve({ session: false });
  usePasskey();
  const { screen, router } = await open('/up-next');
  await expect.element(screen.getByRole('button', { name: 'Sign in' })).toBeVisible();
  expect(document.activeElement).toBe(document.body);
  expect(screen.getByRole('navigation').elements()).toEqual([]);
  expect(fetch.mock.calls.map(([path]) => path)).toEqual(['/api/auth/session']);

  await screen.getByRole('button', { name: 'Sign in' }).click();

  await expect.element(heading(screen, 'Up next')).toHaveFocus();
  expect(router.history.location.pathname).toBe('/up-next');
});

test('a refusal asked for ahead, before signing in, does not end the session that follows', async () => {
  serve({ session: false, items: [listed(1, 'Invented Lantern')] });
  usePasskey();
  // What public/theme.js leaves behind on a marked device whose session has expired.
  localStorage.setItem('signed-in', 'yes');
  const path = '/api/stubs/search';
  window.ahead = {
    '/api/auth/session': Promise.resolve(new Response(null, { status: 204 })),
    [`${path}{"statuses":["watching","paused"]}`]: Promise.resolve(signedOut()),
    [`${path}{"statuses":["watched"],"order":"latest"}`]: Promise.resolve(signedOut()),
  };
  onTestFinished(forgetAhead);
  const queryClient = createQueryClient();
  await openLibrary(queryClient);
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: ['/'] }) });
  const screen = await render(<App router={router} queryClient={queryClient} />);

  await screen.getByRole('button', { name: 'Sign in' }).click();

  await expect.element(screen.getByRole('heading', { name: 'Invented Lantern' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Sign in' }).elements()).toEqual([]);
});

test('a sign-out in another tab that was heard before the app was there is acted on', async () => {
  serve({ items: [listed(1, 'Invented Lantern')] });
  localStorage.setItem('signed-in', 'yes');
  window.earlySignOut = {
    channel: new BroadcastChannel('counterfoil-session'),
    isSignedOut: true,
  };

  const { screen } = await open('/');

  await expect.element(screen.getByRole('button', { name: 'Sign in' })).toBeVisible();
  expect(localStorage.getItem('signed-in')).toBeNull();
});

/** A screen with something half done, and a request that the server may refuse. */
function Draft() {
  const [text, setText] = useState('');
  return (
    <>
      <label>
        Note
        <input value={text} onChange={(event) => setText(event.target.value)} />
      </label>
      <button type="button" onClick={() => ask(api.changes.$get({ query: {} }))}>
        Ask
      </button>
    </>
  );
}

test('a refused request leads to sign-in, and loses nothing that was typed', async () => {
  const { state } = serve();
  usePasskey();
  const { screen } = await open('/add', withScreen('/add', Draft));
  await screen.getByLabelText('Note').fill('Half a thought');

  state.session = false;
  await screen.getByRole('button', { name: 'Ask' }).click();

  await expect.element(screen.getByRole('button', { name: 'Sign in' })).toBeVisible();
  await expect
    .element(screen.getByRole('status'))
    .toHaveTextContent('Your session has ended. Sign in again to carry on where you were.');
  await expect.element(heading(screen, 'Counterfoil')).toHaveFocus();
  await expect.element(screen.getByLabelText('Note')).not.toBeVisible();

  await screen.getByRole('button', { name: 'Sign in' }).click();

  await expect.element(screen.getByLabelText('Note')).toHaveValue('Half a thought');
  await expect.element(heading(screen, 'Add')).toHaveFocus();
});

test('if sign-in cannot be fetched that is said, what was typed is kept, and it can be tried again', async () => {
  const { state } = serve();
  usePasskey();
  const { screen } = await open('/add', withScreen('/add', Draft));
  await screen.getByLabelText('Note').fill('Half a thought');
  // Every time until tried again, as strict mode asks twice.
  vi.mocked(loadSignInPage).mockRejectedValue(new TypeError('Failed to fetch'));
  onTestFinished(() => {
    vi.mocked(loadSignInPage).mockRestore();
  });

  state.session = false;
  await screen.getByRole('button', { name: 'Ask' }).click();

  await expect.element(screen.getByText('The sign-in page did not load.')).toBeVisible();
  await expect.element(heading(screen, 'This did not load')).toHaveFocus();
  vi.mocked(loadSignInPage).mockRestore();
  await screen.getByRole('button', { name: 'Try again' }).click();
  await screen.getByRole('button', { name: 'Sign in' }).click();

  await expect.element(screen.getByLabelText('Note')).toHaveValue('Half a thought');
});

test.for([
  { answer: false, reloads: 0 },
  { answer: true, reloads: 1 },
])(
  'a sign-in page that fails twice is got by reloading, which asks first about words: $answer',
  async ({ answer, reloads }) => {
    const { state } = serve();
    usePasskey();
    const { screen } = await open('/add', withScreen('/add', Draft));
    await screen.getByLabelText('Note').fill('Half a thought');
    vi.mocked(reloadPage).mockClear();
    vi.mocked(loadSignInPage).mockRejectedValue(new TypeError('Failed to fetch'));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(answer);
    onTestFinished(() => {
      vi.mocked(loadSignInPage).mockRestore();
      confirm.mockRestore();
    });

    state.session = false;
    await screen.getByRole('button', { name: 'Ask' }).click();
    await screen.getByRole('button', { name: 'Try again' }).click();
    await screen.getByRole('button', { name: 'Reload the page' }).click();

    expect(confirm).toHaveBeenCalledWith('Reloading will lose what you have not saved.');
    expect(reloadPage).toHaveBeenCalledTimes(reloads);
  },
);

test('a library that was refused is asked for again after signing in', async () => {
  const { state } = serve({ items: [listed(1, 'Silt')] });
  usePasskey();
  state.library = () => {
    state.session = false;
    state.library = undefined;
    return signedOut();
  };
  const { screen } = await open('/');
  // A person takes a while to sign in, and the refusal has been drawn behind by then.
  await expect.element(screen.getByText('This did not load')).toBeInTheDocument();

  await screen.getByRole('button', { name: 'Sign in' }).click();

  await expect.element(screen.getByRole('heading', { level: 4, name: 'Silt' })).toBeVisible();
});

test('signing out leaves nothing of the library, and then signs in again', async () => {
  const { fetch } = serve({ items: [listed(1, 'Silt')] });
  usePasskey();
  const { screen, queryClient } = await open('/');
  await expect.element(screen.getByText('Silt')).toBeVisible();
  await goTo(screen, 'Settings');

  await screen.getByRole('button', { name: 'Sign out' }).click();

  await expect.element(heading(screen, 'Counterfoil')).toHaveFocus();
  expect(fetch).toHaveBeenCalledWith('/api/sign-out', expect.objectContaining({ method: 'POST' }));
  expect(queryClient.getQueryData(['stubs'])).toBeUndefined();
  expect(document.body.textContent).not.toContain('Silt');
  await screen.getByRole('button', { name: 'Sign in' }).click();
  await expect.element(heading(screen, 'Settings')).toHaveFocus();
});

test('signing out works even if the session has already ended', async () => {
  const { state } = serve();
  const { screen } = await open('/settings');
  await expect.element(heading(screen, 'Settings')).toBeVisible();
  // What the page asks for has arrived, or its refusal would sign out before the button does.
  await expect.element(screen.getByText('Time zone now: Europe/London')).toBeVisible();

  localStorage.setItem('layout', 'list');
  state.session = false;
  await screen.getByRole('button', { name: 'Sign out' }).click();

  await expect
    .element(screen.getByRole('status'))
    .toHaveTextContent('Sign in with your passkey to open your library.');
  await expect.element(screen.getByRole('alert')).toBeEmptyDOMElement();
  // The choice of grid or list goes with the rest of what the device held.
  expect(localStorage.getItem('layout')).toBeNull();
});

test('the library shows its stubs, with status and rating in words', async () => {
  serve({
    items: [
      listed(1, 'Silt', { status: 'watched', rating: 8 }),
      listed(2, 'The Lamp Room', { status: 'watching' }),
    ],
  });

  const { screen } = await open('/');

  await expect.element(screen.getByRole('heading', { level: 4, name: 'Silt' })).toBeVisible();
  await expect.element(screen.getByText('2 titles').first()).toBeVisible();
  await expect.element(screen.getByText('Watched', { exact: true })).toBeVisible();
  await expect.element(screen.getByText('Rated 8 out of 10')).toBeInTheDocument();
  await expect.element(screen.getByText('Film, 1998').first()).toBeVisible();
  // Torn once watched, and only then.
  const torn = [...document.querySelectorAll('article')].map((stub) => 'torn' in stub.dataset);
  // What is being watched comes first.
  expect(torn).toEqual([false, true]);
});

test('a library with more than a page says that it shows the newest', async () => {
  // Held back, so that the count stays as it is before the next page arrives.
  let pages = 0;
  const { fetch } = serve();
  const answer = fetch.getMockImplementation();
  fetch.mockImplementation(async (path: string, init?: RequestInit) => {
    if (!String(init?.body).includes('"watched"')) {
      return (answer as NonNullable<typeof answer>)(path, init);
    }
    pages += 1;
    return pages === 1
      ? Response.json({ items: [listed(1, 'Silt')], next: 'more' })
      : new Promise<Response>(() => {});
  });

  const { screen } = await open('/');

  await expect
    .element(screen.getByText('More than 1 title', { exact: true }).first())
    .toBeVisible();
});

test('an empty library offers to add something, or to connect Claude', async () => {
  serve();

  const { screen } = await open('/');

  await expect
    .element(screen.getByRole('heading', { level: 2, name: 'Your library is empty' }))
    .toBeVisible();
  const address = screen.getByText(`${location.origin}/mcp`);
  await expect.element(address).toBeVisible();
  // Set in the app's own face.
  expect(getComputedStyle(address.element()).fontFamily).toContain('Archivo');
  await expect.element(screen.getByText(/Claude can search your library/)).toBeVisible();
  const add = screen.getByRole('main').getByRole('link', { name: 'Add a title' });
  await expect.element(add).toHaveAttribute('href', '/add');
});

test('says that it is loading under the heading, with the tabs in place', async () => {
  serve({ library: () => new Promise(() => {}) });

  const { screen } = await open('/');

  await expect.element(screen.getByText('Loading.')).toBeInTheDocument();
  await expect.element(heading(screen, 'Stubs')).toBeVisible();
  await expect.element(tabLink(screen, 'Add')).toBeVisible();
});

const MARK = 'signed-in';
const markDevice = () => localStorage.setItem(MARK, 'yes');

/** An answer about the session that comes when the test says. */
function heldCheck() {
  let answer: (response: Response) => void = () => {};
  let lose: () => void = () => {};
  const sessions = () =>
    new Promise<Response>((resolve, reject) => {
      answer = resolve;
      lose = () => reject(new TypeError('Failed to fetch'));
    });
  return {
    sessions,
    yes: () => answer(Response.json({})),
    no: () => answer(new Response(null, { status: 204 })),
    lose: () => lose(),
  };
}

const boxOf = (element: Element) => {
  const { x, y, width, height } = element.getBoundingClientRect();
  return { x, y, width, height };
};

/** The search field, and where the first stubs are. */
function firstScreen(search: Element | null, stubs: readonly Element[]) {
  return [search as Element, ...stubs.slice(0, 3)].map(boxOf);
}

function expectAt(now: readonly ReturnType<typeof boxOf>[], then: typeof now, when: string) {
  for (const [at, box] of now.entries()) {
    for (const side of ['x', 'y', 'width', 'height'] as const) {
      expect
        .soft(Math.abs(box[side] - (then[at]?.[side] ?? 0)), `${when}: ${side} of ${at}`)
        .toBeLessThan(1.5);
    }
  }
}

test.for([
  [320, '200%', 'grid'],
  [430, '', 'grid'],
  [700, '', 'grid'],
  [900, '', 'grid'],
  [940, '', 'grid'],
  [980, '', 'grid'],
  [1050, '', 'grid'],
  [1100, '', 'grid'],
  [1170, '', 'grid'],
  [1440, '', 'grid'],
  [320, '200%', 'list'],
  [430, '', 'list'],
  [1440, '', 'list'],
] as const)(
  'at %ipx %s as a %s the search and first stubs stay where they are drawn',
  async (size) => {
    await expectDrawnAsItArrives(size, 'watching');
  },
);

test.for([
  // Narrow enough on every system for the longest order to be wider than its room.
  [280, '200%', 'list'],
  [320, '200%', 'grid'],
  [430, '', 'grid'],
  [1440, '', 'grid'],
  [320, '200%', 'list'],
  [430, '', 'list'],
  [1440, '', 'list'],
] as const)(
  'at %ipx %s as a %s, with nothing being watched, they are drawn where they arrive',
  async (size) => {
    const seen = ['Silt', 'Kite', 'Dune'].map((name, at) => listed(at + 1, name));
    markDevice();
    // What the device saw the last time that it showed the library.
    serve({ items: seen });
    const before = await open('/');
    await expect.element(before.screen.getByRole('heading', { name: 'Watched' })).toBeVisible();
    await before.screen.unmount();

    await expectDrawnAsItArrives(size, 'watched');
  },
);

async function expectDrawnAsItArrives(
  [width, fontSize, layout]: readonly [number, string, 'grid' | 'list'],
  status: 'watching' | 'watched',
) {
  await page.viewport(width, 900);
  document.documentElement.style.fontSize = fontSize;
  localStorage.setItem('layout', layout);
  const items = ['Silt', 'Kite', 'Dune'].map((name, at) => listed(at + 1, name, { status }));
  let finish = () => {};
  const rest = new Promise<void>((done) => {
    finish = done;
  });
  // As on a device that was signed in, with more to come until what was given up on is known.
  markDevice();
  const check = heldCheck();
  serve({
    sessions: check.sessions,
    items,
    next: null,
    library: (init) =>
      String(init?.body).includes('"dropped"')
        ? rest.then(() => Response.json({ items: [], next: null }))
        : undefined,
  });
  const { screen } = await open('/');
  await expect.element(screen.getByText('Loading.')).toBeInTheDocument();
  await document.fonts.ready;
  const waiting = screen.getByText('Loading.').element().parentElement as Element;
  const blanks = firstScreen(waiting.querySelector('[data-blank="search"]'), [
    ...waiting.querySelectorAll('[data-blank="stub"]'),
  ]);
  const real = () =>
    firstScreen(screen.getByRole('searchbox').element(), screen.getByRole('article').elements());
  const count = () => document.querySelector('search > p')?.textContent;

  check.yes();
  await expect.poll(count).toBe('More than 3 titles');
  await expect.element(screen.getByRole('heading', { name: 'Silt' })).toBeVisible();
  expectAt(blanks, real(), 'blank to first answer');
  const first = real();

  finish();
  await expect.poll(count).toBe('3 titles');
  expectAt(first, real(), 'first answer to final');
}

test('what is drawn for the library fits a narrow phone with large text', async () => {
  await page.viewport(320, 640);
  document.documentElement.style.fontSize = '200%';
  serve({ library: () => new Promise<Response>(() => {}) });
  const { screen } = await open('/');
  await expect.element(screen.getByText('Loading.')).toBeInTheDocument();

  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);
});

test('a page of a tab is drawn as blank tickets while its code comes', async () => {
  serve();
  const Never = lazy(() => new Promise<never>(() => {}));
  const { screen } = await open('/up-next', withScreen('/up-next', Never));

  await expect.element(screen.getByText('Loading.')).toBeInTheDocument();
  const waiting = screen.getByText('Loading.').element().parentElement as Element;
  expect(waiting.getBoundingClientRect().height).toBeGreaterThan(100);
});

test('a screen that fails says why, keeps the tabs, and tries again', async () => {
  const { state } = serve({ items: [listed(1, 'Silt')] });
  state.library = () =>
    Response.json({ error: { code: 'internal', message: 'It broke.' } }, { status: 500 });
  const { screen } = await open('/');
  // In the words of this app, which can be translated, and not the server's.
  await expect
    .element(screen.getByRole('alert').getByText('Something went wrong on the server.'))
    .toBeVisible();
  await goTo(screen, 'Settings');
  await expect.element(heading(screen, 'Settings')).toHaveFocus();
  await goTo(screen, 'Stubs');

  state.library = undefined;
  await screen.getByRole('button', { name: 'Try again' }).click();

  await expect.element(screen.getByRole('heading', { level: 4, name: 'Silt' })).toBeVisible();
  // The button that had focus is gone.
  await expect.element(heading(screen, 'Stubs')).toHaveFocus();
});

test('a refusal that this app does not know is given in the words of the server', async () => {
  serve({
    library: () =>
      Response.json({ error: { code: 'brand_new', message: 'A new reason.' } }, { status: 400 }),
  });

  const { screen } = await open('/');

  await expect.element(screen.getByRole('alert').getByText('A new reason.')).toBeVisible();
});

function Other() {
  const { data } = useSuspenseQuery({
    queryKey: ['other'],
    queryFn: async (): Promise<string> => {
      throw new LoadFailure('No.');
    },
  });
  return <p>{data}</p>;
}

test('trying again keeps what another tab has loaded, though it could not be refreshed', async () => {
  const { state } = serve({ items: [listed(1, 'Silt')] });
  const { screen, queryClient } = await open('/', withScreen('/add', Other));
  await expect.element(screen.getByText('Silt')).toBeVisible();
  state.library = () => Promise.reject(new TypeError('Failed to fetch'));
  await queryClient.refetchQueries({ queryKey: ['stubs'] });
  await goTo(screen, 'Add');
  await expect.element(heading(screen, 'Add')).toHaveFocus();

  await screen.getByRole('button', { name: 'Try again' }).click();

  expect(queryClient.getQueryData(['stubs', 'active', 'all'])).toBeDefined();
});

test('with no network from the start, says that it is offline', async () => {
  serve({ sessions: () => Response.json({}) });
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

  const { screen } = await open('/');

  await expect.element(screen.getByText(/What you see may be out of date/)).toBeVisible();
});

test.for([
  ['answers that it cannot', () => new Response('<p>Down</p>', { status: 503 })],
  ['does not answer', () => Promise.reject(new TypeError('Failed to fetch'))],
] as const)('a server that %s is not the same as being signed out', async ([, sessions]) => {
  const { state } = serve({ sessions, items: [listed(1, 'Silt')] });
  const { screen } = await open('/');

  await expect
    .element(screen.getByRole('heading', { name: 'The server cannot be reached' }))
    .toBeVisible();
  expect(screen.getByRole('button', { name: 'Sign in' }).elements()).toEqual([]);
  state.sessions = undefined;
  await screen.getByRole('button', { name: 'Try again' }).click();

  await expect.element(screen.getByText('Silt')).toBeVisible();
});

const CHANNEL = 'counterfoil-session';

test('signing out tells the other tabs, and leaves nothing behind on the device', async () => {
  serve();
  localStorage.setItem('theme', 'dark');
  document.documentElement.setAttribute('data-theme', 'dark');
  const other = new BroadcastChannel(CHANNEL);
  const heard = new Promise((resolve) => {
    other.onmessage = ({ data }) => resolve(data);
  });
  const { screen } = await open('/settings');

  await screen.getByRole('button', { name: 'Sign out' }).click();

  await expect(heard).resolves.toBe('signed-out');
  other.close();
  await expect.element(screen.getByRole('button', { name: 'Sign in' })).toBeVisible();
  expect(localStorage.length).toBe(0);
  expect(document.documentElement.dataset['theme']).toBeUndefined();
  await expect.poll(() => document.title).toBe('Counterfoil');
});

test('signed out in another tab, this one drops everything', async () => {
  serve({ items: [listed(1, 'Silt')] });
  const { screen, queryClient } = await open('/');
  await expect.element(screen.getByText('Silt')).toBeVisible();

  const other = new BroadcastChannel(CHANNEL);
  other.postMessage('signed-out');
  other.close();

  await expect.element(screen.getByRole('button', { name: 'Sign in' })).toBeVisible();
  expect(document.body.textContent).not.toContain('Silt');
  expect(queryClient.getQueryData(['stubs'])).toBeUndefined();
});

test.for([
  ['the tab takes focus again', () => new Event('focus')],
  [
    'the page comes back from the cache',
    () => new PageTransitionEvent('pageshow', { persisted: true }),
  ],
] as const)('the session is checked again when %s', async ([, event]) => {
  const { state } = serve({ items: [listed(1, 'Silt')] });
  const { screen } = await open('/');
  await expect.element(screen.getByText('Silt')).toBeVisible();

  state.session = false;
  window.dispatchEvent(event());

  await expect.element(screen.getByText(/Your session has ended/)).toBeVisible();
});

test('after a session has ended, the device can be cleared of what it held', async () => {
  const { state } = serve({ items: [listed(1, 'Silt')] });
  const { screen, queryClient } = await open('/');
  await expect.element(screen.getByText('Silt')).toBeVisible();
  state.session = false;
  window.dispatchEvent(new Event('focus'));
  // Kept, though unseen, so that nothing typed is lost.
  await expect.element(screen.getByText('Silt')).not.toBeVisible();

  await screen.getByRole('button', { name: 'Clear this device' }).click();

  await expect.poll(() => document.body.textContent).not.toContain('Silt');
  expect(queryClient.getQueryData(['stubs'])).toBeUndefined();
  await expect.element(screen.getByRole('button', { name: 'Sign in' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Clear this device' }).elements()).toEqual([]);
});

test('clearing the device signs out a session that another tab began since', async () => {
  const { state } = serve({ items: [listed(1, 'Silt')] });
  const { screen } = await open('/');
  await expect.element(screen.getByText('Silt')).toBeVisible();
  state.session = false;
  window.dispatchEvent(new Event('focus'));
  const clear = screen.getByRole('button', { name: 'Clear this device' });
  await expect.element(clear).toBeVisible();
  state.session = true;

  await clear.click();

  await expect.poll(() => state.session).toBe(false);
});

test('clearing works with no server, and a session that the server ended is not spoken of', async () => {
  const { state } = serve({ items: [listed(1, 'Silt')] });
  const { screen } = await open('/');
  await expect.element(screen.getByText('Silt')).toBeVisible();
  state.session = false;
  window.dispatchEvent(new Event('focus'));
  const clear = screen.getByRole('button', { name: 'Clear this device' });
  await expect.element(clear).toBeVisible();
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));

  await clear.click();

  await expect.poll(() => clear.elements()).toEqual([]);
  expect(document.body.textContent).not.toContain('Silt');
  await new Promise((resolve) => setTimeout(resolve, 500));
  expect(screen.getByText(/This device is cleared, but/).elements()).toEqual([]);
});

function Broken(): never {
  throw new Error('private details');
}

test('a screen with a fault offers to reload, and says nothing of the fault', async () => {
  serve();
  // React reports what an error boundary catches.
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});

  const { screen } = await open('/add', withScreen('/add', Broken));

  await expect.element(screen.getByRole('button', { name: 'Reload the page' })).toBeVisible();
  expect(document.body.textContent).not.toContain('private');
  await goTo(screen, 'Up next');
  await expect.element(heading(screen, 'Up next')).toHaveFocus();
});

test('reloading after a fault asks before words typed elsewhere are lost', async () => {
  serve();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.mocked(reloadPage).mockClear();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  onTestFinished(() => confirm.mockRestore());
  const tabs = withScreen('/add', Draft).map((tab) =>
    tab.path === '/up-next' ? { ...tab, Screen: Broken } : tab,
  );
  const { screen } = await open('/add', tabs);
  await screen.getByLabelText('Note').fill('Half a thought');
  await goTo(screen, 'Up next');

  await screen.getByRole('button', { name: 'Reload the page' }).click();

  expect(confirm).toHaveBeenCalledOnce();
  expect(reloadPage).not.toHaveBeenCalled();
});

test('offline, it says so, and that nothing has been loaded yet', async () => {
  serve();
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

  const { screen } = await open('/');

  await expect.element(screen.getByText(/You are offline, and this has not/)).toBeVisible();
  await expect.element(screen.getByText(/What you see may be out of date/)).toBeVisible();
  onlineManager.setOnline(true);
  await expect.element(screen.getByText('Your library is empty')).toBeVisible();
  expect(screen.getByText(/You are offline/).elements()).toEqual([]);
});

test('that there is no network is said where it can be seen, however far down the page is', async () => {
  serve();
  const { screen } = await open('/add', withScreen('/add', Long));
  await scrollPage(400);
  await expect.poll(() => window.scrollY).toBe(400);

  onlineManager.setOnline(false);

  const notice = screen.getByText(/You are offline/);
  await expect.element(notice).toBeInTheDocument();
  expect(notice.element().getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
});

/**
 * Sets the headings much wider than the condensed face does, as a system's own face would where
 * the app's has not arrived. Forced, so that it is the same on every system.
 */
function forceWideHeadings() {
  const style = document.createElement('style');
  // The whole of the font, as the app's own files have none of the wide faces.
  style.textContent = `
    @font-face { font-family: 'Wide'; font-stretch: 62% 125%; font-weight: 100 900; src: url('${wholeFont}'); }
    h1, h2, h3 { font-family: 'Wide' !important; font-stretch: 115% !important; }`;
  document.head.append(style);
  return () => style.remove();
}

/** The words of visible headings that are cut across two lines. */
async function cutWords(): Promise<string[]> {
  await document.fonts.load('800 expanded 32px Wide');
  await document.fonts.load('800 extra-condensed 32px "Archivo Variable"');
  await document.fonts.ready;
  const cut: string[] = [];
  for (const title of document.querySelectorAll('h1, h2, h3')) {
    const text = title.firstChild;
    if (!(text instanceof Text) || !title.checkVisibility()) continue;
    for (const { 0: word, index } of text.data.matchAll(/\S+/g)) {
      const range = document.createRange();
      range.setStart(text, index);
      range.setEnd(text, index + word.length);
      if (range.getClientRects().length > 1) cut.push(word);
    }
  }
  return cut;
}

test.for([
  ['sign-in', '/', { session: false }, 'Counterfoil'],
  ['setup', '/setup', {}, 'Set up Counterfoil'],
  ['an empty library', '/', {}, 'Stubs'],
  ['the library', '/', { items: [listed(1, 'Lantern'), listed(2, 'something')] }, 'Stubs'],
  ['Up next', '/up-next', {}, 'Up next'],
  ['Add', '/add', {}, 'Add'],
  ['Settings', '/settings', {}, 'Settings'],
] as const)(
  'large text on a small phone cuts no word of a heading on %s',
  async ([, address, server, name]) => {
    await page.viewport(320, 640);
    document.documentElement.style.fontSize = '200%';
    serve(server as Server);
    const restore = forceWideHeadings();

    const { screen } = await open(address);
    await expect.element(heading(screen, name)).toBeVisible();
    await expect.poll(() => document.body.textContent).not.toContain('Loading');

    expect(await cutWords()).toEqual([]);
    restore();
  },
);

test('a phone on its side leaves the rail room for its name', async () => {
  await page.viewport(932, 430);
  serve();
  const insets = { top: 0, left: 59, bottom: 21, right: 59 };
  await cdp().send('Emulation.setSafeAreaInsetsOverride', { insets });
  try {
    const { screen } = await open('/');
    const name = screen.getByRole('navigation').getByText('Counterfoil');
    await expect.element(name).toBeVisible();
    const before = name.element().getBoundingClientRect();
    expect(before.left).toBeGreaterThanOrEqual(59);
    await document.fonts.ready;
    const range = document.createRange();
    range.selectNodeContents(name.element());
    expect(range.getClientRects()).toHaveLength(1);
  } finally {
    await cdp().send('Emulation.setSafeAreaInsetsOverride', { insets: {} });
  }
});

test.for([
  ['/up-next', 'Up next'],
  ['/nowhere', 'There is no page here'],
] as const)('%s says what it has to say on a blank ticket', async ([address, name]) => {
  serve();

  const { screen } = await open(address);
  await expect.element(heading(screen, name)).toBeVisible();

  await expect.poll(() => document.querySelector('[data-blank]')).not.toBeNull();
  const face = document.querySelector('[data-blank] > *');
  expect(face && getComputedStyle(face).borderRightStyle).toBe('dashed');
});

test('sign-in is a ticket, with the button on the part that tears off', async () => {
  serve({ session: false });

  const { screen } = await open('/');
  const button = screen.getByRole('button', { name: 'Sign in' });
  await expect.element(button).toBeVisible();

  const [face, stub] = document.querySelectorAll('[data-blank] > *');
  expect(face && getComputedStyle(face).borderBottomStyle).toBe('dashed');
  expect(stub?.contains(button.element())).toBe(true);
});

test('what could not be refreshed is kept, and said to be out of date', async () => {
  const { state } = serve({ items: [listed(1, 'Silt')] });
  const { screen, queryClient } = await open('/');
  await expect.element(screen.getByText('Silt')).toBeVisible();

  state.library = () => Promise.reject(new TypeError('Failed to fetch'));
  await queryClient.refetchQueries({ queryKey: ['stubs'] });

  await expect.element(screen.getByText(/could not be refreshed/)).toBeVisible();
  await expect.element(screen.getByText('Silt')).toBeVisible();
  // Said in a place that was there before, or it might not be announced.
  expect(
    screen
      .getByText(/could not be refreshed/)
      .element()
      .closest('[role=status]'),
  ).not.toBeNull();
  state.library = undefined;
  await screen.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(() => screen.getByText(/could not be refreshed/).elements()).toEqual([]);
});

test('offline, only the lack of a connection is said, and not also that it is out of date', async () => {
  const { state } = serve({ items: [listed(1, 'Silt')] });
  const { screen, queryClient } = await open('/');
  await expect.element(screen.getByText('Silt')).toBeVisible();
  state.library = () => Promise.reject(new TypeError('Failed to fetch'));
  await queryClient.refetchQueries({ queryKey: ['stubs'] });
  await expect.element(screen.getByText(/could not be refreshed/)).toBeVisible();

  onlineManager.setOnline(false);

  await expect.element(screen.getByText(/What you see may be out of date/)).toBeVisible();
  expect(screen.getByText(/could not be refreshed/).elements()).toEqual([]);
  expect(screen.getByRole('button', { name: 'Try again' }).elements()).toEqual([]);
});

const polls = vi.fn();

/** A screen that polls, announces what it hears and can be focused. */
function Lively() {
  const [ticks, setTicks] = useState(0);
  useQuery({ queryKey: ['probe'], queryFn: () => polls(), refetchInterval: 1000 });
  useEffect(() => {
    const timer = setInterval(() => setTicks((count) => count + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <>
      <p aria-live="polite">{`Heard ${ticks} times`}</p>
      <button type="button">Press</button>
    </>
  );
}

test('a hidden tab does not poll, announce or take focus', async () => {
  serve();
  polls.mockReset().mockReturnValue(1);
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const { screen } = await open('/add', withScreen('/add', Lively));
  const announced = screen.getByText(/^Heard/);
  await expect.element(announced).toBeInTheDocument();
  await vi.advanceTimersByTimeAsync(3000);
  await expect.element(announced).toHaveTextContent('Heard 3 times');
  const whileShown = polls.mock.calls.length;
  expect(whileShown).toBeGreaterThanOrEqual(3);
  const button = screen.getByRole('button', { name: 'Press' }).element() as HTMLButtonElement;

  await goTo(screen, 'Up next');
  await expect.element(heading(screen, 'Up next')).toHaveFocus();
  await vi.advanceTimersByTimeAsync(5000);

  expect(polls).toHaveBeenCalledTimes(whileShown);
  // Kept, but drawn nowhere, so it is neither read out nor reached.
  expect(announced.element().checkVisibility()).toBe(false);
  await expect.element(announced).toHaveTextContent('Heard 3 times');
  button.focus();
  expect(document.activeElement).not.toBe(button);
});

function Long() {
  const [text, setText] = useState('');
  return (
    <>
      <label>
        Note
        <input value={text} onChange={(event) => setText(event.target.value)} />
      </label>
      <div style={{ height: '300vh' }} />
    </>
  );
}

test('each tab keeps what was in it, and its place', async () => {
  serve();
  const { screen } = await open('/add', withScreen('/add', Long));
  await screen.getByLabelText('Note').fill('Half a thought');
  await scrollPage(400);
  await expect.poll(() => window.scrollY).toBe(400);

  // The bar stays on screen however long the page is.
  const bar = screen.getByRole('navigation').element().getBoundingClientRect();
  expect(bar.bottom).toBe(window.innerHeight);

  // Pressed where they are. Playwright would first scroll the page to where the bar stands in it.
  const press = (name: string) => (tabLink(screen, name).element() as HTMLElement).click();
  press('Up next');
  await expect.element(heading(screen, 'Up next')).toHaveFocus();
  expect(window.scrollY).toBe(0);
  press('Add');

  await expect.element(heading(screen, 'Add')).toHaveFocus();
  await expect.poll(() => window.scrollY).toBe(400);
  await expect.element(screen.getByLabelText('Note')).toHaveValue('Half a thought');
});

test('a change of tab is not animated, by React or by the router', async () => {
  serve();
  const animate = vi.spyOn(document, 'startViewTransition');
  const { screen, router } = await open('/');
  await expect.element(screen.getByText('Your library is empty')).toBeVisible();
  animate.mockClear();

  await goTo(screen, 'Up next');

  await expect.element(heading(screen, 'Up next')).toHaveFocus();
  expect(animate).not.toHaveBeenCalled();
  // Off, so that the ticket that moves to its page is React's alone.
  expect(router.options.defaultViewTransition).toBeUndefined();
});

function WithSheet() {
  const sheet = useSheet('example');
  return (
    <>
      <button type="button" onClick={() => sheet.onOpenChange(true)}>
        Open sheet
      </button>
      <Sheet {...sheet} title="A sheet" closeLabel="Close">
        <p>Inside</p>
        <button type="button">The lowest button</button>
      </Sheet>
    </>
  );
}

test('Back closes an open sheet, and closing it leaves nothing to go back to', async () => {
  serve();
  const { screen, history } = await open('/up-next', withScreen('/add', WithSheet));
  await goTo(screen, 'Add');
  const sheet = screen.getByRole('dialog');
  const opener = screen.getByRole('button', { name: 'Open sheet' });

  await opener.click();
  await expect.element(sheet).toBeVisible();
  history.back();

  await expect.poll(() => sheet.elements()).toEqual([]);
  await expect.element(heading(screen, 'Add')).toBeVisible();

  await opener.click();
  await screen.getByRole('button', { name: 'Close' }).click();
  await expect.poll(() => sheet.elements()).toEqual([]);
  await expect.element(opener).toHaveFocus();
  history.back();
  await expect.element(heading(screen, 'Up next')).toBeVisible();
});

test('nothing of the frame lies over an open sheet', async () => {
  serve();
  const { screen } = await open('/add', withScreen('/add', WithSheet));
  await screen.getByRole('button', { name: 'Open sheet' }).click();
  const lowest = screen.getByRole('button', { name: 'The lowest button' });
  await expect.element(lowest).toBeVisible();
  await Promise.all(document.getAnimations().map((animation) => animation.finished));

  const { x, y, width, height } = lowest.element().getBoundingClientRect();

  expect(document.elementFromPoint(x + width / 2, y + height / 2)).toBe(lowest.element());
});

function Named({ params }: { params: Readonly<Record<string, string>> }) {
  return <p>{`This is ${params['id']}`}</p>;
}

const titlePage: Page = { path: 'titles/$id', name: () => 'A title', Screen: Named };

test('a page that is not a tab is drawn in the frame, under its own name', async () => {
  serve();
  const { screen, router } = await open('/titles/silt', undefined, [titlePage]);

  await expect.element(heading(screen, 'A title')).toBeVisible();
  await expect.element(screen.getByText('This is silt')).toBeVisible();
  await expect.poll(() => document.title).toBe('A title · Counterfoil');
  await goTo(screen, 'Up next');
  await expect.element(heading(screen, 'Up next')).toHaveFocus();
  expect(screen.getByText('This is silt').elements()).toEqual([]);
  router.history.back();

  await expect.element(heading(screen, 'A title')).toHaveFocus();
  await expect.element(screen.getByText('This is silt')).toBeVisible();
});

function lazyScreen(load: () => Promise<{ default: () => ReactNode }>) {
  return { Screen: lazy(load), load };
}

test('a screen whose code could not be fetched offline says so, and offers to load it later', async () => {
  serve();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const missing = lazyScreen(() =>
    Promise.reject(new TypeError('Failed to fetch dynamically imported module: /add.js')),
  );
  const screens = tabs.map((tab) => (tab.path === '/add' ? { ...tab, ...missing } : tab));
  const { screen } = await open('/', screens);
  await expect.element(heading(screen, 'Stubs')).toBeVisible();
  onlineManager.setOnline(false);

  await goTo(screen, 'Add');

  await expect.element(screen.getByText(/You are offline, and this has not/)).toBeVisible();
  expect(screen.getByRole('button', { name: 'Reload the page' }).elements()).toEqual([]);
  expect(reloadPage).not.toHaveBeenCalled();
  // The connection returns while another tab is in front.
  await goTo(screen, 'Stubs');
  onlineManager.setOnline(true);
  await goTo(screen, 'Add');
  await expect.element(screen.getByText(/You are back online/)).toBeVisible();
  // By itself it would lose what was typed elsewhere.
  expect(reloadPage).not.toHaveBeenCalled();
  await screen.getByRole('button', { name: 'Reload the page' }).click();
  expect(reloadPage).toHaveBeenCalledOnce();
});

test('a tab that is tapped again before the page has changed is still gone to', async () => {
  serve();
  const { screen, router } = await open('/add');
  await expect.element(heading(screen, 'Add')).toBeVisible();

  // Both before React can draw the first of them.
  (tabLink(screen, 'Stubs').element() as HTMLElement).click();
  (tabLink(screen, 'Add').element() as HTMLElement).click();

  await expect.poll(() => router.state.status).toBe('idle');
  expect(router.state.location.pathname).toBe('/add');
  await expect.element(heading(screen, 'Add')).toBeVisible();
});

/** The other three tabs, each with a watch on the fetching of its code. */
function watchTabs() {
  const loads = new Map(['/up-next', '/add', '/settings'].map((path) => [path, vi.fn()]));
  const screens = tabs.map((tab) => {
    const prepare = loads.get(tab.path);
    return prepare ? { ...tab, prepare } : tab;
  });
  const fetched = () =>
    [...loads].filter(([, load]) => load.mock.calls.length > 0).map(([at]) => at);
  return { screens, fetched };
}

test('the code of another tab is not fetched until it is reached for, however long it takes', async () => {
  serve({ items: [listed(1, 'Silt')] });
  const { screens, fetched } = watchTabs();
  // They still run by themselves, so that the library arrives as usual.
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'requestIdleCallback', 'cancelIdleCallback'],
    shouldAdvanceTime: true,
  });
  const { screen } = await open('/', screens);
  await expect.element(screen.getByText('Silt')).toBeVisible();

  await vi.advanceTimersByTimeAsync(60_000);

  expect(fetched()).toEqual([]);
});

test.for(['pointer down', 'hover', 'focus'] as const)(
  'the code of a tab is fetched on %s on its link',
  async (reach) => {
    serve();
    const { screens, fetched } = watchTabs();
    const { screen } = await open('/', screens);
    // Or the link to add a title could appear while the tab of the same name is looked for.
    await expect.element(screen.getByText('Your library is empty')).toBeVisible();
    await expect.element(tabLink(screen, 'Add')).toBeVisible();
    const link = tabLink(screen, 'Add').element() as HTMLElement;

    if (reach === 'hover') await userEvent.hover(link);
    else if (reach === 'focus') link.focus();
    else link.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));

    await expect.poll(fetched).toEqual(['/add']);
  },
);

test('reaching the bar by keyboard leaves the page where it was', async () => {
  serve();
  const { screen } = await open('/add', withScreen('/add', Long));
  await expect.element(screen.getByLabelText('Note')).toBeVisible();
  await scrollPage(800);
  await expect.poll(() => window.scrollY).toBe(800);

  (tabLink(screen, 'Stubs').element() as HTMLElement).focus();
  await userEvent.tab();

  await expect.element(tabLink(screen, 'Up next')).toHaveFocus();
  expect(window.scrollY).toBe(800);
});

test('forward, like back, returns to the place that was left', async () => {
  serve();
  const { screen, history } = await open('/up-next', withScreen('/add', Long));
  await goTo(screen, 'Add');
  await expect.element(heading(screen, 'Add')).toHaveFocus();
  await scrollPage(400);
  await expect.poll(() => window.scrollY).toBe(400);

  history.back();
  await expect.element(heading(screen, 'Up next')).toHaveFocus();
  history.forward();

  await expect.element(heading(screen, 'Add')).toHaveFocus();
  await expect.poll(() => window.scrollY).toBe(400);
});

test.for(['light', 'dark'] as const)(
  'the current tab is filled with ink in the %s theme, and keyboard focus rings it clear of the fill',
  async (theme) => {
    serve();
    const { screen } = await open('/up-next');
    await expect.element(heading(screen, 'Up next')).toBeVisible();
    document.documentElement.dataset['theme'] = theme;

    const look = (name: string) => getComputedStyle(tabLink(screen, name).element());
    const current = look('Up next');
    const body = getComputedStyle(document.body);

    expect(current.backgroundColor).toBe(body.color);
    expect(current.color).toBe(body.backgroundColor);
    expect(current.borderTopColor).toBe(look('Add').borderTopColor);
    expect(current.outlineStyle).toBe('none');

    (tabLink(screen, 'Stubs').element() as HTMLElement).focus();
    await userEvent.tab();
    await expect.element(tabLink(screen, 'Up next')).toHaveFocus();

    // The fill stops short of the ring, so the two never run together.
    expect(current.outlineStyle).toBe('solid');
    expect(current.outlineColor).not.toBe(current.backgroundColor);
    expect(current.backgroundClip).toBe('padding-box');
    expect(Number.parseFloat(current.borderTopWidth)).toBeGreaterThan(
      Number.parseFloat(current.outlineWidth),
    );
    expect(Number.parseFloat(current.outlineOffset)).toBe(-Number.parseFloat(current.outlineWidth));
  },
);

test('no part of a stub lies over the bar as the library scrolls under it', async () => {
  await page.viewport(430, 800);
  serve({ items: Array.from({ length: 12 }, (_, index) => listed(index + 1, `Title ${index}`)) });
  const { screen } = await open('/');
  await expect.element(screen.getByText('Title 0')).toBeVisible();
  const bar = screen.getByRole('navigation').element();
  const { top, bottom } = bar.getBoundingClientRect();
  const ticket = document.querySelector('article') as Element;
  const column = ticket.getBoundingClientRect().right - 4;

  // Down the column where stubs have their ends, at every height of the bar.
  for (let y = top + 2; y < bottom; y += 4) {
    expect(bar.contains(document.elementFromPoint(column, y))).toBe(true);
  }
});

/**
 * What it asks for is for an app that opens after it. Here that would be the app of a later test,
 * so it is forgotten. Call `serve` first, or it asks the test runner's server.
 */
async function loadThemeScript() {
  const script = document.createElement('script');
  script.src = '/theme.js';
  const loaded = new Promise((resolve, reject) => {
    script.onload = resolve;
    script.onerror = reject;
  });
  document.head.append(script);
  await loaded;
  script.remove();
  forgetAhead();
  window.earlySignOut?.channel.close();
  delete window.earlySignOut;
}

test('the theme follows the system unless one is chosen, and is kept', async () => {
  serve();
  const { screen } = await open('/settings');
  const option = (name: string) => screen.getByRole('radio', { name });
  await expect.element(option('Automatic')).toBeChecked();

  await option('Dark').click();
  expect(document.documentElement.dataset['theme']).toBe('dark');

  // As the next page load does, before anything is drawn.
  document.documentElement.removeAttribute('data-theme');
  await loadThemeScript();
  expect(document.documentElement.dataset['theme']).toBe('dark');

  await option('Automatic').click();
  expect(document.documentElement.dataset['theme']).toBeUndefined();
  await loadThemeScript();
  expect(document.documentElement.dataset['theme']).toBeUndefined();
});

test('the tabs work by keyboard', async () => {
  serve();
  const { screen } = await open('/');
  await expect.element(screen.getByText('Your library is empty')).toBeVisible();

  await userEvent.tab();
  await userEvent.tab();
  await expect.element(tabLink(screen, 'Up next')).toHaveFocus();
  await userEvent.keyboard('{Enter}');

  await expect.element(heading(screen, 'Up next')).toHaveFocus();
});

test.for([
  [430, 'bottom'],
  [899, 'bottom'],
  [900, 'side'],
  [1440, 'side'],
] as const)('at %ipx wide the tabs are at the %s', async ([width, place]) => {
  await page.viewport(width, 800);
  serve();
  const { screen } = await open('/');
  await expect.element(screen.getByText('Your library is empty')).toBeVisible();

  const bar = screen.getByRole('navigation').element().getBoundingClientRect();
  const main = screen.getByRole('main').element().getBoundingClientRect();

  if (place === 'side') {
    expect(bar.right).toBeLessThanOrEqual(main.left);
    expect(bar.height).toBe(800);
  } else {
    expect(bar.bottom).toBe(800);
    expect(bar.width).toBe(width);
  }
  expect(main.width).toBeLessThanOrEqual(1024);
});

const library = [
  listed(1, 'Silt', { status: 'watched', rating: 8 }),
  listed(2, 'Pneumonoultramicroscopicsilicovolcanoconiosis'),
];

async function problems() {
  await document.fonts.ready;
  await Promise.all(document.getAnimations().map((animation) => animation.finished));
  const { violations } = await axe.run(document.body);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);
  return violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)]);
}

test.for(['light', 'dark'] as const)(
  'every screen is accessible on a small phone with large text in the %s theme',
  async (theme) => {
    await page.viewport(320, 640);
    document.documentElement.dataset['theme'] = theme;
    document.documentElement.style.fontSize = '200%';
    const { state } = serve({ items: library });
    const { screen } = await open('/');
    await expect.element(screen.getByText('Silt')).toBeVisible();
    expect(await problems()).toEqual([]);

    for (const name of ['Up next', 'Add', 'Settings']) {
      await goTo(screen, name);
      if (name === 'Add') {
        // Its form opens over it, and is closed to get on.
        const form = screen.getByRole('dialog');
        await expect.element(form.getByRole('textbox', { name: 'Title' })).toHaveFocus();
        expect(await problems()).toEqual([]);
        await form.getByRole('button', { name: 'Close' }).click();
        await expect.element(form).not.toBeInTheDocument();
      } else {
        await expect.element(heading(screen, name)).toHaveFocus();
      }
      await expect.poll(() => document.body.textContent).not.toContain('Loading');
      expect(await problems()).toEqual([]);
    }
    state.session = false;
    await screen.getByRole('button', { name: 'Sign out' }).click();
    await expect.element(screen.getByRole('button', { name: 'Sign in' })).toBeVisible();
    expect(await problems()).toEqual([]);
    await screen.unmount();

    serve();
    const empty = await open('/');
    await expect.element(empty.screen.getByText('Your library is empty')).toBeVisible();
    expect(await problems()).toEqual([]);
  },
);

test.for(['light', 'dark'] as const)(
  'what can go wrong, and a sheet, are accessible on a small phone in the %s theme',
  async (theme) => {
    await page.viewport(320, 640);
    document.documentElement.dataset['theme'] = theme;
    document.documentElement.style.fontSize = '200%';
    const { state } = serve({ items: library });
    const { screen, queryClient } = await open('/', withScreen('/add', WithSheet));
    await expect.element(screen.getByText('Silt')).toBeVisible();

    state.library = () => Promise.reject(new TypeError('Failed to fetch'));
    await queryClient.refetchQueries({ queryKey: ['stubs'] });
    await expect.element(screen.getByText(/could not be refreshed/)).toBeVisible();
    expect(await problems()).toEqual([]);
    onlineManager.setOnline(false);
    await expect.element(screen.getByText(/What you see may be out of date/)).toBeVisible();
    expect(await problems()).toEqual([]);
    onlineManager.setOnline(true);

    await goTo(screen, 'Add');
    await screen.getByRole('button', { name: 'Open sheet' }).click();
    await expect.element(screen.getByRole('dialog')).toBeVisible();
    expect(await problems()).toEqual([]);
    await screen.unmount();

    serve({ library: () => Response.json({ error: { code: 'internal', message: 'No.' } }) });
    const failed = await open('/');
    await expect.element(failed.screen.getByRole('button', { name: 'Try again' })).toBeVisible();
    expect(await problems()).toEqual([]);
    await failed.screen.unmount();

    serve({ sessions: () => new Response(null, { status: 503 }) });
    const unreachable = await open('/');
    await expect
      .element(unreachable.screen.getByRole('button', { name: 'Try again' }))
      .toBeVisible();
    expect(await problems()).toEqual([]);
  },
);

test('is compiled by React Compiler', () => {
  // The compiler keeps what a component made in a cache of this kind.
  expect(App.toString()).toMatch(/_c\(\d+\)/);
});

/* Opening on a device that was signed in last time. */

/** Everything that is drawn from now on, however soon it goes again. */
function watchDrawn() {
  const drawn: string[] = [];
  const note = () => {
    drawn.push(document.body.textContent ?? '');
    // The sign-in page has an empty one, ready for what may go wrong there.
    if (document.querySelector('[role="alert"]:not(:empty)')) drawn.push('an alert');
  };
  const observer = new MutationObserver(note);
  observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  onTestFinished(() => observer.disconnect());
  return () => drawn.join(' ');
}

const stubRequests = (fetch: ReturnType<typeof serve>['fetch']) =>
  fetch.mock.calls.filter(([path]) => path === '/api/stubs/search').length;

/** Long enough for an answer that is not held to have been drawn. */
const settle = () => new Promise((done) => setTimeout(done, 50));

const silt = [listed(1, 'Silt', { status: 'watching' })];

test('a device that was signed in shows the frame at once, and nothing of the library until the server says so', async () => {
  markDevice();
  const check = heldCheck();
  const { fetch } = serve({ sessions: check.sessions, items: silt });
  const drawn = watchDrawn();

  const { screen, queryClient } = await open('/');

  await expect.element(heading(screen, 'Stubs')).toBeVisible();
  const bar = screen.getByRole('navigation').element();
  // There with the frame, not after a moment.
  const tickets = screen.getByText('Loading.').element().parentElement as Element;
  expect(getComputedStyle(tickets).opacity).toBe('1');
  await expect.poll(() => stubRequests(fetch)).toBeGreaterThan(0);
  await settle();
  expect(drawn()).not.toContain('Silt');
  expect(queryClient.getQueryData(['stubs', 'active', 'all'])).toBeUndefined();

  check.yes();

  await expect.element(screen.getByText('Silt')).toBeVisible();
  expect(screen.getByRole('navigation').element()).toBe(bar);
  expect(localStorage.getItem(MARK)).toBe('yes');
});

test('a wait after the opening is patient again', async () => {
  markDevice();
  serve();
  const Never = lazy(() => new Promise<never>(() => {}));
  const { screen } = await open('/', withScreen('/up-next', Never));
  await expect.element(screen.getByText('Your library is empty')).toBeVisible();

  await goTo(screen, 'Up next');

  await expect.element(screen.getByText('Loading.')).toBeInTheDocument();
  const waiting = screen.getByText('Loading.').element().parentElement as Element;
  expect(getComputedStyle(waiting).opacity).toBe('0');
});

test('a device without the mark waits as before, and gets the mark once the server says yes', async () => {
  const check = heldCheck();
  const { fetch } = serve({ sessions: check.sessions, items: silt });

  const { screen } = await open('/');

  await expect.element(screen.getByText('Checking whether you are signed in.')).toBeInTheDocument();
  expect(screen.getByRole('navigation').elements()).toEqual([]);
  expect(stubRequests(fetch)).toBe(0);
  expect(localStorage.getItem(MARK)).toBeNull();
  check.yes();
  await expect.element(screen.getByText('Silt')).toBeVisible();
  expect(localStorage.getItem(MARK)).toBe('yes');
});

test('a visitor is shown no frame, and leaves no mark', async () => {
  serve({ session: false });
  const drawn = watchDrawn();

  const { screen } = await open('/');

  await expect.element(screen.getByRole('button', { name: 'Sign in' })).toBeVisible();
  expect(drawn()).not.toContain('Up next');
  expect(localStorage.getItem(MARK)).toBeNull();
});

test.for(['before', 'after'] as const)(
  'a session that expired leads from the frame to sign-in, with the library refused %s the check answers',
  async (when) => {
    markDevice();
    usePasskey();
    const check = heldCheck();
    const { state } = serve({ sessions: check.sessions, items: silt, session: false });
    const drawn = watchDrawn();
    const { screen, queryClient } = await open('/');
    await expect.element(screen.getByRole('navigation')).toBeVisible();
    if (when === 'before') await settle();

    check.no();

    await expect.element(screen.getByRole('button', { name: 'Sign in' })).toBeVisible();
    await expect.element(heading(screen, 'Counterfoil')).toHaveFocus();
    await settle();
    expect(drawn()).not.toContain('Silt');
    expect(drawn()).not.toContain('an alert');
    expect(drawn()).not.toContain('Your session has ended');
    expect(localStorage.getItem(MARK)).toBeNull();
    expect(queryClient.getQueryData(['stubs', 'active', 'all'])).toBeUndefined();

    state.sessions = undefined;
    await screen.getByRole('button', { name: 'Sign in' }).click();

    await expect.element(screen.getByText('Silt')).toBeVisible();
    expect(localStorage.getItem(MARK)).toBe('yes');
  },
);

test('a session that ends between the check and the library leads to sign-in', async () => {
  markDevice();
  const check = heldCheck();
  serve({ sessions: check.sessions, session: false });
  const { screen } = await open('/');
  await settle();

  check.yes();

  await expect.element(screen.getByRole('button', { name: 'Sign in' })).toBeVisible();
  await expect.element(screen.getByText(/Your session has ended/)).toBeVisible();
  expect(localStorage.getItem(MARK)).toBeNull();
});

test.for(['Try again', 'the network returns'] as const)(
  'offline from the start, a marked device says that the server cannot be reached, until %s',
  async (way) => {
    markDevice();
    const { state } = serve({
      sessions: () => Promise.reject(new TypeError('Failed to fetch')),
      items: silt,
    });
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const drawn = watchDrawn();
    const { screen } = await open('/');
    await expect
      .element(screen.getByRole('heading', { name: 'The server cannot be reached' }))
      .toBeVisible();
    expect(drawn()).not.toContain('Up next');

    onLine.mockReturnValue(true);
    state.sessions = undefined;
    if (way === 'the network returns') onlineManager.setOnline(true);
    else await screen.getByRole('button', { name: 'Try again' }).click();

    await expect.element(heading(screen, 'Stubs')).toBeVisible();
    onlineManager.setOnline(true);
    await expect.element(screen.getByText('Silt')).toBeVisible();
  },
);

test.for(['Try again', 'the network returns'] as const)(
  'a check that fails late keeps the mark, drops the library, and asks afresh on %s',
  async (way) => {
    markDevice();
    const check = heldCheck();
    const { state, fetch } = serve({ sessions: check.sessions, items: silt });
    const drawn = watchDrawn();
    const { screen, queryClient } = await open('/');
    await expect.poll(() => stubRequests(fetch)).toBeGreaterThan(0);
    await settle();

    check.lose();

    await expect
      .element(screen.getByRole('heading', { name: 'The server cannot be reached' }))
      .toHaveFocus();
    expect(screen.getByRole('navigation').elements()).toEqual([]);
    await settle();
    expect(drawn()).not.toContain('Silt');
    expect(drawn()).not.toContain('an alert');
    expect(queryClient.getQueryData(['stubs', 'active', 'all'])).toBeUndefined();
    expect(localStorage.getItem(MARK)).toBe('yes');

    const before = stubRequests(fetch);
    state.sessions = undefined;
    state.items = [listed(2, 'Kite', { status: 'watching' })];
    if (way === 'Try again') await screen.getByRole('button', { name: 'Try again' }).click();
    else {
      onlineManager.setOnline(false);
      onlineManager.setOnline(true);
    }

    await expect.element(screen.getByText('Kite')).toBeVisible();
    expect(stubRequests(fetch)).toBeGreaterThan(before);
  },
);

/** A server that never answers, until the request is given up, as `fetch` then does. */
function hungCheck() {
  const asked: AbortSignal[] = [];
  const sessions = (init?: RequestInit) =>
    new Promise<Response>((_, reject) => {
      const signal = init?.signal;
      if (!signal) return;
      asked.push(signal);
      signal.addEventListener('abort', () => reject(signal.reason));
    });
  return { sessions, asked };
}

test.for(['a marked device', 'a device without the mark'] as const)(
  'a check that hangs is given up, and %s is offered another try',
  async (device) => {
    if (device === 'a marked device') markDevice();
    const hung = hungCheck();
    const { state, fetch } = serve({ sessions: hung.sessions, items: silt });
    // Only what the test moves on counts towards the limit.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { screen, queryClient } = await open('/');
    await expect.poll(() => hung.asked.length).toBeGreaterThan(0);

    // Not yet: a slow network is waited for.
    await vi.advanceTimersByTimeAsync(9000);
    expect(screen.getByRole('button', { name: 'Try again' }).elements()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);

    await expect
      .element(screen.getByRole('heading', { name: 'The server cannot be reached' }))
      .toHaveFocus();
    expect(hung.asked.at(-1)?.aborted).toBe(true);
    expect(queryClient.getQueryData(['stubs', 'active', 'all'])).toBeUndefined();

    state.sessions = undefined;
    const before = stubRequests(fetch);
    await screen.getByRole('button', { name: 'Try again' }).click();
    await expect.element(screen.getByText('Silt')).toBeVisible();
    expect(stubRequests(fetch)).toBeGreaterThan(before);
  },
);

test('on a device without the mark, focus follows a failed check, and each try after it', async () => {
  const check = heldCheck();
  const { state } = serve({ sessions: check.sessions, items: silt });
  const { screen } = await open('/');
  const unreachable = screen.getByRole('heading', { name: 'The server cannot be reached' });
  await expect.element(screen.getByText('Checking whether you are signed in.')).toBeInTheDocument();

  check.lose();
  await expect.element(unreachable).toHaveFocus();

  await screen.getByRole('button', { name: 'Try again' }).click();
  await expect.element(screen.getByText('Checking whether you are signed in.')).toBeInTheDocument();
  check.lose();
  await expect.element(unreachable).toHaveFocus();

  state.sessions = undefined;
  await screen.getByRole('button', { name: 'Try again' }).click();
  await expect.element(heading(screen, 'Stubs')).toHaveFocus();
});

test.for([
  ['yes', 'Stubs', 'yes'],
  ['no', 'Counterfoil', null],
] as const)(
  'after a wait that was seen, a %s moves focus to the heading of %s',
  async ([answer, name, mark]) => {
    const check = heldCheck();
    serve({ sessions: check.sessions, items: silt });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { screen } = await open('/');
    await expect
      .element(screen.getByText('Checking whether you are signed in.'))
      .toBeInTheDocument();
    // The wait is being timed once a frame has gone by.
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    await vi.advanceTimersByTimeAsync(500);
    vi.useRealTimers();

    check[answer]();

    await expect.element(heading(screen, name)).toHaveFocus();
    // Written after the page is drawn, and would otherwise outlast this test.
    await expect.poll(() => localStorage.getItem(MARK)).toBe(mark);
  },
);

function signOutElsewhere() {
  const other = new BroadcastChannel(CHANNEL);
  other.postMessage('signed-out');
  other.close();
}

test('signing out in another tab while the check is on its way wins over its yes', async () => {
  markDevice();
  const check = heldCheck();
  serve({ sessions: check.sessions, items: silt });
  const drawn = watchDrawn();
  const { screen, queryClient } = await open('/');
  await expect.element(screen.getByRole('navigation')).toBeVisible();

  signOutElsewhere();
  await expect.element(screen.getByRole('button', { name: 'Sign in' })).toBeVisible();
  check.yes();
  await settle();

  await expect.element(screen.getByRole('button', { name: 'Sign in' })).toBeVisible();
  expect(screen.getByRole('navigation').elements()).toEqual([]);
  expect(queryClient.getQueryData(['session'])).toBe('out');
  expect(queryClient.isFetching()).toBe(0);
  expect(localStorage.getItem(MARK)).toBeNull();
  expect(drawn()).not.toContain('Silt');
});

test('signing out while the check is on its way leaves sign-in working, whatever the check then says', async () => {
  markDevice();
  usePasskey();
  const check = heldCheck();
  const { state } = serve({ sessions: check.sessions, items: silt });
  const { screen } = await open('/');
  await expect.element(screen.getByRole('navigation')).toBeVisible();
  signOutElsewhere();
  await expect.element(screen.getByRole('button', { name: 'Sign in' })).toBeVisible();

  // Before the old check has answered, and it then says no.
  state.sessions = undefined;
  await screen.getByRole('button', { name: 'Sign in' }).click();
  check.no();

  await expect.element(screen.getByText('Silt')).toBeVisible();
});

test.for([
  ['the Add tab', '/add', 'Add'],
  ['another tab', '/up-next', 'Up next'],
  ['a page', '/notes', 'Notes'],
] as const)('%s waits under its heading until the server says yes', async ([, address, name]) => {
  markDevice();
  const check = heldCheck();
  const { fetch } = serve({ sessions: check.sessions });
  const screens = tabs.map((tab) => (tab.path === '/' ? tab : { ...tab, Screen: Draft }));
  const notes: Page = { path: 'notes', name: () => 'Notes', Screen: Draft };
  const { screen } = await open(address, screens, [notes]);

  await expect.element(heading(screen, name)).toBeVisible();
  await expect.element(screen.getByText('Loading.')).toBeInTheDocument();
  await settle();
  const title = heading(screen, name).element();
  // Nothing to type into or to press, and so nothing that a failing check could take away.
  expect(screen.getByRole('textbox').elements()).toEqual([]);
  expect(screen.getByRole('button').elements()).toEqual([]);
  expect(fetch.mock.calls.map(([path]) => path)).toEqual(['/api/auth/session']);

  check.yes();

  await expect.element(screen.getByLabelText('Note')).toBeVisible();
  expect(heading(screen, name).element()).toBe(title);
});

test.for([
  ['a phone', 430],
  ['a wide screen', 1440],
] as const)('a title that is opened first does not move on %s', async ([, width]) => {
  await page.viewport(width, 900);
  onTestFinished(() => page.viewport(430, 932));
  markDevice();
  const check = heldCheck();
  const title = new Promise<Response>(() => {});
  const { fetch } = serve({ sessions: check.sessions });
  const answer = fetch.getMockImplementation();
  fetch.mockImplementation(async (path, init) =>
    path.startsWith('/api/titles/') ? title : (answer?.(path, init) ?? signedOut()),
  );
  const { screen } = await open('/titles/silt');
  const blank = () => {
    const pages = [...document.querySelectorAll('[data-page]')];
    const status = pages.at(-1)?.querySelector('[role="status"]:not(:empty)');
    return status && boxOf(status);
  };
  await expect.element(heading(screen, 'Title')).toBeInTheDocument();
  await settle();
  const before = blank();

  check.yes();

  await expect
    .element(screen.getByRole('link', { name: width === 430 ? 'Back' : 'Close', exact: true }))
    .toBeVisible();
  expect(before).toBeTruthy();
  expect(blank()).toEqual(before);
});

test.for(['the tab takes focus', 'the network returns'] as const)(
  'a check that fails as another starts, when %s, leaves no screen waiting for ever',
  async (trigger) => {
    markDevice();
    const check = heldCheck();
    const { state, fetch } = serve({ sessions: check.sessions, items: silt });
    const { screen, queryClient } = await open('/');
    await expect.poll(() => stubRequests(fetch)).toBeGreaterThan(0);
    // At once, before anything is drawn of the failure.
    const stop = queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== 'updated' || event.action.type !== 'error') return;
      if (event.query.queryKey[0] !== 'session') return;
      stop();
      state.sessions = undefined;
      const source = trigger === 'the network returns' ? onlineManager : focusManager;
      const set = (to: boolean) =>
        source === onlineManager ? onlineManager.setOnline(to) : focusManager.setFocused(to);
      set(false);
      set(true);
    });
    onTestFinished(() => focusManager.setFocused(undefined));

    check.lose();

    await expect.element(screen.getByText('Silt')).toBeVisible();
  },
);

test.for([true, false])(
  'after trying again, focus is at the heading of the page: marked %s',
  async (isMarked) => {
    if (isMarked) markDevice();
    const { state } = serve({
      sessions: () => Promise.reject(new TypeError('Failed to fetch')),
      items: silt,
    });
    const { screen } = await open('/');
    const again = screen.getByRole('button', { name: 'Try again' });
    await expect.element(again).toBeVisible();

    state.sessions = undefined;
    await again.click();

    await expect.element(screen.getByText('Silt')).toBeVisible();
    await expect.element(heading(screen, 'Stubs')).toHaveFocus();
  },
);

test('the mark goes when a session ends, and when the device is cleared', async () => {
  const { state } = serve();
  const { screen } = await open('/add', withScreen('/add', Draft));
  await expect.element(screen.getByLabelText('Note')).toBeVisible();
  expect(localStorage.getItem(MARK)).toBe('yes');

  state.session = false;
  await screen.getByRole('button', { name: 'Ask' }).click();
  await expect.element(screen.getByRole('button', { name: 'Sign in' })).toBeVisible();
  await expect.poll(() => localStorage.getItem(MARK)).toBeNull();

  await screen.getByRole('button', { name: 'Clear this device' }).click();
  await expect
    .element(screen.getByRole('button', { name: 'Clear this device' }))
    .not.toBeInTheDocument();
  expect(localStorage.getItem(MARK)).toBeNull();
});

/** As the page is before the app's scripts have run, on a device that asks for the outline. */
async function outlineAt(address: string) {
  serve();
  const before = location.href;
  history.replaceState(null, '', address);
  await loadThemeScript();
  history.replaceState(null, '', before);
  return document.documentElement.hasAttribute('data-outline');
}

test.for([
  ['a marked device at /', '/', true, true],
  ['a device without the mark', '/', false, false],
  ['the setup page', '/setup', true, false],
  ['the consent page', '/authorize?client_id=example', true, false],
  ['another page', '/add', true, false],
] as const)(
  'the outline of the frame is asked for: %s',
  async ([, address, isMarked, expected]) => {
    onTestFinished(() => document.documentElement.removeAttribute('data-outline'));
    if (isMarked) markDevice();

    expect(await outlineAt(address)).toBe(expected);
  },
);

test('what the script asked for does not answer the next app that opens', async () => {
  onTestFinished(() => document.documentElement.removeAttribute('data-outline'));
  markDevice();
  await outlineAt('/');
  serve({ items: silt });

  const { screen } = await open('/');

  await expect.element(screen.getByText('Silt')).toBeVisible();
});

test('an offline device is given no outline', async () => {
  onTestFinished(() => document.documentElement.removeAttribute('data-outline'));
  markDevice();
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

  expect(await outlineAt('/')).toBe(false);
});

test.for([
  [430, 932, 'light', '100%'],
  [430, 932, 'dark', '100%'],
  [1440, 900, 'light', '100%'],
  [1440, 900, 'dark', '100%'],
  // Large text puts the tabs in two rows: of two, or of three and one, or four of one.
  [320, 640, 'light', '200%'],
  [430, 932, 'dark', '200%'],
  [390, 844, 'light', '150%'],
  [320, 640, 'light', '300%'],
  [700, 800, 'light', '200%'],
] as const)(
  'at %i by %i in the %s theme with %s text the outline is where the bar will be',
  async ([width, height, theme, textSize]) => {
    await page.viewport(width, height);
    document.documentElement.style.fontSize = textSize;
    document.documentElement.setAttribute('data-theme', theme);
    serve();
    const { screen } = await open('/');
    await expect.element(screen.getByText('Your library is empty')).toBeVisible();
    const nav = screen.getByRole('navigation').element();
    const bar = nav.getBoundingClientRect();
    const look = getComputedStyle(nav);

    const root = document.createElement('div');
    root.id = 'root';
    document.body.append(root);
    document.documentElement.setAttribute('data-outline', '');
    onTestFinished(() => {
      root.remove();
      document.documentElement.removeAttribute('data-outline');
    });
    const outline = getComputedStyle(root, '::before');

    expect(outline.position).toBe('fixed');
    expect(Number.parseFloat(outline.width)).toBe(bar.width);
    expect(Number.parseFloat(outline.height)).toBe(bar.height);
    expect(Number.parseFloat(outline.left)).toBe(bar.left);
    expect(Number.parseFloat(outline.top)).toBe(bar.top);
    expect(outline.backgroundColor).toBe(look.backgroundColor);
    const side = width < 900 ? 'borderTop' : 'borderRight';
    expect(outline[`${side}Width`]).toBe(look[`${side}Width`]);
    expect(outline[`${side}Color`]).toBe(look[`${side}Color`]);
    // Gone once there is anything in the page.
    root.append('x');
    expect(getComputedStyle(root, '::before').content).toBe('none');
  },
);

test('the tickets that can be on the first screen are drawn, and those far down wait', async () => {
  const watching = [1, 2, 3].map((end) => listed(end, `Now ${end}`, { status: 'watching' }));
  const watched = Array.from({ length: 30 }, (_, index) => listed(index + 10, `Seen ${index}`));
  serve({ items: [...watching, ...watched] });
  const { screen } = await open('/');
  await expect.element(screen.getByText('Seen 29')).toBeInTheDocument();
  const visibility = () =>
    [...document.querySelectorAll('article')].map(
      (ticket) => getComputedStyle(ticket.closest('li') as Element).contentVisibility,
    );

  for (const layout of ['Grid', 'List']) {
    if (layout === 'List') await screen.getByText(layout, { exact: true }).click();
    await expect.poll(visibility).toEqual([...Array(24).fill('visible'), ...Array(9).fill('auto')]);
  }
});

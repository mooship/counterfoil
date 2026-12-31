import { onlineManager } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import axe from 'axe-core';
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { App } from '../app.tsx';
import { stock } from '../components/stub.css.ts';
import '../design/global.css.ts';
import { createAppRouter } from '../frame/routes.tsx';
import { createQueryClient } from '../server/queries.ts';

beforeEach(() => page.viewport(430, 932));
afterEach(() => {
  vi.useRealTimers();
});
afterEach(async () => {
  await cleanup();
  vi.unstubAllGlobals();
  onlineManager.setOnline(true);
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.style.fontSize = '';
  window.scrollTo(0, 0);
});

const id = (end: number) => `01a2a558-f400-7001-8000-${String(end).padStart(12, '0')}`;

/** An invented title, as the API shows one. */
const title = (end: number, name: string, kind: 'film' | 'series' = 'film') => ({
  id: id(end),
  name,
  originalName: null,
  alternativeNames: [],
  kind,
  genres: [],
  originalLanguage: null,
  year: 2011,
  endYear: null,
  hasImage: false,
});

const wanted = (end: number, name: string) => ({
  title: title(end, name),
  stub: {
    id: id(end + 100),
    status: 'want',
    rating: null,
    reaction: null,
    tags: [],
    colour: null,
  },
  lastWatchedOn: null,
});

const suggested = (end: number, name: string, reason: string) => ({
  title: title(end, name),
  suggestion: {
    id: id(end + 200),
    titleId: id(end),
    reason,
    outcome: 'open',
    outcomeReason: null,
  },
});

const arrival = (end: number, name: string, number: number, day: string | null, isDue = false) => ({
  title: title(end, name, 'series'),
  colour: null as number | null,
  season: { number, name: null, episodeCount: 8, premieredOn: day },
  isDue,
});

const seasons = [
  arrival(1, 'Harbour Watch', 3, '2027-02-01', true),
  arrival(2, 'The Night Ferry', 2, '2026-11-12'),
];
const watchlist = [wanted(3, 'Salt Orchard'), wanted(4, 'Paper Comet')];
const suggestions = [
  suggested(5, 'Lantern Bay', 'You liked slow films by the sea.'),
  suggested(6, 'The Glass Tram', 'It has the dry wit you asked for.'),
];

type Part = 'seasons' | 'watchlist' | 'suggestions';
type Sent = { method: string; path: string; body: unknown };

type Server = {
  seasons?: typeof seasons;
  watchlist?: typeof watchlist;
  suggestions?: typeof suggestions;
  /** A part that does not answer, or answers with a failure. */
  hold?: Part;
  fail?: Part;
  /** How many go in a page. */
  size?: number;
  /** In place of the answer to the next write. */
  write?: (() => Response | Promise<Response>) | undefined;
};

const paths: Record<string, Part> = {
  '/api/new-seasons/search': 'seasons',
  '/api/stubs/search': 'watchlist',
  '/api/suggestions/open': 'suggestions',
};

const failure = () =>
  Response.json({ error: { code: 'internal', message: 'No.' } }, { status: 500 });

/** Watched, so no part of the watchlist. */
const seen = { ...wanted(8, 'Old Favourite'), stub: { ...wanted(8, 'x').stub, status: 'watched' } };

/** Holds the three lists, and changes them as answers to suggestions would. */
function serve(server: Server = {}) {
  const state = { seasons, watchlist, suggestions, ...server };
  const sent: Sent[] = [];
  /** The bodies that the watchlist was asked for with. */
  const asked: unknown[] = [];
  let before = state.suggestions;
  let beforeList = state.watchlist;
  vi.stubGlobal('fetch', async (address: string, init?: RequestInit) => {
    if (address === '/api/auth/session') return Response.json({});
    const path = address.split('?')[0] ?? '';
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    const part = paths[path];
    if (part && method !== 'PATCH') {
      if (part === 'watchlist') asked.push(body);
      if (part === state.hold) return new Promise<Response>(() => {});
      if (part === state.fail) return failure();
      // The library has more than what is waiting, and gives it all to whoever asks for all.
      const isWaiting = body?.statuses?.join() === 'want';
      const all: unknown[] =
        part === 'watchlist' && !isWaiting ? [seen, ...state.watchlist] : state[part];
      const after = body?.after ?? new URL(address, location.origin).searchParams.get('after');
      const from = Number(after ?? 0);
      const to = from + (state.size ?? all.length);
      return Response.json({
        items: all.slice(from, to),
        next: to < all.length ? String(to) : null,
      });
    }
    sent.push({ method, path, body });
    if (state.write) return state.write();
    if (path === '/api/watchlist/order') {
      const [moving] = body.titleIds;
      const found = state.watchlist.filter(({ title }) => title.id === moving);
      const rest = state.watchlist.filter(({ title }) => title.id !== moving);
      const at = rest.findIndex(({ title }) => title.id === body.after) + 1;
      state.watchlist = [...rest.slice(0, at), ...found, ...rest.slice(at)];
      return Response.json({ items: [{ outcome: 'saved', writeId: id(901), records: [] }] });
    }
    if (path === '/api/changes/undo') {
      state.suggestions = before;
      state.watchlist = beforeList;
      return Response.json({});
    }
    before = state.suggestions;
    beforeList = state.watchlist;
    const [{ suggestionId, outcome }] = body.suggestions;
    const found = state.suggestions.find((each) => each.suggestion.id === suggestionId);
    state.suggestions = state.suggestions.filter((each) => each !== found);
    if (outcome === 'accepted' && found) {
      const end = Number(found.title.id.slice(-12));
      state.watchlist = [wanted(end, found.title.name), ...state.watchlist];
    }
    const stub = outcome === 'accepted' ? [{ entity: 'stub', record: { status: 'want' } }] : [];
    return Response.json({ items: [{ outcome: 'saved', writeId: id(900), records: stub }] });
  });
  return { state, sent, asked };
}

async function open() {
  const history = createMemoryHistory({ initialEntries: ['/up-next'] });
  const router = createAppRouter({ history });
  const screen = await render(<App router={router} queryClient={createQueryClient()} />);
  return { screen, history, router };
}

type Screen = Awaited<ReturnType<typeof open>>['screen'];

const region = (screen: Screen, name: string) => screen.getByRole('region', { name, exact: true });
const watchlistOf = (screen: Screen) => region(screen, 'Watchlist');
const suggestedOf = (screen: Screen) => region(screen, 'Suggested by Claude');
/** Long enough for what watches sizes to have been told. */
const frames = () =>
  new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

/** The alerts that say something, among the places that are kept for one. */
const said = (screen: Screen) => screen.getByRole('alert').filter({ hasText: /./ });

/** Never says that the end is near, so that only the button loads more. */
function holdTheEnd() {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
}
const heading = (screen: Screen, name: string) =>
  screen.getByRole('heading', { name, exact: true });
const card = (screen: Screen, name: string) =>
  screen.getByRole('listitem').filter({ hasText: name });
const press = (screen: Screen, name: string, button: string) =>
  card(screen, name).getByRole('button', { name: button }).click();

async function problems() {
  await document.fonts.ready;
  await Promise.all(document.getAnimations().map((animation) => animation.finished));
  const { violations } = await axe.run(document.body);
  return violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)]);
}

test('shows new seasons, the watchlist and suggestions, in that order', async () => {
  serve();

  const { screen } = await open();

  await expect.element(screen.getByText('You liked slow films by the sea.')).toBeVisible();
  await expect.element(screen.getByText('Salt Orchard')).toBeVisible();
  await expect.element(screen.getByText('Harbour Watch')).toBeVisible();
  const headings = [...document.querySelectorAll('main h2')].map((each) => each.textContent);
  expect(headings).toEqual(['New seasons', 'Watchlist', 'Suggested by Claude']);
});

test('a new season says which one, when, and leads to the series', async () => {
  serve();

  const { screen, router } = await open();

  const fresh = region(screen, 'New seasons');
  await expect.element(fresh.getByText('Season 3')).toBeVisible();
  await expect.element(fresh.getByText('First airs anywhere 1 February 2027')).toBeVisible();
  await expect.element(fresh.getByText('First aired anywhere 12 November 2026')).toBeVisible();
  await fresh.getByRole('link', { name: 'Harbour Watch' }).click();
  await expect.poll(() => router.state.location.pathname).toBe(`/titles/${id(1)}`);
  expect(router.state.location.state.from).toBe('/up-next');
});

test('a season with no date says so', async () => {
  serve({ seasons: [arrival(1, 'Harbour Watch', 3, null)] });

  const { screen } = await open();

  await expect.element(screen.getByText('No date yet')).toBeVisible();
});

test('new seasons are those the server lists, which leaves a dropped series out', async () => {
  const { state } = serve();
  state.seasons = [seasons[1] as (typeof seasons)[number]];

  const { screen } = await open();

  await expect.element(screen.getByText('The Night Ferry')).toBeVisible();
  expect(screen.getByText('Harbour Watch').elements()).toEqual([]);
});

test('the watchlist is asked for as such, and its stubs open their titles', async () => {
  const { sent } = serve();

  const { screen, router } = await open();

  const list = region(screen, 'Watchlist');
  await list.getByRole('link', { name: 'Paper Comet' }).click();
  await expect.poll(() => router.state.location.pathname).toBe(`/titles/${id(4)}`);
  expect(sent.filter(({ method }) => method === 'PATCH')).toEqual([]);
});

test('each section says when it is empty', async () => {
  serve({ seasons: [], watchlist: [], suggestions: [] });

  const { screen } = await open();

  await expect
    .element(region(screen, 'New seasons').getByText(/No new seasons just now/))
    .toBeVisible();
  await expect.element(watchlistOf(screen).getByText(/Nothing is waiting/)).toBeVisible();
  await expect.element(suggestedOf(screen).getByText(/Ask Claude/)).toBeVisible();
});

test('new seasons keep their heading while they are asked for', async () => {
  serve({ hold: 'seasons' });

  const { screen } = await open();

  await expect.element(region(screen, 'New seasons').getByText('Loading.')).toBeInTheDocument();
});

test.for([
  [1280, ''],
  [430, ''],
  [320, '200%'],
] as const)(
  'at %ipx %s the watchlist stays put when there turn out to be no new seasons',
  async ([width, fontSize]) => {
    await page.viewport(width, 800);
    document.documentElement.style.fontSize = fontSize;
    onTestFinished(() => {
      document.documentElement.style.fontSize = '';
    });
    serve({ seasons: [] });
    let answer = () => {};
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const served = window.fetch;
    vi.stubGlobal('fetch', async (address: string, init?: RequestInit) => {
      if (address.startsWith('/api/new-seasons')) await held;
      return served(address, init);
    });
    const { screen } = await open();
    // The rest is shown after a moment, though new seasons are still being asked for.
    await expect.element(screen.getByText('Salt Orchard')).toBeVisible();
    await document.fonts.ready;
    const top = () => watchlistOf(screen).element().getBoundingClientRect().top;
    const before = top();

    answer();

    await expect.element(screen.getByText(/No new seasons just now/)).toBeVisible();
    expect(Math.abs(top() - before)).toBeLessThan(1);
  },
);

test('at 320 pixels the answers to a suggestion keep their words on one line', async () => {
  await page.viewport(320, 800);
  serve();
  const { screen } = await open();
  const add = suggestedOf(screen)
    .getByRole('button', { name: /^Add to Up next/ })
    .first();
  await expect.element(add).toBeVisible();
  await document.fonts.ready;

  const words = document.createTreeWalker(add.element(), NodeFilter.SHOW_TEXT).nextNode() as Node;
  const range = document.createRange();
  range.selectNodeContents(words);

  expect(new Set([...range.getClientRects()].map(({ top }) => Math.round(top))).size).toBe(1);
});

test('on a phone the watchlist that is asked for keeps suggestions off the screen', async () => {
  await page.viewport(430, 932);
  serve({ hold: 'watchlist' });

  const { screen } = await open();

  await expect.element(region(screen, 'Watchlist').getByText('Loading.')).toBeInTheDocument();
  const { top } = region(screen, 'Suggested by Claude').element().getBoundingClientRect();
  expect(top).toBeGreaterThan(window.innerHeight);
});

test('the watchlist is what is waiting, and no other part of the library', async () => {
  const { asked } = serve();

  const { screen } = await open();

  await expect.element(watchlistOf(screen).getByText('Salt Orchard')).toBeVisible();
  expect(asked).toContainEqual({ statuses: ['want'] });
  expect(screen.getByText('Old Favourite').elements()).toEqual([]);
});

test('tickets on the watchlist do not each say that they are on it', async () => {
  serve();

  const { screen } = await open();

  await expect.element(watchlistOf(screen).getByText('Salt Orchard')).toBeVisible();
  expect(watchlistOf(screen).getByRole('article').nth(1).element().textContent).toBe(
    'Paper CometFilm, 2011',
  );
});

test('the first ticket of the watchlist says that it is next up', async () => {
  serve();

  const { screen } = await open();

  await expect.element(watchlistOf(screen).getByText('Salt Orchard')).toBeVisible();
  const tickets = watchlistOf(screen).getByRole('article').elements();
  expect(tickets.map((each) => each.textContent?.includes('Next up'))).toEqual([true, false]);
});

const films = (count: number) =>
  Array.from({ length: count }, (_, place) => wanted(20 + place, `Film ${place + 1}`));

const shownFilms = () =>
  [...document.querySelectorAll('main article h3')]
    .map((each) => each.textContent)
    .filter((name) => name?.startsWith('Film '));

test('a long watchlist shows six tickets, and the rest when asked', async () => {
  serve({ watchlist: films(30) });
  const { screen } = await open();
  await expect.element(screen.getByText('Film 6', { exact: true })).toBeVisible();
  expect(shownFilms()).toHaveLength(6);

  await watchlistOf(screen).getByRole('button', { name: 'Show more' }).click();

  await expect.element(watchlistOf(screen).getByRole('link', { name: 'Film 7' })).toHaveFocus();
  expect(shownFilms()).toHaveLength(30);
  expect(screen.getByRole('button', { name: 'Show more' }).elements()).toEqual([]);
});

test('the watchlist goes on to its second page', async () => {
  serve({ watchlist: films(10), size: 8 });
  const { screen } = await open();
  const more = watchlistOf(screen).getByRole('button', { name: 'Show more' });
  await more.click();
  await expect.element(screen.getByText('Film 8', { exact: true })).toBeVisible();

  await more.click();

  await expect.element(watchlistOf(screen).getByRole('link', { name: 'Film 9' })).toHaveFocus();
  expect(shownFilms()).toHaveLength(10);
});

test.for([
  ['New seasons', 'Load more new seasons', 'The Night Ferry'],
  ['Suggested by Claude', 'Load more suggestions', 'The Glass Tram'],
] as const)('%s goes on to a second page', async ([name, label, second]) => {
  holdTheEnd();
  serve({ size: 1 });
  const { screen } = await open();
  const more = region(screen, name).getByRole('button', { name: label });
  await expect.element(more).toBeVisible();
  expect(screen.getByText(second).elements()).toEqual([]);

  await more.click();

  await expect.element(region(screen, name).getByText(second)).toBeVisible();
});

test('a new season has the stock that the owner gave its stub', async () => {
  serve({
    seasons: [
      { ...arrival(1, 'Harbour Watch', 3, null), colour: 2 },
      { ...arrival(2, 'The Night Ferry', 2, null), colour: 5 },
    ],
  });

  const { screen } = await open();

  const edgeOf = (name: string) =>
    card(screen, name).element().querySelector('article > [aria-hidden]')?.className;
  await expect.element(screen.getByText('Harbour Watch')).toBeVisible();
  expect(edgeOf('Harbour Watch')).toContain(stock({ colour: 2 }));
  expect(edgeOf('The Night Ferry')).toContain(stock({ colour: 5 }));
});

test('what could not be refreshed is said to be out of date, and can be tried again', async () => {
  const { state } = serve();
  const history = createMemoryHistory({ initialEntries: ['/up-next'] });
  const queryClient = createQueryClient();
  const screen = await render(
    <App router={createAppRouter({ history })} queryClient={queryClient} />,
  );
  await expect.element(screen.getByText('Lantern Bay')).toBeVisible();

  state.fail = 'suggestions';
  await queryClient.refetchQueries({ queryKey: ['suggestions'] });
  await expect.element(screen.getByText(/could not be refreshed/)).toBeVisible();
  await expect.element(screen.getByText('Lantern Bay')).toBeVisible();

  state.fail = undefined as never;
  await screen.getByRole('button', { name: 'Try again' }).click();

  await expect.poll(() => screen.getByText(/could not be refreshed/).elements()).toEqual([]);
});

/**
 * Waits in real time and moves the faked clock by `step` a turn. `expect.poll` would move it by
 * 50 ms a try, and so run out a wait that is under test.
 */
async function turnUntil(done: () => boolean, step = 0) {
  while (!done()) {
    await vi.advanceTimersByTimeAsync(step);
    await new Promise(requestAnimationFrame);
  }
}

const shows = (name: string) => () =>
  [...document.querySelectorAll('main h2, main h3')].some((each) => each.textContent === name);

/** Opens the screen with a clock that only the test moves. Its wait has then barely begun. */
async function openWithStillClock() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const opened = await open();
  // React holds back a screen that was slow to fetch, by the same clock.
  await turnUntil(shows('New seasons'), 20);
  return opened;
}

test('the lists below new seasons wait for them, so that nothing is pushed down', async () => {
  const { asked } = serve({ hold: 'seasons' });
  await openWithStillClock();
  await turnUntil(() => asked.length > 0);
  expect(shows('Watchlist')()).toBe(false);

  // But for no more than a moment.
  await vi.advanceTimersByTimeAsync(500);

  await turnUntil(shows('Salt Orchard'));
});

test.for(['seasons', 'watchlist', 'suggestions'] as const)(
  'a part that is slow holds up no other: %s',
  async (part) => {
    serve({ hold: part });
    await openWithStillClock();
    await vi.advanceTimersByTimeAsync(500);

    const shown = {
      seasons: 'Harbour Watch',
      watchlist: 'Salt Orchard',
      suggestions: 'Lantern Bay',
    };
    for (const [each, name] of Object.entries(shown)) {
      if (each !== part) await turnUntil(shows(name));
    }
  },
);

test.for(['seasons', 'watchlist', 'suggestions'] as const)(
  'a part that failed says so, and can be tried again: %s',
  async (part) => {
    const { state } = serve({ fail: part });
    const { screen } = await open();
    await expect.element(said(screen)).toBeVisible();
    await expect
      .element(screen.getByText(part === 'watchlist' ? 'Lantern Bay' : 'Salt Orchard'))
      .toBeVisible();

    state.fail = undefined as never;
    await screen.getByRole('button', { name: 'Try again' }).click();

    await expect.element(screen.getByText('Harbour Watch')).toBeVisible();
    await expect.element(screen.getByText('Salt Orchard')).toBeVisible();
    await expect.element(screen.getByText('Lantern Bay')).toBeVisible();
    expect(
      screen
        .getByRole('alert')
        .elements()
        .filter((each) => each.textContent),
    ).toEqual([]);
    expect(document.activeElement?.tagName).toBe('H2');
  },
);

test('a suggestion gives its reason, as Claude’s, and two buttons', async () => {
  serve();

  const { screen } = await open();

  const each = card(screen, 'Lantern Bay');
  await expect.element(each.getByText('Why Claude suggests it')).toBeVisible();
  await expect.element(each.getByRole('button', { name: 'Add to Up next' })).toBeVisible();
  await expect.element(each.getByRole('button', { name: 'Not for me' })).toBeVisible();
  // Each has many buttons of the same names, which their title tells apart.
  for (const name of ['Add to Up next', 'Not for me']) {
    await expect
      .element(each.getByRole('button', { name }))
      .toHaveAccessibleDescription('Lantern Bay');
  }
});

test('a suggestion that has been taken away is said to be', async () => {
  const { state } = serve();
  state.write = () => {
    state.suggestions = state.suggestions.slice(1);
    return Response.json(
      { error: { code: 'suggestion_not_found', message: 'No.' } },
      { status: 404 },
    );
  };
  const { screen } = await open();

  await press(screen, 'Lantern Bay', 'Add to Up next');

  await expect
    .element(said(screen))
    .toHaveTextContent('The suggestion of Lantern Bay is not there any more.');
});

test('what is in the library already is said to stay as it was', async () => {
  const { state } = serve();
  state.write = () => {
    const records = [{ entity: 'stub', record: { status: 'watched' } }];
    return Response.json({ items: [{ outcome: 'saved', writeId: id(900), records }] });
  };
  const { screen } = await open();

  await press(screen, 'Lantern Bay', 'Add to Up next');

  await expect
    .element(screen.getByText('Lantern Bay is in your library already, and stays as it was.'))
    .toBeVisible();
});

test('adding moves it to the watchlist, can be undone, and focus goes on', async () => {
  const { sent } = serve();
  const { screen } = await open();

  await press(screen, 'Lantern Bay', 'Add to Up next');

  await expect.element(screen.getByText('Lantern Bay added to Up next.')).toBeVisible();
  await expect.element(region(screen, 'Watchlist').getByText('Lantern Bay')).toBeVisible();
  expect(region(screen, 'Suggested by Claude').getByText('Lantern Bay').elements()).toEqual([]);
  expect(sent[0]).toEqual({
    method: 'PATCH',
    path: '/api/suggestions',
    body: { suggestions: [{ suggestionId: id(205), outcome: 'accepted' }] },
  });
  await expect
    .element(region(screen, 'Suggested by Claude').getByRole('link', { name: 'The Glass Tram' }))
    .toHaveFocus();

  await screen.getByRole('button', { name: 'Undo' }).click();

  await expect
    .element(region(screen, 'Suggested by Claude').getByText('Lantern Bay'))
    .toBeVisible();
  expect(sent[1]?.body).toEqual({ writeId: id(900) });
});

test('after the last one, focus goes to the heading of the section', async () => {
  const { sent } = serve({ suggestions: [suggestions[0] as (typeof suggestions)[number]] });
  const { screen } = await open();

  await press(screen, 'Lantern Bay', 'Add to Up next');

  await expect.element(heading(screen, 'Suggested by Claude')).toHaveFocus();
  await expect.element(screen.getByText(/Ask Claude/)).toBeVisible();
  // Sent once it is noted, and it must reach this server and not the next test's.
  await expect.poll(() => sent.map(({ method }) => method)).toContain('PATCH');
});

test('the row leaves at once, and comes back if saving fails', async () => {
  let answer: ((response: Response) => void) | undefined;
  const { state, sent } = serve();
  state.write = () =>
    new Promise<Response>((resolve) => {
      answer = resolve;
    });
  const { screen } = await open();

  await press(screen, 'Lantern Bay', 'Add to Up next');
  await expect.element(screen.getByText('You liked slow films by the sea.')).not.toBeVisible();

  // It is noted on the device before it is sent.
  await expect.poll(() => sent.map(({ method }) => method)).toContain('PATCH');
  answer?.(failure());

  await expect.element(screen.getByText('You liked slow films by the sea.')).toBeVisible();
  await expect
    .element(card(screen, 'Lantern Bay').getByRole('alert'))
    .toHaveTextContent(
      'Your answer to Lantern Bay was not saved. Something went wrong on the server.',
    );
  expect(screen.getByRole('button', { name: 'Undo' }).elements()).toEqual([]);
});

test('a suggestion answered elsewhere is said to be, when it has gone', async () => {
  const { state } = serve();
  state.write = () => {
    state.suggestions = state.suggestions.slice(1);
    return Response.json({ error: { code: 'already_resolved', message: 'No.' } }, { status: 409 });
  };
  const { screen } = await open();

  await press(screen, 'Lantern Bay', 'Add to Up next');

  await expect
    .element(said(screen))
    .toHaveTextContent('The suggestion of Lantern Bay was answered already.');
  expect(screen.getByText('Lantern Bay').elements()).toEqual([]);
});

const why = (screen: Screen) => screen.getByRole('dialog', { name: 'Why not Lantern Bay?' });

test.for([
  ['Skip', '', undefined],
  ['Skip', 'Too long', undefined],
  ['Save', '  Too long  ', 'Too long'],
  ['Save', '', undefined],
] as const)('Not for me asks why, and %s with "%s" sends %s', async ([button, typed, reason]) => {
  const { sent } = serve();
  const { screen } = await open();
  await press(screen, 'Lantern Bay', 'Not for me');
  if (typed) await why(screen).getByRole('textbox', { name: 'Reason (optional)' }).fill(typed);

  await why(screen).getByRole('button', { name: button }).click();

  await expect.element(screen.getByText('Lantern Bay marked as not for you.')).toBeVisible();
  expect(sent[0]?.body).toEqual({
    suggestions: [{ suggestionId: id(205), outcome: 'dismissed', ...(reason && { reason }) }],
  });
  await expect.poll(() => screen.getByRole('dialog').elements()).toEqual([]);
  await expect
    .element(region(screen, 'Suggested by Claude').getByRole('link', { name: 'The Glass Tram' }))
    .toHaveFocus();
  await screen.getByRole('button', { name: 'Undo' }).click();
  await expect.element(screen.getByText('You liked slow films by the sea.')).toBeVisible();
});

test('the question opens at the reason, ready to be typed', async () => {
  serve();
  const { screen } = await open();

  await press(screen, 'Lantern Bay', 'Not for me');

  await expect.element(why(screen).getByRole('textbox')).toHaveFocus();
});

test('the strip with Undo does not cover what has the focus, at 200% on a small phone', async () => {
  await page.viewport(320, 640);
  document.documentElement.style.fontSize = '200%';
  serve();
  const { screen } = await open();

  await press(screen, 'Lantern Bay', 'Add to Up next');
  const strip = screen.getByRole('region', { name: 'Last change' });
  await expect.element(strip).toBeVisible();

  const uncovered = () => {
    const focused = document.activeElement?.getBoundingClientRect();
    const top = strip.element().getBoundingClientRect().top;
    return focused !== undefined && focused.top >= 0 && focused.bottom <= top;
  };
  await expect.poll(uncovered).toBe(true);
  expect(document.activeElement?.tagName).toBe('A');
});

test('the lower half of a card has a line round it for forced colours to draw', async () => {
  serve();
  const { screen } = await open();
  const button = card(screen, 'Lantern Bay').getByRole('button', { name: 'Not for me' });
  await expect.element(button).toBeVisible();

  const foot = button.element().closest('li')?.lastElementChild as HTMLElement;
  const drawn = getComputedStyle(foot);
  expect([drawn.borderLeftStyle, drawn.borderRightStyle, drawn.borderBottomStyle]).toEqual([
    'solid',
    'solid',
    'solid',
  ]);
});

test('a strip that changes size leaves the page where the person has scrolled it', async () => {
  await page.viewport(320, 640);
  serve();
  const { screen } = await open();
  await press(screen, 'Lantern Bay', 'Add to Up next');
  const strip = screen.getByRole('region', { name: 'Last change' });
  await expect.element(strip).toBeVisible();
  await frames();
  window.scrollTo(0, 0);

  (strip.element() as HTMLElement).style.minHeight = '12rem';
  await frames();

  expect(window.scrollY).toBe(0);
});

test('a suggestion keeps the title above the rest, where the screen is wide', async () => {
  await page.viewport(1280, 800);
  serve();
  const { screen } = await open();
  const lantern = card(screen, 'Lantern Bay');
  await expect.element(lantern.getByRole('heading')).toBeVisible();

  const heading = lantern.getByRole('heading').element().getBoundingClientRect();
  const details = lantern
    .getByText(/^(Film|Series)/)
    .element()
    .getBoundingClientRect();
  expect(details.top).toBeGreaterThanOrEqual(heading.bottom);
});

test('Skip is as large as Save', async () => {
  serve();
  const { screen } = await open();
  await press(screen, 'Lantern Bay', 'Not for me');

  const size = (name: string) =>
    why(screen).getByRole('button', { name }).element().getBoundingClientRect();
  await expect.element(why(screen)).toBeVisible();
  await Promise.all(document.getAnimations().map((animation) => animation.finished));

  expect(size('Skip').width).toBeCloseTo(size('Save').width, 0);
  expect(size('Skip').height).toBeCloseTo(size('Save').height, 0);
});

test.for(['Close', 'Back'] as const)('%s leaves the question without answering', async (way) => {
  const { sent } = serve();
  const { screen, history } = await open();
  await press(screen, 'Lantern Bay', 'Not for me');
  await expect.element(why(screen)).toBeVisible();

  if (way === 'Back') history.back();
  else await why(screen).getByRole('button', { name: 'Close' }).click();

  await expect.poll(() => screen.getByRole('dialog').elements()).toEqual([]);
  await expect
    .element(card(screen, 'Lantern Bay').getByRole('button', { name: 'Not for me' }))
    .toHaveFocus();
  expect(sent).toEqual([]);
});

test('what was typed is kept if saving fails', async () => {
  const { state } = serve();
  state.write = failure;
  const { screen } = await open();
  await press(screen, 'Lantern Bay', 'Not for me');
  await why(screen).getByRole('textbox').fill('Too long');
  await why(screen).getByRole('button', { name: 'Save' }).click();
  await expect.element(said(screen)).toBeVisible();

  await press(screen, 'Lantern Bay', 'Not for me');

  await expect.element(why(screen).getByRole('textbox')).toHaveValue('Too long');
});

test('can all be done by keyboard', async () => {
  const { sent } = serve();
  const { screen } = await open();
  await expect.element(screen.getByText('Lantern Bay')).toBeVisible();
  (
    region(screen, 'Suggested by Claude')
      .getByRole('link', { name: 'Lantern Bay' })
      .element() as HTMLElement
  ).focus();

  await userEvent.keyboard('{Tab}{Tab}{Enter}');
  await expect.element(why(screen).getByRole('textbox')).toHaveFocus();
  await userEvent.keyboard('Dull{Enter}');

  await expect.element(screen.getByText('Lantern Bay marked as not for you.')).toBeVisible();
  expect(sent[0]?.body).toMatchObject({ suggestions: [{ reason: 'Dull' }] });
  await expect
    .element(region(screen, 'Suggested by Claude').getByRole('link', { name: 'The Glass Tram' }))
    .toHaveFocus();
  await userEvent.keyboard('{Tab}{Enter}');
  await expect.element(screen.getByText('The Glass Tram added to Up next.')).toBeVisible();
});

test.for(['light', 'dark'] as const)('is accessible in the %s theme', async (theme) => {
  document.documentElement.dataset['theme'] = theme;
  serve();
  const { screen } = await open();
  await expect.element(screen.getByText('Lantern Bay')).toBeVisible();
  await expect.element(screen.getByText('Salt Orchard')).toBeVisible();
  expect(await problems()).toEqual([]);

  await press(screen, 'Lantern Bay', 'Not for me');
  await expect.element(why(screen)).toBeVisible();
  expect(await problems()).toEqual([]);
  await why(screen).getByRole('button', { name: 'Skip' }).click();
  await expect.element(screen.getByText('Lantern Bay marked as not for you.')).toBeVisible();
  expect(await problems()).toEqual([]);
  await screen.unmount();

  serve({ seasons: [], watchlist: [], suggestions: [] });
  const empty = await open();
  await expect.element(empty.screen.getByText(/Ask Claude/)).toBeVisible();
  expect(await problems()).toEqual([]);
});

test.for([
  ['100%', 320],
  ['200%', 320],
  ['200%', 430],
] as const)('fits with text at %s on a screen %s wide', async ([fontSize, width]) => {
  await page.viewport(width, 640);
  document.documentElement.style.fontSize = fontSize;
  serve({
    suggestions: [suggested(5, 'Pneumonoultramicroscopicsilicovolcanoconiosis', 'x'.repeat(120))],
  });
  const { screen } = await open();
  await expect.element(screen.getByText('Harbour Watch')).toBeVisible();
  await expect.element(screen.getByText('x'.repeat(120))).toBeVisible();
  await document.fonts.ready;

  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  for (const button of screen.getByRole('button').elements()) {
    expect(button.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    expect(button.scrollWidth).toBeLessThanOrEqual(button.clientWidth);
  }
  await card(screen, 'Pneumono').getByRole('button', { name: 'Not for me' }).click();
  const sheet = screen.getByRole('dialog').element();
  expect(sheet.scrollWidth).toBeLessThanOrEqual(sheet.clientWidth);
});

// The counterfoil joins on below, and a ring outside the stub would be drawn over it.
test('the ring of a suggested stub is inside it, clear of its counterfoil', async () => {
  serve();
  const { screen } = await open();
  const link = card(screen, 'Lantern Bay').getByRole('link', { name: 'Lantern Bay' });
  await expect.element(link).toBeVisible();

  (link.element() as HTMLElement).focus();
  await userEvent.keyboard('{Shift}{ArrowDown}');

  const look = getComputedStyle(link.element());
  expect(look.outlineStyle).toBe('solid');
  expect(Number.parseFloat(look.outlineOffset)).toBe(-Number.parseFloat(look.outlineWidth));
  // A band of the surface sets the ring off from the stock at the stub's edge.
  expect(look.boxShadow).toContain('inset');
});

test('after a press, a focused stub has neither the ring nor the band inside it', async () => {
  serve();
  const { screen } = await open();
  const link = card(screen, 'Lantern Bay').getByRole('link', { name: 'Lantern Bay' });
  await expect.element(link).toBeVisible();
  await heading(screen, 'Watchlist').click();

  (link.element() as HTMLElement).focus({ focusVisible: true });

  const look = getComputedStyle(link.element());
  expect(look.outlineStyle).toBe('none');
  expect(look.boxShadow).toBe('none');
});

// As in Safari, which gives a pressed button no focus, and would ring what is focused next.
test('after a press on a button of a card, the next stub takes focus without a ring', async () => {
  const { sent } = serve();
  const { screen } = await open();
  const add = card(screen, 'Lantern Bay').getByRole('button', { name: 'Add to Up next' });
  await expect.element(add).toBeVisible();
  add.element().addEventListener('mousedown', (event) => event.preventDefault());

  await add.click();

  const next = suggestedOf(screen).getByRole('link', { name: 'The Glass Tram' });
  await expect.element(next).toHaveFocus();
  const look = getComputedStyle(next.element());
  expect(look.outlineStyle).toBe('none');
  expect(look.boxShadow).toBe('none');
  // Sent once it is noted, and it must reach this server and not the next test's.
  await expect.poll(() => sent.map(({ method }) => method)).toContain('PATCH');
});

const three = [wanted(3, 'Salt Orchard'), wanted(4, 'Paper Comet'), wanted(7, 'Glass Harbour')];

async function openOrder(server: Server = { watchlist: three }) {
  const served = serve(server);
  const { screen, history, router } = await open();
  await watchlistOf(screen).getByRole('button', { name: 'Change order' }).click();
  const sheet = screen.getByRole('dialog', { name: 'Watchlist order' });
  await expect.element(sheet.getByRole('radio').first()).toBeVisible();
  // Up and still, before places are read.
  await expect.poll(() => sheet.element().getAnimations().length).toBe(0);
  const radio = (name: string) => sheet.getByRole('radio', { name: new RegExp(`${name}$`) });
  const choose = (name: string) => radio(name).click();
  const button = (how: string) => sheet.getByRole('button', { name: how });
  const element = (how: string) => button(how).element() as HTMLElement;
  const rows = () =>
    sheet
      .getByRole('radio')
      .elements()
      .map((each) => each.closest('label') as HTMLElement);
  const names = () => rows().map((row) => row.lastElementChild?.textContent);
  const posted = () => served.sent.filter(({ method }) => method === 'POST');
  return {
    ...served,
    screen,
    history,
    router,
    sheet,
    radio,
    choose,
    button,
    element,
    rows,
    names,
    posted,
  };
}

const WAYS = ['Move to top', 'Move up', 'Move down'];
const unavailable = (element: (how: string) => HTMLElement) =>
  WAYS.filter((how) => element(how).getAttribute('aria-disabled') === 'true');

test('the sheet has every title with its place, and nothing to move until one is chosen', async () => {
  const { names, sheet, element, posted, rows } = await openOrder({ watchlist: three, size: 2 });

  await expect.poll(names).toEqual(['Salt Orchard', 'Paper Comet', 'Glass Harbour']);
  await expect.element(sheet.getByRole('radiogroup', { name: 'Watchlist' })).toBeVisible();
  expect(rows().map((row) => row.textContent)).toEqual([
    '1Salt Orchard',
    '2Paper Comet',
    '3Glass Harbour',
  ]);
  for (const row of rows()) expect(row.getBoundingClientRect().height).toBeGreaterThanOrEqual(43.9);
  await expect.element(sheet.getByText('Choose a title.')).toBeVisible();
  expect(unavailable(element)).toEqual(WAYS);
  element('Move down').click();
  expect(posted()).toEqual([]);
});

test('the buttons are for the chosen title, and those at its end cannot act', async () => {
  const { choose, button, element, sheet, posted } = await openOrder();

  await choose('Salt Orchard');
  expect(unavailable(element)).toEqual(['Move to top', 'Move up']);
  await expect.element(button('Move down')).toHaveAccessibleDescription('Salt Orchard');
  await expect.element(sheet.getByText('Choose a title.')).not.toBeVisible();
  element('Move up').click();
  expect(posted()).toEqual([]);

  await choose('Glass Harbour');
  expect(unavailable(element)).toEqual(['Move down']);
});

test.for([
  ['Glass Harbour', 'Move to top', {}, 'Glass Harbour, 1 of 3'],
  ['Glass Harbour', 'Move up', { after: id(3) }, 'Glass Harbour, 2 of 3'],
  ['Paper Comet', 'Move up', {}, 'Paper Comet, 1 of 3'],
  ['Salt Orchard', 'Move down', { after: id(4) }, 'Salt Orchard, 2 of 3'],
] as const)(
  '%s: %s by keyboard keeps focus on the button and says where it is',
  async ([name, how, body, said]) => {
    const { posted, choose, radio, element, button, sheet } = await openOrder();
    await choose(name);
    element(how).focus();

    await userEvent.keyboard('{Enter}');

    await expect.element(sheet.getByRole('status')).toHaveTextContent(said);
    const moved = three.find(({ title }) => title.name === name)?.title.id;
    expect(posted()).toEqual([
      { method: 'POST', path: '/api/watchlist/order', body: { titleIds: [moved], ...body } },
    ]);
    await expect.element(button(how)).toHaveFocus();
    await expect.element(radio(name)).toBeChecked();
  },
);

test('arrow keys choose, Tab reaches the buttons, and closing returns the focus', async () => {
  const { radio, button, sheet, screen } = await openOrder();
  (radio('Salt Orchard').element() as HTMLElement).focus();

  await userEvent.keyboard('{ArrowDown}');
  await expect.element(radio('Paper Comet')).toBeChecked();
  await userEvent.tab();
  await expect.element(button('Move to top')).toHaveFocus();
  await userEvent.tab();
  await userEvent.tab();
  await expect.element(button('Move down')).toHaveFocus();
  await userEvent.keyboard('{Enter}');
  await expect.element(sheet.getByRole('status')).toHaveTextContent('Paper Comet, 3 of 3');
  await expect.element(button('Move down')).toHaveFocus();
  await userEvent.keyboard('{Escape}');

  await expect
    .element(watchlistOf(screen).getByRole('button', { name: 'Change order' }))
    .toHaveFocus();
});

/** Holds the answer to a move until `answer` is called. */
function holdTheMove() {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const served = window.fetch;
  vi.stubGlobal('fetch', async (address: string, init?: RequestInit) => {
    const answer = await served(address, init);
    if (address === '/api/watchlist/order') await held;
    return answer;
  });
  return () => release();
}

const films30 = Array.from({ length: 30 }, (_, at) => wanted(at + 20, `Film ${at + 1}`));

test('presses made while a move is on its way are made after it', async () => {
  const { choose, element, sheet, posted } = await openOrder();
  await choose('Glass Harbour');
  const answer = holdTheMove();

  element('Move up').click();
  await expect.poll(posted).toHaveLength(1);
  element('Move up').click();
  // One at a time.
  expect(posted()).toHaveLength(1);
  answer();

  await expect.element(sheet.getByRole('status')).toHaveTextContent('Glass Harbour, 1 of 3');
  expect(posted().map(({ body }) => body)).toEqual([
    { titleIds: [id(7)], after: id(3) },
    { titleIds: [id(7)] },
  ]);
});

test('presses for the title and then for another are each made', async () => {
  const { choose, element, names, posted } = await openOrder();
  await choose('Glass Harbour');
  const answer = holdTheMove();
  element('Move up').click();
  await choose('Salt Orchard');
  element('Move down').click();
  answer();

  await expect.poll(names).toEqual(['Glass Harbour', 'Salt Orchard', 'Paper Comet']);
  expect(posted()).toHaveLength(2);
});

test('a press that waits is a step from where the title then is, not to a fixed place', async () => {
  const { choose, element, names, posted } = await openOrder({ watchlist: films30.slice(0, 9) });
  await choose('Film 9');
  const answer = holdTheMove();
  element('Move to top').click();
  await choose('Film 4');
  element('Move up').click();
  answer();

  // Film 9 came above it meanwhile: one step up is past Film 3 alone.
  await expect
    .poll(() => names().slice(0, 5))
    .toEqual(['Film 9', 'Film 1', 'Film 2', 'Film 4', 'Film 3']);
  expect(posted()).toHaveLength(2);
});

test('a step that waits is from the list as another device has since left it', async () => {
  const { choose, element, names, state } = await openOrder();
  await choose('Glass Harbour');
  const answer = holdTheMove();
  element('Move up').click();
  element('Move up').click();
  state.watchlist = [wanted(9, 'Newcomer'), ...state.watchlist];
  answer();

  await expect.poll(names).toEqual(['Newcomer', 'Glass Harbour', 'Salt Orchard', 'Paper Comet']);
});

test('the last title can be sent to the top and at once down again', async () => {
  const { choose, element, names, posted } = await openOrder();
  await choose('Glass Harbour');
  const answer = holdTheMove();
  element('Move to top').click();
  // On its way, and the list as it was, where the title is still the last.
  await expect.poll(posted).toHaveLength(1);
  element('Move down').click();
  answer();

  await expect.poll(names).toEqual(['Salt Orchard', 'Glass Harbour', 'Paper Comet']);
  expect(posted()).toHaveLength(2);
});

test('a step that cannot be taken when its turn comes is left out, and nothing is said', async () => {
  const { choose, element, sheet, posted } = await openOrder();
  await choose('Paper Comet');
  const answer = holdTheMove();
  element('Move up').click();
  element('Move up').click();
  element('Move down').click();
  answer();

  await expect.element(sheet.getByRole('status')).toHaveTextContent('Paper Comet, 2 of 3');
  expect(posted()).toHaveLength(2);
  expect(sheet.getByRole('alert').elements()).toEqual([]);
});

test('a refusal is said by the buttons, and the presses that waited are dropped', async () => {
  const { choose, element, sheet, posted, state } = await openOrder({ watchlist: films30 });
  state.write = () =>
    Response.json({ error: { code: 'not_on_watchlist', message: 'No.' } }, { status: 409 });
  await choose('Film 29');
  const answer = holdTheMove();

  element('Move up').click();
  element('Move up').click();
  answer();

  const alert = sheet.getByRole('alert');
  await expect.element(alert).toHaveTextContent('The watchlist has changed, so nothing was moved.');
  await expect.element(alert).toBeInViewport();
  expect(alert.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(
    element('Move up').getBoundingClientRect().top,
  );
  await frames();
  expect(posted()).toHaveLength(1);
});

test.for(['Move up', 'Move down', 'Move to top'] as const)(
  '%s leaves the buttons where they are and the title in view',
  async (how) => {
    const { choose, radio, element, names, sheet } = await openOrder({ watchlist: films30 });
    await choose('Film 15');
    const row = radio('Film 15').element().closest('label') as HTMLElement;
    const list = row.parentElement as HTMLElement;
    // At the edge that it is about to cross.
    row.scrollIntoView({ block: how === 'Move down' ? 'end' : 'start' });
    const { top } = element(how).getBoundingClientRect();

    element(how).click();

    const at = { 'Move up': 13, 'Move down': 15, 'Move to top': 0 }[how];
    await expect.poll(() => names().indexOf('Film 15')).toBe(at);
    await frames();
    const inList = row.getBoundingClientRect();
    expect(inList.top).toBeGreaterThanOrEqual(list.getBoundingClientRect().top - 1);
    expect(inList.bottom).toBeLessThanOrEqual(list.getBoundingClientRect().bottom + 1);
    expect(element(how).getBoundingClientRect().top).toBe(top);
    expect(element(how).getBoundingClientRect().bottom).toBeLessThanOrEqual(
      sheet.element().getBoundingClientRect().bottom,
    );
  },
);

/** A clock that only the test moves, from here on. */
const stillClock = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

test('a slow move is said to be on its way, and the buttons then wait, without moving', async () => {
  const { choose, element, button, rows, sheet, posted } = await openOrder();
  await choose('Paper Comet');
  const answer = holdTheMove();
  const look = () => rows().map((row) => `${row.className} ${getComputedStyle(row).color}`);
  const before = look();
  const place = () => WAYS.map((how) => element(how).getBoundingClientRect().top);
  const placed = place();
  const moving = () =>
    [...sheet.element().querySelectorAll('p')].filter((each) => each.textContent === 'Moving…');
  stillClock();

  element('Move up').focus();
  element('Move up').click();
  // Sent and drawn, from when its time runs.
  await turnUntil(() => posted().length === 1);
  await frames();
  await vi.advanceTimersByTimeAsync(499);
  // Not at once, or it would flicker on every fast answer.
  expect(moving()).toEqual([]);
  await vi.advanceTimersByTimeAsync(1);
  await turnUntil(() => moving().length === 2);
  await expect.element(sheet.getByRole('status')).toHaveTextContent('Moving…');
  expect(unavailable(element)).toEqual([]);
  await vi.advanceTimersByTimeAsync(500);
  await turnUntil(() => unavailable(element).length === 3);
  expect(look()).toEqual(before);
  expect(place()).toEqual(placed);
  await expect.element(button('Move up')).toHaveFocus();
  answer();

  await turnUntil(() => moving().length === 0);
  expect(unavailable(element)).toEqual(['Move to top', 'Move up']);
  expect(place()).toEqual(placed);
  await expect.element(button('Move up')).toHaveFocus();
});

/** Every answer to a move takes `ms` by the clock. Says how many were on their way at once. */
function slowTheMoves(ms: number) {
  const moves = { now: 0, most: 0 };
  const served = window.fetch;
  vi.stubGlobal('fetch', async (address: string, init?: RequestInit) => {
    if (address !== '/api/watchlist/order') return served(address, init);
    moves.now += 1;
    moves.most = Math.max(moves.most, moves.now);
    const answer = await served(address, init);
    await new Promise((resolve) => setTimeout(resolve, ms));
    moves.now -= 1;
    return answer;
  });
  return moves;
}

test('eight taps 300 ms apart all move the title, though each answer takes 400 ms', async () => {
  const { choose, element, names } = await openOrder({ watchlist: films30 });
  await choose('Film 15');
  const moves = slowTheMoves(400);
  stillClock();

  for (let tap = 0; tap < 8; tap += 1) {
    element('Move up').click();
    // Each is noted on the device first, which takes no time by this clock.
    await turnUntil(() => moves.now === 1);
    await vi.advanceTimersByTimeAsync(300);
    expect(unavailable(element)).toEqual([]);
  }

  // The rest of the eight requests, one after another.
  await turnUntil(() => names().indexOf('Film 15') === 6, 100);
  expect(moves.most).toBe(1);
});

test.for(['closing the sheet', 'leaving Up next'] as const)(
  '%s drops the presses that waited',
  async (how) => {
    const { choose, element, button, posted, router, sheet } = await openOrder();
    await choose('Glass Harbour');
    const answer = holdTheMove();
    element('Move up').click();
    element('Move up').click();
    await expect.poll(posted).toHaveLength(1);

    if (how === 'closing the sheet') await button('Close').click();
    else await router.navigate({ to: '/' });
    await expect.element(sheet).not.toBeInTheDocument();
    answer();
    await frames();
    await frames();

    expect(posted()).toHaveLength(1);
  },
);

test('a sheet that is opened again waits for the move that is still on its way', async () => {
  const { choose, element, button, posted, sheet, screen, names } = await openOrder();
  await choose('Glass Harbour');
  const moves = slowTheMoves(400);
  stillClock();
  element('Move up').click();
  await turnUntil(() => posted().length === 1);

  await button('Close').click();
  await turnUntil(() => sheet.elements().length === 0);
  await watchlistOf(screen).getByRole('button', { name: 'Change order' }).click();
  await turnUntil(() => sheet.elements().length === 1);
  await choose('Salt Orchard');
  element('Move down').click();
  expect(posted()).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(400);
  await turnUntil(() => posted().length === 2);
  await vi.advanceTimersByTimeAsync(400);

  await turnUntil(() => names().join() === 'Glass Harbour,Salt Orchard,Paper Comet');
  expect(moves.most).toBe(1);
});

test('a refusal leaves a chosen row at the bottom edge in view', async () => {
  const { choose, radio, element, sheet, state } = await openOrder({ watchlist: films30 });
  state.write = () =>
    Response.json({ error: { code: 'conflict', message: 'No.' } }, { status: 409 });
  await choose('Film 15');
  const row = radio('Film 15').element().closest('label') as HTMLElement;
  const list = row.parentElement as HTMLElement;
  row.scrollIntoView({ block: 'end' });

  element('Move up').click();
  await expect.element(sheet.getByRole('alert')).toBeVisible();
  await frames();

  expect(row.getBoundingClientRect().bottom).toBeLessThanOrEqual(
    list.getBoundingClientRect().bottom + 1,
  );
});

test('the place that is said is the one in the list as it then is', async () => {
  const { choose, button, sheet, state } = await openOrder();
  const fetched = window.fetch;
  vi.stubGlobal('fetch', async (address: string, init?: RequestInit) => {
    const answer = await fetched(address, init);
    // Another title joined at the top meanwhile.
    if (address === '/api/watchlist/order') {
      state.watchlist = [wanted(9, 'Newcomer'), ...state.watchlist];
    }
    return answer;
  });

  await choose('Glass Harbour');
  await button('Move up').click();

  await expect.element(sheet.getByRole('status')).toHaveTextContent('Glass Harbour, 3 of 4');
});

test('a move that is saved but cannot be read back is not said to be done', async () => {
  const { choose, button, sheet, state, names } = await openOrder();
  state.write = () => {
    state.fail = 'watchlist';
    return Response.json({ items: [{ outcome: 'saved', writeId: id(901), records: [] }] });
  };

  await choose('Glass Harbour');
  await button('Move up').click();

  await expect.element(sheet.getByRole('alert')).toBeVisible();
  await expect.element(sheet.getByRole('status')).toHaveTextContent('');
  delete state.fail;
  state.watchlist = [...three].reverse();
  await sheet.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(names).toEqual(['Glass Harbour', 'Paper Comet', 'Salt Orchard']);
});

test('a list that grows past a page during a move keeps its rows and the focus', async () => {
  const served: Server = { watchlist: three, size: 3 };
  const { choose, element, button, names, state } = await openOrder(served);
  state.write = () => {
    state.watchlist = [...state.watchlist, wanted(9, 'Newcomer')];
    return Response.json({ items: [{ outcome: 'saved', writeId: id(901), records: [] }] });
  };
  const fetched = window.fetch;
  let isAsked = false;
  // The second page never comes, so that the list is not whole for as long as the test looks.
  vi.stubGlobal('fetch', (address: string, init?: RequestInit) => {
    if (!String(init?.body).includes('"after":"3"')) return fetched(address, init);
    isAsked = true;
    return new Promise<Response>(() => {});
  });
  await choose('Paper Comet');
  const pressedButton = element('Move up');

  await button('Move up').click();
  await expect.poll(() => isAsked).toBe(true);
  await frames();

  expect(pressedButton.isConnected).toBe(true);
  expect(document.activeElement).toBe(pressedButton);
  expect(names()).toHaveLength(3);
});

test('the buttons of the order leave the list usable on the smallest phone', async () => {
  await page.viewport(320, 568);
  document.documentElement.style.fontSize = '200%';
  const { sheet, rows, element } = await openOrder();

  const list = rows()[0]?.parentElement as HTMLElement;
  expect(list.getBoundingClientRect().bottom).toBeLessThanOrEqual(
    element('Move to top').getBoundingClientRect().top,
  );
  expect(list.clientHeight).toBeGreaterThanOrEqual(80);
  expect(sheet.element().scrollHeight).toBeLessThanOrEqual(sheet.element().clientHeight + 1);
});

test('the three buttons share one line on a phone', async () => {
  await page.viewport(393, 659);
  const { element } = await openOrder();

  expect(new Set(WAYS.map((how) => element(how).getBoundingClientRect().top)).size).toBe(1);
});

test('the sheet for the order fits 320 pixels with text at twice the size', async () => {
  await page.viewport(320, 800);
  document.documentElement.style.fontSize = '200%';
  const long = wanted(9, 'Antidisestablishmentarianismantidisestablishmentarianism');
  const { sheet, choose, rows } = await openOrder({ watchlist: [long, ...three] });
  await choose('Salt Orchard');

  const element = sheet.element();
  expect(element.scrollWidth).toBeLessThanOrEqual(element.clientWidth);
  for (const target of [...element.querySelectorAll('button'), ...rows()]) {
    const { width, height } = target.getBoundingClientRect();
    expect(Math.min(width, height)).toBeGreaterThanOrEqual(43.9);
  }
  // Room for the list between the title and the buttons.
  const list = rows()[0]?.parentElement;
  expect(list?.clientHeight).toBeGreaterThanOrEqual(150);
  expect(element.scrollHeight).toBeLessThanOrEqual(element.clientHeight + 1);
  expect(await problems()).toEqual([]);
});

test('a watchlist of one has no order to change', async () => {
  serve({ watchlist: [wanted(3, 'Salt Orchard')] });

  const { screen } = await open();

  await expect.element(watchlistOf(screen).getByText('Salt Orchard')).toBeVisible();
  expect(screen.getByRole('button', { name: 'Change order' }).elements()).toEqual([]);
});

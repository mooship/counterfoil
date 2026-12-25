import { onlineManager } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { App } from '../app.tsx';
import '../design/global.css.ts';
import { createAppRouter } from '../frame/routes.tsx';
import { createQueryClient } from '../server/queries.ts';

beforeEach(() => page.viewport(430, 932));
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

/** Holds the three lists, and changes them as answers to suggestions would. */
function serve(server: Server = {}) {
  const state = { seasons, watchlist, suggestions, ...server };
  const sent: Sent[] = [];
  let before = state.suggestions;
  let beforeList = state.watchlist;
  vi.stubGlobal('fetch', async (address: string, init?: RequestInit) => {
    if (address === '/api/sessions') return Response.json({});
    const path = address.split('?')[0] ?? '';
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    const part = paths[path];
    if (part && method !== 'PATCH') {
      if (part === state.hold) return new Promise<Response>(() => {});
      if (part === state.fail) return failure();
      return Response.json({ items: state[part], next: null });
    }
    sent.push({ method, path, body });
    if (state.write) return state.write();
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
  return { state, sent };
}

async function open() {
  const history = createMemoryHistory({ initialEntries: ['/up-next'] });
  const router = createAppRouter({ history });
  const screen = await render(<App router={router} queryClient={createQueryClient()} />);
  return { screen, history, router };
}

type Screen = Awaited<ReturnType<typeof open>>['screen'];

const region = (screen: Screen, name: string) => screen.getByRole('region', { name, exact: true });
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
  expect(headings).toEqual(['New seasons', 'Up next', 'Suggested by Claude']);
});

test('a new season says which one, when, and leads to the series', async () => {
  serve();

  const { screen, router } = await open();

  const fresh = region(screen, 'New seasons');
  await expect.element(fresh.getByText('Season 3')).toBeVisible();
  await expect.element(fresh.getByText('Due 1 February 2027')).toBeVisible();
  await expect.element(fresh.getByText('Premiered 12 November 2026')).toBeVisible();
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

  const list = region(screen, 'Up next');
  await list.getByRole('link', { name: 'Paper Comet' }).click();
  await expect.poll(() => router.state.location.pathname).toBe(`/titles/${id(4)}`);
  expect(sent.filter(({ method }) => method === 'PATCH')).toEqual([]);
});

test('each section says when it is empty, and new seasons are not there at all', async () => {
  serve({ seasons: [], watchlist: [], suggestions: [] });

  const { screen } = await open();

  await expect.element(region(screen, 'Up next').getByText(/Nothing is waiting/)).toBeVisible();
  await expect.element(region(screen, 'Suggested by Claude').getByText(/Ask Claude/)).toBeVisible();
  expect(heading(screen, 'New seasons').elements()).toEqual([]);
});

test.for(['seasons', 'watchlist', 'suggestions'] as const)(
  'a part that is slow holds up no other: %s',
  async (part) => {
    serve({ hold: part });

    const { screen } = await open();

    const shown = {
      seasons: 'Harbour Watch',
      watchlist: 'Salt Orchard',
      suggestions: 'Lantern Bay',
    };
    for (const [each, name] of Object.entries(shown)) {
      if (each !== part) await expect.element(screen.getByText(name)).toBeVisible();
    }
  },
);

test.for(['seasons', 'watchlist', 'suggestions'] as const)(
  'a part that failed says so, and can be tried again: %s',
  async (part) => {
    const { state } = serve({ fail: part });
    const { screen } = await open();
    await expect.element(screen.getByRole('alert')).toBeVisible();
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
});

test('adding moves it to the watchlist, can be undone, and focus goes on', async () => {
  const { sent } = serve();
  const { screen } = await open();

  await press(screen, 'Lantern Bay', 'Add to Up next');

  await expect.element(screen.getByText('Lantern Bay added to Up next.')).toBeVisible();
  await expect.element(region(screen, 'Up next').getByText('Lantern Bay')).toBeVisible();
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
  serve({ suggestions: [suggestions[0] as (typeof suggestions)[number]] });
  const { screen } = await open();

  await press(screen, 'Lantern Bay', 'Add to Up next');

  await expect.element(heading(screen, 'Suggested by Claude')).toHaveFocus();
  await expect.element(screen.getByText(/Ask Claude/)).toBeVisible();
});

test('the row leaves at once, and comes back if saving fails', async () => {
  let answer = (_: Response) => {};
  const { state } = serve();
  state.write = () =>
    new Promise<Response>((resolve) => {
      answer = resolve;
    });
  const { screen } = await open();

  await press(screen, 'Lantern Bay', 'Add to Up next');
  await expect.element(screen.getByText('You liked slow films by the sea.')).not.toBeVisible();

  answer(failure());

  await expect.element(screen.getByText('You liked slow films by the sea.')).toBeVisible();
  await expect
    .element(card(screen, 'Lantern Bay').getByRole('alert'))
    .toHaveTextContent('Something went wrong on the server.');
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

  await expect.element(screen.getByRole('alert')).toMatchTextContent(/answered already/);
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
  await expect.element(screen.getByRole('alert')).toBeVisible();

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
  await expect.element(why(screen)).toBeVisible();
  await userEvent.keyboard('{Tab}Dull{Enter}');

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

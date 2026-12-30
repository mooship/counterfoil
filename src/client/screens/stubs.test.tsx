import { onlineManager } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import axe from 'axe-core';
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import type { StubFilter } from '#domain/stub-filter.ts';
import type { StubOrder } from '#domain/stub-order.ts';
import { App } from '../app.tsx';
import '../design/global.css.ts';
import { reloadPage } from '../frame/reload.ts';
import { createAppRouter } from '../frame/routes.tsx';
import { formatDate } from '../i18n/locale.ts';
import { isPrepared, searchStubs } from '../search/search-stubs.ts';
import { createQueryClient, watchedQuery } from '../server/queries.ts';
import { loadFilterSheet } from './load-filter-sheet.ts';

// Watched, not replaced: each test says if a fetch of the sheet is to fail.
vi.mock('./load-filter-sheet.ts', { spy: true });
vi.mock('../i18n/locale.ts', { spy: true });
vi.mock('../frame/reload.ts', () => ({ reloadPage: vi.fn() }));

const RealObserver = window.IntersectionObserver;

beforeEach(() => page.viewport(430, 932));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.mocked(loadFilterSheet).mockClear();
  onlineManager.setOnline(true);
  localStorage.clear();
  sessionStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.style.fontSize = '';
  window.scrollTo(0, 0);
});

const id = (end: number) => `01a2a558-f400-7001-8000-${String(end).padStart(12, '0')}`;

type Over = {
  kind?: 'film' | 'series';
  status?: 'want' | 'watching' | 'watched' | 'paused' | 'dropped';
  rating?: number;
  genres?: string[];
  tags?: string[];
  isUpToDate?: boolean;
  /** The day of its newest viewing. */
  on?: string;
  /** A reaction to one viewing, which only the server can search. */
  viewing?: string;
};

/** An invented title. The higher its number, the newer it is in the library. */
function listed(end: number, name: string, over: Over = {}) {
  return {
    title: {
      id: id(end),
      name,
      originalName: null,
      alternativeNames: [] as string[],
      kind: over.kind ?? ('film' as const),
      genres: over.genres ?? [],
      originalLanguage: null,
      year: 1998,
      endYear: null,
    },
    stub: {
      id: id(end + 1000),
      status: over.status ?? ('want' as const),
      rating: over.rating ?? null,
      reaction: null,
      reasons: [],
      tags: over.tags ?? [],
      colour: null,
    },
    lastWatchedOn: over.on ?? null,
    isUpToDate: over.isUpToDate ?? false,
    viewing: over.viewing,
  };
}

type Listed = ReturnType<typeof listed>;

/** Newest first, as the server lists them. */
const library: Listed[] = [
  listed(9, 'Shōgun Winter', { kind: 'series', status: 'watched', rating: 9, genres: ['Drama'] }),
  listed(8, 'The Lamp Room', { status: 'watched', rating: 6, tags: ['quiet'] }),
  listed(7, 'Vuurtoring', { kind: 'series', status: 'watching', genres: ['Mystery'] }),
  listed(6, 'Silt', { status: 'want', viewing: 'The harbour scene stayed with me' }),
  listed(5, 'Counterclock', { status: 'dropped', rating: 3 }),
];

type Search = StubFilter & { after?: string; order?: StubOrder };

type Server = {
  items?: Listed[];
  /** How many go in a page. */
  size?: number;
  /** In place of the answer to a search with words or filters. */
  search?: ((filter: Search) => Promise<Response | undefined> | Response | undefined) | undefined;
  /** In place of the answer to what a section asks for. */
  section?: ((filter: Search) => Promise<Response | undefined> | Response | undefined) | undefined;
};

const sectionStatuses = ['watching,paused', 'watched', 'dropped'];

/** Only a section asks in one of these ways, with an order where it is sorted. */
const isSectionRequest = ({ statuses, order }: Search) =>
  sectionStatuses.includes(String(statuses)) &&
  (order !== undefined || String(statuses) === 'watching,paused');

/** The fixture is in the order of "latest" already. */
function sortedAs(items: Listed[], order: StubOrder | undefined): Listed[] {
  if (order === 'name') return items.toSorted((a, b) => a.title.name.localeCompare(b.title.name));
  if (order === 'rating')
    return items.toSorted((a, b) => (b.stub.rating ?? 0) - (a.stub.rating ?? 0));
  return items;
}

function answerFor(items: Listed[], { after, order, ...filter }: Search, size: number): Response {
  const { text, ...rest } = filter;
  const fitting = sortedAs(searchStubs(items, rest), order).filter(
    (item) =>
      text === undefined ||
      searchStubs([item], { text }).length > 0 ||
      (item.viewing?.toLowerCase().includes(text.toLowerCase()) ?? false),
  );
  const from = Number(after ?? 0);
  const next = from + size < fitting.length ? String(from + size) : null;
  return Response.json({ items: fitting.slice(from, from + size), next });
}

function serve(server: Server = {}) {
  const state = { items: library, size: 50, ...server };
  const searches: Search[] = [];
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/auth/session') return Response.json({});
    if (path === '/api/sign-out') return new Response(null, { status: 204 });
    if (path === '/api/stubs/labels') {
      return Response.json({
        genres: [
          { name: 'Drama', titles: 1 },
          { name: 'Mystery', titles: 1 },
        ],
        tags: [{ name: 'quiet', titles: 1 }],
        languages: [],
      });
    }
    const body = JSON.parse(String(init?.body)) as Search;
    searches.push(body);
    // What a section asks for is no search: those have a status and perhaps a kind and order.
    const isSection = body.text === undefined && isSectionRequest(body);
    const instead = isSection ? await state.section?.(body) : await state.search?.(body);
    return instead ?? answerFor(state.items, body, state.size);
  });
  vi.stubGlobal('fetch', fetch);
  return { state, searches, fetch };
}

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

async function open(address = '/') {
  const history = createMemoryHistory({ initialEntries: [address] });
  const router = createAppRouter({ history });
  const queryClient = createQueryClient();
  const screen = await render(<App router={router} queryClient={queryClient} />);
  return { screen, history, router, queryClient };
}

type Screen = Awaited<ReturnType<typeof open>>['screen'];

const names = () =>
  [...document.querySelectorAll('main article :is(h2, h3, h4)')].map((h) => h.textContent);
const searchBox = (screen: Screen) =>
  screen.getByRole('searchbox', { name: 'Search your library' });
const button = (screen: Screen, name: string | RegExp) => screen.getByRole('button', { name });
const asked = (searches: Search[]) => searches.filter(({ text }) => text !== undefined);
const headings = () =>
  [...document.querySelectorAll('main h2, main h3:not(article h3)')]
    .filter((heading) => !heading.closest('article, [role=dialog]'))
    .map((heading) => `${heading.tagName} ${heading.textContent}`);
/** Waited for before anything is done, as it shows that the sections have arrived. */
const arrived = (screen: Screen) =>
  // What was given up comes last.
  expect.element(screen.getByRole('heading', { name: 'Counterclock' })).toBeVisible();
const kindSwitch = (screen: Screen, name: string) =>
  screen.getByRole('radiogroup', { name: 'Kind' }).getByRole('radio', { name });
const sortControl = (screen: Screen) =>
  screen.getByRole('combobox', { name: 'Sort watched titles' });

/** One title or more for each section, and each heading of the sort within Watched. */
const sectioned: Listed[] = [
  listed(20, 'Tidewater', { kind: 'series', status: 'watching', isUpToDate: true }),
  listed(19, 'Vuurtoring', { kind: 'series', status: 'watching' }),
  listed(18, 'Halfway', { status: 'paused' }),
  listed(17, 'Ember', { status: 'watched', rating: 7, on: '2026-03-01' }),
  listed(16, 'Old Harbour', { kind: 'series', status: 'watched', rating: 5, on: '2024-03-01' }),
  listed(15, 'Amber Field', { status: 'watched', rating: 9 }),
  listed(14, '1917 Lanterns', { status: 'watched' }),
  listed(13, 'Counterclock', { status: 'dropped' }),
  listed(12, 'Silt', { status: 'want' }),
];

test('each status has its section, in order, and a ticket does not repeat its heading', async () => {
  serve({ items: sectioned });

  const { screen } = await open();

  await expect.element(screen.getByRole('heading', { name: 'Gave up' })).toBeVisible();
  expect(headings()).toEqual([
    'H2 Watching now',
    'H2 Up to date',
    'H2 Taking a break',
    'H2 Watched',
    'H3 2026',
    'H3 2024',
    'H3 No date',
    'H2 Gave up',
  ]);
  expect(names()).toEqual([
    'Vuurtoring',
    'Tidewater',
    'Halfway',
    'Ember',
    'Old Harbour',
    'Amber Field',
    '1917 Lanterns',
    'Counterclock',
  ]);
  const level = (name: string) =>
    screen.getByRole('heading', { name, exact: true }).element().tagName;
  expect([level('Halfway'), level('Ember'), level('Counterclock')]).toEqual(['H3', 'H4', 'H3']);
  for (const article of document.querySelectorAll('main article')) {
    expect(article.textContent).not.toMatch(/Watching|Watched|Paused|Dropped|Up to date|Up next/);
  }
  await expect.element(screen.getByText('8 titles').first()).toBeVisible();
});

test('an empty section has no heading', async () => {
  serve({ items: sectioned.filter(({ title }) => title.name === 'Halfway') });

  const { screen } = await open();

  await expect.element(screen.getByRole('heading', { name: 'Halfway' })).toBeVisible();
  expect(headings()).toEqual(['H2 Taking a break']);
});

test('what is being watched or paused is read to its end', async () => {
  const { searches } = serve({ items: sectioned, size: 1 });

  const { screen } = await open();

  await expect.element(screen.getByRole('heading', { name: 'Halfway' })).toBeVisible();
  // By page, as StrictMode has the effect that reads on give up its first request and repeat it.
  const pages = searches.filter(({ statuses }) => String(statuses) === 'watching,paused');
  expect(new Set(pages.map(({ after }) => after))).toEqual(new Set([undefined, '1', '2']));
});

/** Many in progress, in pages of two, of which the server holds back all but the first. */
function serveManyInProgress(later: () => Promise<Response | undefined>) {
  const items = [
    listed(30, 'Lantern Bay', { kind: 'series', status: 'watching' }),
    listed(29, 'Halfway', { status: 'paused' }),
    listed(28, 'Tidewater', { kind: 'series', status: 'watching', isUpToDate: true }),
    listed(27, 'Vuurtoring', { kind: 'series', status: 'watching' }),
    listed(26, 'Ember', { status: 'watched' }),
  ];
  const section = ({ after }: Search) => (after === undefined ? undefined : later());
  return serve({ items, size: 2, section });
}

test('the first of many in progress are shown while the rest is read, and nothing moves', async () => {
  const { promise: rest, resolve: release } = Promise.withResolvers<undefined>();
  serveManyInProgress(() => rest);
  const { screen } = await open();
  await expect.element(screen.getByRole('heading', { name: 'Lantern Bay' })).toBeVisible();

  // Nothing yet that what is still to come would push down.
  expect(headings()).toEqual(['H2 Watching now']);
  await expect.element(screen.getByText('More than 1 title').first()).toBeVisible();
  const first = screen.getByRole('heading', { name: 'Lantern Bay' }).element();
  const { top } = first.getBoundingClientRect();
  release(undefined);

  await expect.poll(names).toEqual(['Lantern Bay', 'Vuurtoring', 'Tidewater', 'Halfway', 'Ember']);
  expect(first.getBoundingClientRect().top).toBe(top);
});

test('while later pages are read, the end of the list says so', async () => {
  const { promise: rest, resolve: release } = Promise.withResolvers<undefined>();
  serveManyInProgress(() => rest);
  const { screen } = await open();
  const said = () =>
    screen
      .getByRole('status')
      .elements()
      .filter((each) => each.textContent === 'Loading.');

  await expect.poll(said).toHaveLength(1);
  release(undefined);

  await expect.poll(said).toHaveLength(0);
});

test('when the rest of what is in progress fails, what came stays, and it can be asked for again', async () => {
  let isBroken = true;
  serveManyInProgress(async () =>
    isBroken
      ? Response.json({ error: { code: 'internal', message: 'It broke' } }, { status: 500 })
      : undefined,
  );
  const { screen } = await open();
  await expect.element(screen.getByRole('alert')).toBeVisible();
  expect(names()).toEqual(['Lantern Bay']);
  isBroken = false;

  await button(screen, 'Load more titles').click();

  await expect.poll(names).toEqual(['Lantern Bay', 'Vuurtoring', 'Tidewater', 'Halfway', 'Ember']);
  // The first that is new, in the order of the screen.
  await expect
    .poll(() => document.activeElement?.closest('article')?.textContent)
    .toContain('Vuurtoring');
});

const inProgress = (status: 'watching' | 'paused', ...ends: number[]) =>
  ends.map((end) => listed(end, `Invented ${end}`, { kind: 'series', status }));

test('a refresh that now needs more pages keeps the whole list until the new one is whole', async () => {
  let held: Promise<undefined> | undefined;
  const { state, searches } = serve({
    items: inProgress('paused', 25, 24, 23, 22, 21),
    size: 2,
    section: ({ after }) => (after === undefined ? undefined : held),
  });
  const { screen, queryClient } = await open();
  await expect.poll(names).toHaveLength(5);
  const later = Promise.withResolvers<undefined>();
  held = later.promise;
  searches.length = 0;

  // One is taken up again, so that the first page no longer has to be read on from.
  state.items = [...inProgress('watching', 25), ...state.items.slice(1)];
  queryClient.refetchQueries({ queryKey: ['stubs', 'active'] });
  await expect.poll(() => searches.map(({ after }) => after)).toContain('2');

  expect(names()).toHaveLength(5);
  expect(headings()).toEqual(['H2 Taking a break']);
  later.resolve(undefined);
  await expect.element(screen.getByRole('heading', { name: 'Watching now' })).toBeVisible();
  await expect.poll(() => headings()).toEqual(['H2 Watching now', 'H2 Taking a break']);
  expect(names()).toHaveLength(5);
});

test('a new title that makes a second page, which fails, leaves the list and says it is old', async () => {
  let isBroken = false;
  const { state } = serve({
    items: inProgress('watching', 22, 21),
    size: 2,
    section: ({ after }) =>
      after !== undefined && isBroken
        ? Response.json({ error: { code: 'internal', message: 'It broke' } }, { status: 500 })
        : undefined,
  });
  const { screen, queryClient } = await open();
  await expect.poll(names).toHaveLength(2);
  isBroken = true;

  state.items = [...inProgress('watching', 23), ...state.items];
  queryClient.refetchQueries({ queryKey: ['stubs', 'active'] });

  await expect.element(screen.getByText(/could not be refreshed/)).toBeVisible();
  expect(names()).toEqual(['Invented 22', 'Invented 21']);
  isBroken = false;
  await button(screen, 'Try again').click();
  await expect.poll(names).toEqual(['Invented 23', 'Invented 22', 'Invented 21']);
});

test('what has loaded is searched while the rest is still to come, and that is said', async () => {
  serveManyInProgress(async () =>
    Response.json({ error: { code: 'internal', message: 'It broke' } }, { status: 500 }),
  );
  const { screen } = await open();
  await expect.element(screen.getByRole('alert')).toBeVisible();
  // The server is never heard from, so that only the device answers.
  vi.stubGlobal('fetch', () => new Promise(() => {}));

  await searchBox(screen).fill('Ember');

  await expect.poll(names).toEqual(['Ember']);
  await expect.element(screen.getByText('Not all of your library has loaded yet.')).toBeVisible();
});

test('what was given up is asked for once all that was watched is shown', async () => {
  holdTheEnd();
  const { searches } = serve({ items: sectioned, size: 3 });
  const { screen } = await open();
  await expect.element(screen.getByRole('heading', { name: 'Ember' })).toBeVisible();
  expect(searches.filter(({ statuses }) => String(statuses) === 'dropped')).toEqual([]);
  await expect.element(screen.getByText('More than 6 titles').first()).toBeVisible();

  await button(screen, 'Load more titles').click();

  await expect.element(screen.getByRole('heading', { name: 'Gave up' })).toBeVisible();
  await expect.element(screen.getByText('8 titles').first()).toBeVisible();
});

test.for([
  ['Films', ['Halfway', 'Ember', 'Amber Field', '1917 Lanterns', 'Counterclock'], '5 titles'],
  ['Series', ['Vuurtoring', 'Tidewater', 'Old Harbour'], '3 titles'],
] as const)(
  'the switch to %s keeps the sections and the focus, and the count follows',
  async ([choice, expected, count]) => {
    serve({ items: sectioned });
    const { screen } = await open();
    await expect.element(screen.getByRole('heading', { name: 'Gave up' })).toBeVisible();

    await kindSwitch(screen, choice).click();

    await expect.poll(names).toEqual(expected);
    await expect.element(kindSwitch(screen, choice)).toHaveFocus();
    await expect.element(screen.getByText(count).first()).toBeVisible();
    expect(headings()).toContain('H2 Watched');
    expect(screen.getByRole('button', { name: /Remove filter/ }).elements()).toEqual([]);
  },
);

test('what was watched is sorted as chosen, under headings to match, and the focus stays', async () => {
  const { searches } = serve({ items: sectioned });
  const { screen } = await open();
  await expect.element(screen.getByRole('heading', { name: 'Gave up' })).toBeVisible();
  const inWatched = () => headings().filter((heading) => heading.startsWith('H3'));

  sortControl(screen).element().focus();
  await sortControl(screen).selectOptions('Highest rated');

  await expect.poll(inWatched).toEqual(['H3 Rated 9', 'H3 Rated 7', 'H3 Rated 5', 'H3 No rating']);
  await expect.element(sortControl(screen)).toHaveFocus();
  expect(searches).toContainEqual({ statuses: ['watched'], order: 'rating' });

  await sortControl(screen).selectOptions('A to Z');

  await expect.poll(inWatched).toEqual(['H3 #', 'H3 A', 'H3 E', 'H3 O']);
  await expect.element(sortControl(screen)).toHaveFocus();
});

test('the order is remembered on the device, until sign-out', async () => {
  serve({ items: sectioned });
  const first = await open();
  await sortControl(first.screen).selectOptions('A to Z');
  await expect.element(first.screen.getByRole('heading', { name: '#' })).toBeVisible();
  await first.screen.unmount();

  const again = await open();
  await expect.element(sortControl(again.screen)).toHaveValue('name');

  await again.screen.getByRole('link', { name: 'Settings' }).click();
  await again.screen.getByRole('button', { name: 'Sign out' }).click();
  await expect.poll(() => localStorage.length).toBe(0);
});

test.for([
  ['the order', (screen: Screen) => sortControl(screen).selectOptions('A to Z'), sortControl],
  [
    'the kind',
    (screen: Screen) => kindSwitch(screen, 'Films').click(),
    (screen: Screen) => screen.getByRole('radio', { name: 'Films' }),
  ],
] as const)(
  'when a change of %s fails, the old list stays, and can be asked for again',
  async ([, change]) => {
    let fails = true;
    serve({
      items: sectioned,
      section: ({ kind, order }) =>
        fails && (kind !== undefined || order === 'name')
          ? Promise.reject(new TypeError('Failed to fetch'))
          : undefined,
    });
    const { screen } = await open();
    await expect.element(screen.getByRole('heading', { name: 'Gave up' })).toBeVisible();
    const before = names();

    await change(screen);

    await expect.element(screen.getByText('The list could not be changed.')).toBeVisible();
    expect(names()).toEqual(before);
    fails = false;
    await button(screen, 'Try again').click();
    await expect.poll(names).not.toEqual(before);
  },
);

test('the old list stays until the new one is there', async () => {
  serve({
    items: sectioned,
    section: ({ order }) => (order === 'name' ? new Promise<Response>(() => {}) : undefined),
  });
  const { screen } = await open();
  await expect.element(screen.getByRole('heading', { name: 'Gave up' })).toBeVisible();
  const before = headings();

  await sortControl(screen).selectOptions('A to Z');

  await expect.element(sortControl(screen)).toHaveValue('name');
  expect(headings()).toEqual(before);
});

test('with titles only in Up next, it says that nothing is watched yet and links there', async () => {
  serve({ items: [listed(1, 'Silt', { status: 'want' })] });

  const { screen } = await open();

  await expect.element(screen.getByRole('heading', { name: 'Nothing watched yet' })).toBeVisible();
  await expect
    .element(screen.getByRole('link', { name: 'Go to Up next' }))
    .toHaveAttribute('href', '/up-next');
  await searchBox(screen).fill('silt');
  await expect.poll(names).toEqual(['Silt']);
  await expect.element(screen.getByText('Up next').first()).toBeVisible();
});

test('a kind with nothing watched says so, and keeps the switch', async () => {
  serve({ items: sectioned.filter(({ title }) => title.kind === 'film') });
  const { screen } = await open();
  await expect.element(screen.getByRole('heading', { name: 'Gave up' })).toBeVisible();

  await kindSwitch(screen, 'Series').click();

  await expect
    .element(screen.getByRole('heading', { name: 'No series watched yet' }))
    .toBeVisible();
  await expect.element(kindSwitch(screen, 'Series')).toHaveFocus();
});

test('the first stub is in sight on a phone', async () => {
  serve({ items: sectioned });
  const { screen } = await open();
  await expect.element(screen.getByRole('heading', { name: 'Vuurtoring' })).toBeVisible();

  const first = document.querySelector('main article') as Element;

  expect(first.getBoundingClientRect().bottom).toBeLessThan(932);
});

test('a watched title takes no more room than one of another section', async () => {
  serve({ items: sectioned.map((item) => ({ ...item, stub: { ...item.stub, rating: 8 } })) });
  const { screen } = await open();
  await expect.element(screen.getByRole('heading', { name: 'Gave up' })).toBeVisible();

  const gaps = [...document.querySelectorAll('main article :is(h3, h4)')].map(
    (heading) => getComputedStyle(heading).marginBlock,
  );

  expect(new Set(gaps)).toEqual(new Set(['0px']));
});

/** So many that the Watched heading is far down the page. */
const farDown: Listed[] = [
  ...Array.from({ length: 12 }, (_, at) =>
    listed(100 + at, `Paused ${at + 1}`, { status: 'paused' }),
  ),
  ...sectioned,
];

const saying = (screen: Screen, text: string) =>
  statuses(screen).filter((status) => status.textContent === text);

test('a failed sort is said beside the control, and trying again keeps the place', async () => {
  let fails = true;
  serve({
    items: farDown,
    section: ({ order }) =>
      fails && order === 'name' ? Promise.reject(new TypeError('Failed to fetch')) : undefined,
  });
  const { screen } = await open();
  await expect.element(screen.getByRole('heading', { name: 'Gave up' })).toBeVisible();
  sortControl(screen).element().focus({ preventScroll: true });
  sortControl(screen).element().scrollIntoView({ block: 'center' });
  const place = () => Math.round(sortControl(screen).element().getBoundingClientRect().top);
  const before = place();

  await sortControl(screen).selectOptions('A to Z');

  const notice = screen.getByText('The list could not be changed.');
  await expect.element(notice).toBeVisible();
  expect(Math.abs(boxOf(notice.element()).top - before)).toBeLessThan(150);
  expect(saying(screen, 'The list could not be changed.')).toHaveLength(1);
  expect(place()).toBe(before);
  fails = false;
  await button(screen, 'Try again').click();
  await expect.element(screen.getByRole('heading', { name: '#' })).toBeInTheDocument();
  await expect.element(sortControl(screen)).toHaveFocus();
  expect(place()).toBe(before);
});

test('a failed change of kind is said at the top', async () => {
  serve({
    items: sectioned,
    section: ({ kind }) =>
      kind === undefined ? undefined : Promise.reject(new TypeError('Failed to fetch')),
  });
  const { screen } = await open();
  await expect.element(screen.getByRole('heading', { name: 'Gave up' })).toBeVisible();

  await kindSwitch(screen, 'Films').click();

  const notice = screen.getByText('The list could not be changed.');
  await expect.element(notice).toBeVisible();
  const first = screen.getByRole('heading', { name: 'Watching now' }).element();
  expect(boxOf(notice.element()).bottom).toBeLessThanOrEqual(boxOf(first).top);
});

test.for([
  ['the order', (screen: Screen) => sortControl(screen).selectOptions('A to Z'), sortControl],
  [
    'the kind',
    (screen: Screen) => kindSwitch(screen, 'Films').click(),
    (screen: Screen) => screen.getByRole('radio', { name: 'Films' }),
  ],
] as const)(
  'with the network gone, a change of %s says that it could not be made',
  async ([, change, control]) => {
    serve({ items: sectioned });
    const { screen } = await open();
    await expect.element(screen.getByRole('heading', { name: 'Gave up' })).toBeVisible();
    const before = names();
    onlineManager.setOnline(false);

    await change(screen);

    await expect.element(screen.getByText('The list could not be changed.')).toBeVisible();
    expect(names()).toEqual(before);
    (button(screen, 'Try again').element() as HTMLElement).focus();
    onlineManager.setOnline(true);
    await expect.poll(names).not.toEqual(before);
    // The button went by itself, and its focus is not lost with it.
    await expect.element(control(screen)).toHaveFocus();
    expect(screen.getByText('The list could not be changed.').elements()).toEqual([]);
  },
);

test.for([
  ['the order', (screen: Screen) => sortControl(screen).selectOptions('A to Z'), sortControl],
  [
    'the kind',
    (screen: Screen) => kindSwitch(screen, 'Films').click(),
    (screen: Screen) => kindSwitch(screen, 'Films'),
  ],
] as const)('a change of %s that takes long says so near it', async ([, change, control]) => {
  serve({
    items: sectioned,
    section: ({ kind, order }) =>
      kind !== undefined || order === 'name' ? new Promise<Response>(() => {}) : undefined,
  });
  const { screen } = await open();
  await expect.element(screen.getByRole('heading', { name: 'Gave up' })).toBeVisible();

  await change(screen);

  const loading = screen.getByText('Loading.');
  await expect.element(loading).toBeVisible();
  expect(saying(screen, 'Loading.')).toHaveLength(1);
  const gap = boxOf(loading.element()).top - boxOf(control(screen).element()).bottom;
  expect(Math.abs(gap)).toBeLessThan(150);
});

test('nothing is counted aloud while titles are loading and none is known', async () => {
  const { searches } = serve({
    items: [listed(1, 'Counterclock', { status: 'dropped' })],
    section: ({ statuses }) =>
      String(statuses) === 'dropped' ? new Promise<Response>(() => {}) : undefined,
  });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { screen } = await open();
  // Not with `expect.poll`, which moves a faked clock on at each try.
  while (!searches.some(({ statuses }) => String(statuses) === 'dropped')) {
    await vi.advanceTimersByTimeAsync(10);
    await frame();
  }

  await vi.advanceTimersByTimeAsync(1000);
  await frame();
  await frame();

  expect(statuses(screen).map((status) => status.textContent)).not.toContain('More than 0 titles');
});

test('going back to an order waits for what is new, and does not change it afterwards', async () => {
  let held: (() => void) | undefined;
  let holds = false;
  const { state } = serve({
    items: sectioned,
    section: async ({ order }) => {
      if (holds && order === 'latest') await new Promise<void>((done) => (held = done));
      return undefined as Response | undefined;
    },
  });
  const { screen, queryClient } = await open();
  await expect.element(screen.getByRole('heading', { name: 'Gave up' })).toBeVisible();
  await sortControl(screen).selectOptions('A to Z');
  await expect.element(screen.getByRole('heading', { name: '#' })).toBeVisible();
  // A title changed elsewhere, which makes what was fetched before out of date.
  state.items = sectioned.map((item) =>
    item.title.name === 'Ember' ? { ...item, title: { ...item.title, name: 'Cinder' } } : item,
  );
  await queryClient.invalidateQueries({ queryKey: ['stubs'] });
  await expect.element(screen.getByRole('heading', { name: 'Cinder' })).toBeVisible();
  holds = true;

  await sortControl(screen).selectOptions('Latest');

  await expect.poll(() => held).toBeDefined();
  expect(screen.getByRole('heading', { name: 'Ember' }).elements()).toEqual([]);
  await expect.element(screen.getByRole('heading', { name: '#' })).toBeVisible();
  held?.();
  await expect.element(screen.getByRole('heading', { name: '2026' })).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Ember' }).elements()).toEqual([]);
});

test('what was given up leaves while there is more watched to come above it', async () => {
  holdTheEnd();
  const { state } = serve({ items: sectioned, size: 4 });
  const { screen, queryClient } = await open();
  await expect.element(screen.getByRole('heading', { name: 'Gave up' })).toBeVisible();

  state.items = [listed(30, 'Newcomer', { status: 'watched' }), ...sectioned];
  await queryClient.invalidateQueries({ queryKey: ['stubs'] });

  await expect.element(screen.getByRole('heading', { name: 'Newcomer' })).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Gave up' }).elements()).toEqual([]);
});

test('what is in Up next is found on the device before the server answers', async () => {
  serve({ search: () => new Promise<Response>(() => {}) });
  const { screen, queryClient } = await open();
  await arrived(screen);
  const silt = library.find(({ title }) => title.name === 'Silt');
  // As after a visit to Up next.
  queryClient.setQueryData(['stubs', 'want'], { pages: [{ items: [silt] }], pageParams: [null] });

  await searchBox(screen).fill('silt');

  await expect.poll(names).toEqual(['Silt']);
});

test('what is loaded wins over an older copy from Up next', async () => {
  serve({ search: () => new Promise<Response>(() => {}) });
  const { screen, queryClient } = await open();
  await arrived(screen);
  const lamp = library.find(({ title }) => title.name === 'The Lamp Room');
  if (!lamp) throw new Error('The fixture has no such title.');
  const older = { ...lamp, stub: { ...lamp.stub, status: 'want' } };
  queryClient.setQueryData(['stubs', 'want'], { pages: [{ items: [older] }], pageParams: [null] });

  await searchBox(screen).fill('lamp');

  await expect.poll(names).toEqual(['The Lamp Room']);
  expect(document.querySelector('main article')?.textContent).not.toContain('Up next');
});

test('typing narrows the list at once, and the answer completes it', async () => {
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  holdTheEnd();
  const { searches } = serve({
    size: 3,
    search: async (filter) => {
      if (filter.text !== undefined) await held;
      // Then answered as usual.
      return undefined as Response | undefined;
    },
  });
  const { screen } = await open();
  await expect.element(screen.getByText('The Lamp Room')).toBeVisible();

  await searchBox(screen).fill('s');

  // Before the server is asked, from what is here.
  await expect.poll(names).toEqual(['Shōgun Winter']);
  await expect.poll(() => asked(searches)).toEqual([{ text: 's' }]);
  answer();
  // Silt was further down than what had been loaded.
  await expect.poll(names).toEqual(['Shōgun Winter', 'Silt']);
  // One list, without the headings.
  expect(screen.getByRole('heading', { name: 'Watching now' }).elements()).toEqual([]);
});

test('a letter that is typed does not have the sections drawn again', async () => {
  serve({ items: sectioned });
  const { screen } = await open();
  await arrived(screen);
  // Each date under Watched is said as the sections are drawn.
  vi.mocked(formatDate).mockClear();

  await userEvent.type(searchBox(screen), 'e');

  await expect.poll(headings).toEqual([]);
  expect(formatDate).not.toHaveBeenCalled();
});

test('the server is asked for what only it can search', async () => {
  const { searches } = serve();
  const { screen } = await open();
  await arrived(screen);

  // At once. Letter by letter, a slow computer pauses between two, and is right to ask.
  await searchBox(screen).fill('harbour');

  await expect.poll(names).toEqual(['Silt']);
  expect(asked(searches)).toEqual([{ text: 'harbour' }]);
});

test('a filter gives one list, from the server, which has what is in Up next too', async () => {
  const { searches } = serve();
  const { screen, history } = await open();
  await arrived(screen);

  await button(screen, 'Filters').click();
  await screen.getByRole('dialog').getByText('Up next', { exact: true }).click();
  await screen.getByRole('button', { name: 'Show 1 title' }).click();

  await expect.poll(names).toEqual(['Silt']);
  await expect.poll(() => history.location.state.sheet).toBeUndefined();
  expect(searches).toContainEqual({ statuses: ['want'] });
});

test('a search stays within the kind chosen', async () => {
  const { searches } = serve();
  const { screen } = await open();
  await arrived(screen);
  await kindSwitch(screen, 'Films').click();

  await searchBox(screen).fill('s');

  await expect.poll(names).toEqual(['Silt']);
  expect(asked(searches)).toContainEqual({ text: 's', kind: 'film' });
});

test('every page is prepared for searching as it arrives, before anything is typed', async () => {
  holdTheEnd();
  serve({ items: many.slice(0, 5), size: 3 });
  const { screen, queryClient } = await open();
  const loaded = () =>
    queryClient
      .getQueryData(watchedQuery(undefined, 'latest').queryKey)
      ?.pages.flatMap((each) => each.items) ?? [];
  await expect.element(screen.getByText('More than 3 titles').first()).toBeVisible();
  await expect.poll(() => loaded().every(isPrepared)).toBe(true);

  await button(screen, 'Load more titles').click();

  await expect.poll(() => loaded().length).toBe(5);
  await expect.poll(() => loaded().every(isPrepared)).toBe(true);
});

test('what is typed stays out of the address, and out of storage', async () => {
  const { fetch } = serve();
  const { screen, history } = await open();
  await arrived(screen);

  await searchBox(screen).fill('lamp');
  await expect
    .poll(() => fetch.mock.calls.some(([, init]) => String(init?.body).includes('lamp')))
    .toBe(true);

  expect(history.location.href).toBe('/');
  expect(location.href).not.toContain('lamp');
  expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain('lamp');
  expect(fetch.mock.calls.map(([path]) => path).join()).not.toContain('lamp');
});

test('the sheet filters by status, kind, rating, genre and tag, as removable chips', async () => {
  serve();
  const { screen } = await open();
  await arrived(screen);
  await button(screen, 'Filters').click();
  const sheet = screen.getByRole('dialog');

  await sheet.getByText('Watched', { exact: true }).click();
  await userEvent.selectOptions(sheet.getByRole('combobox', { name: 'Lowest rating' }), '7');
  await userEvent.selectOptions(sheet.getByRole('combobox', { name: 'Genre' }), 'Drama');
  await userEvent.selectOptions(sheet.getByRole('combobox', { name: 'Tag' }), 'quiet');
  await expect.element(sheet.getByRole('button', { name: 'Back to the list' })).toBeVisible();
  await userEvent.selectOptions(sheet.getByRole('combobox', { name: 'Tag' }), 'Any');
  await sheet.getByRole('button', { name: 'Show 1 title' }).click();

  await expect.poll(names).toEqual(['Shōgun Winter']);
  for (const chip of ['Watched', 'Rated 7 or more', 'Genre: Drama']) {
    await expect.element(button(screen, `Remove filter: ${chip}`)).toBeVisible();
  }
  await expect.element(button(screen, 'Filters (3)')).toBeVisible();

  await button(screen, 'Remove filter: Genre: Drama').click();
  await button(screen, 'Remove filter: Rated 7 or more').click();
  await expect.poll(names).toEqual(['Shōgun Winter', 'The Lamp Room']);

  await button(screen, 'Clear all').click();
  await expect.poll(names).toHaveLength(4);
  await expect.element(button(screen, 'Filters')).toHaveFocus();
});

test('a highest rating below the lowest takes the lowest down with it', async () => {
  serve();
  const { screen } = await open();
  await arrived(screen);
  await button(screen, 'Filters').click();
  const sheet = screen.getByRole('dialog');

  await userEvent.selectOptions(sheet.getByRole('combobox', { name: 'Lowest rating' }), '8');
  await userEvent.selectOptions(sheet.getByRole('combobox', { name: 'Highest rating' }), '6');

  await expect.element(sheet.getByRole('combobox', { name: 'Lowest rating' })).toHaveValue('6');
});

test('Back closes the sheet, and keeps what was chosen', async () => {
  serve();
  const { screen, history } = await open();
  await arrived(screen);
  await button(screen, 'Filters').click();
  await screen.getByRole('dialog').getByText('Watched', { exact: true }).click();

  history.back();

  await expect.poll(() => screen.getByRole('dialog').elements()).toEqual([]);
  await expect.element(button(screen, 'Remove filter: Watched')).toBeVisible();
});

test('when nothing fits, says so and offers a way out', async () => {
  serve();
  const { screen } = await open();
  await arrived(screen);

  await searchBox(screen).fill('zzz');

  await expect.element(screen.getByRole('heading', { name: 'Nothing fits' })).toBeVisible();
  await button(screen, 'Clear search and filters').click();
  await expect.poll(names).toHaveLength(4);
  await expect.element(searchBox(screen)).toHaveValue('');
});

test('what was there stays while there is nothing yet to show', async () => {
  serve({ search: () => new Promise<Response>(() => {}) });
  const { screen } = await open();
  await arrived(screen);

  await searchBox(screen).fill('harbour');

  await expect.element(screen.getByText('Searching.')).toBeVisible();
  expect(names()).toHaveLength(4);
  expect(screen.getByRole('heading', { name: 'Nothing fits' }).elements()).toEqual([]);
});

test('what a filter has ruled out does not come back while the server is asked', async () => {
  serve({
    search: ({ text }) => (text === undefined ? undefined : new Promise<Response>(() => {})),
  });
  const { screen } = await open();
  await arrived(screen);
  await button(screen, 'Filters').click();
  await screen.getByRole('dialog').getByText('Paused', { exact: true }).click();
  await screen.getByRole('button', { name: 'Back to the list' }).click();
  await expect.element(screen.getByRole('heading', { name: 'Nothing fits' })).toBeVisible();

  await searchBox(screen).fill('silt');

  await expect.element(screen.getByText('Searching.')).toBeVisible();
  expect(names()).toEqual([]);
});

const statuses = (screen: Screen) => [
  ...screen.getByRole('main').element().querySelectorAll('[role=status]'),
];
const readOut = (screen: Screen, text: string) =>
  statuses(screen).filter((status) => status.textContent === text);

/** Said a pause after the server is asked, which is itself a pause after the last letter. */
const toBeReadOut = (screen: Screen, text: string) =>
  expect.poll(() => readOut(screen, text), { timeout: 3000 }).toHaveLength(1);

test('the number that fit is read out once typing has paused', async () => {
  serve();
  const { screen } = await open();
  await arrived(screen);

  await searchBox(screen).fill('lamp');
  await expect.element(screen.getByText('1 title found').first()).toBeVisible();
  // Not yet, while there may be more letters to come.
  expect(readOut(screen, '1 title found')).toEqual([]);

  await toBeReadOut(screen, '1 title found');
});

test('the number is read out again when a search is cleared, and only once', async () => {
  serve();
  const { screen } = await open();
  await arrived(screen);
  await searchBox(screen).fill('lamp');
  await toBeReadOut(screen, '1 title found');

  await searchBox(screen).fill('');
  await toBeReadOut(screen, '4 titles');

  // The number that is drawn is not read as well.
  const drawn = screen.getByText('4 titles').elements();
  expect(drawn.filter((element) => !element.closest('[aria-hidden]'))).toHaveLength(1);
});

test('that only part was searched is said in a place that was there before', async () => {
  serve({ search: () => Promise.reject(new TypeError('Failed to fetch')) });
  const { screen } = await open();
  await arrived(screen);
  const before = statuses(screen);

  await searchBox(screen).fill('lamp');

  await expect.element(screen.getByText(/Only what is already/)).toBeVisible();
  expect(before).toContain(
    screen
      .getByText(/Only what is already/)
      .element()
      .closest('[role]'),
  );
});

test('what was there keeps its sections while there is nothing yet to show', async () => {
  serve({ search: () => new Promise<Response>(() => {}) });
  const { screen } = await open();
  await arrived(screen);
  const before = names();

  await searchBox(screen).fill('harbour');

  await expect.element(screen.getByText('Searching.').first()).toBeVisible();
  await expect.element(screen.getByRole('heading', { name: 'Watching now' })).toBeVisible();
  await expect.element(screen.getByRole('heading', { name: 'Watched', exact: true })).toBeVisible();
  expect(names()).toEqual(before);
});

test('the sheet says in words that nothing fits', async () => {
  serve();
  const { screen } = await open();
  await arrived(screen);
  await button(screen, 'Filters').click();
  const sheet = screen.getByRole('dialog');

  await sheet.getByText('Paused', { exact: true }).click();

  await expect.element(sheet.getByText('Nothing fits these filters.')).toBeVisible();
  await sheet.getByRole('button', { name: 'Back to the list' }).click();
  await expect.element(screen.getByRole('heading', { name: 'Nothing fits' })).toBeVisible();
});

const boxOf = (element: Element) => element.getBoundingClientRect();
const onOneLine = (...elements: Element[]) => {
  const boxes = elements.map(boxOf);
  return Math.max(...boxes.map(({ top }) => top)) < Math.min(...boxes.map(({ bottom }) => bottom));
};

test.for([320, 430])('the controls stand in two pairs under the search at %ipx', async (width) => {
  await page.viewport(width, 800);
  serve();
  const { screen } = await open();
  await arrived(screen);

  const count = screen.getByText('4 titles').elements()[0] as Element;
  const kinds = screen.getByRole('radiogroup', { name: 'Kind' }).element();
  const layouts = screen.getByRole('radiogroup', { name: 'Layout' }).element();

  expect(onOneLine(kinds, button(screen, 'Filters').element())).toBe(true);
  expect(onOneLine(count, layouts)).toBe(true);
  expect(boxOf(kinds).bottom).toBeLessThanOrEqual(boxOf(count).top);
});

test('on a desktop the controls are one row, as wide as the stubs', async () => {
  await page.viewport(1440, 900);
  serve();
  const { screen } = await open();
  await arrived(screen);
  const box = searchBox(screen).element();
  const layouts = screen.getByRole('radiogroup', { name: 'Layout' }).element();
  const list = document.querySelector('main ul') as Element;

  expect(onOneLine(box, button(screen, 'Filters').element(), layouts)).toBe(true);
  expect(Math.abs(boxOf(layouts).right - boxOf(list).right)).toBeLessThanOrEqual(8);
  expect(Math.abs(boxOf(box).left - boxOf(list).left)).toBeLessThanOrEqual(8);
});

test.for([
  ['the server cannot be reached', () => Promise.reject(new TypeError('Failed to fetch'))],
  ['the server fails', () => Response.json({ error: { code: 'internal', message: 'No.' } })],
] as const)('when %s, what is here is still searched, and it says so', async ([, search]) => {
  const { state } = serve({ search });
  const { screen } = await open();
  await arrived(screen);

  await searchBox(screen).fill('lamp');

  await expect.element(screen.getByText(/Only what is already on this device/)).toBeVisible();
  expect(names()).toEqual(['The Lamp Room']);
  state.search = undefined;
  await button(screen, 'Try again').click();
  await expect.poll(() => screen.getByText(/Only what is already/).elements()).toEqual([]);
});

test('offline, what is here is searched, and it says so', async () => {
  serve();
  const { screen } = await open();
  await arrived(screen);
  onlineManager.setOnline(false);

  await searchBox(screen).fill('lamp');

  await expect.element(screen.getByText(/Only what is already on this device/)).toBeVisible();
  expect(names()).toEqual(['The Lamp Room']);
});

const many = Array.from({ length: 30 }, (_, index) =>
  listed(60 - index, `Invented ${index + 1}`, { status: 'watched' }),
);

test('the next page loads as the end comes near', async () => {
  vi.stubGlobal('IntersectionObserver', RealObserver);
  serve({ items: many, size: 10 });
  const { screen } = await open();
  await expect
    .element(screen.getByRole('heading', { name: 'Invented 1', exact: true }))
    .toBeVisible();
  expect(names().length).toBeLessThan(30);

  await expect
    .poll(() => {
      window.scrollTo(0, document.body.scrollHeight);
      return names().length;
    })
    .toBe(30);
  await expect.element(screen.getByText('30 titles')).toBeInTheDocument();
});

test('a button loads the next page too, and focus goes to the first that is new', async () => {
  holdTheEnd();
  serve({ items: many.slice(0, 5), size: 3 });
  const { screen } = await open();
  await expect.element(screen.getByText('More than 3 titles').first()).toBeVisible();

  button(screen, 'Load more titles').element().focus();
  await userEvent.keyboard('{Enter}');

  await expect.poll(names).toHaveLength(5);
  // What is new comes above the button, which would take focus out of sight with it.
  await expect
    .poll(() => document.activeElement?.closest('article')?.textContent)
    .toContain(names()[3]);
});

test('a page that fails to load is asked for again only by hand', async () => {
  const { fetch } = serve({ items: many.slice(0, 5), size: 3 });
  const answer = fetch.getMockImplementation();
  let fails = true;
  fetch.mockImplementation(async (path: string, init?: RequestInit) =>
    fails && String(init?.body).includes('after')
      ? Response.json({ error: { code: 'internal', message: 'No.' } }, { status: 500 })
      : (answer as NonNullable<typeof answer>)(path, init),
  );
  const { screen } = await open();

  // Near the end, where the next page is asked for.
  await expect.element(screen.getByText('More than 3 titles').first()).toBeVisible();
  await expect
    .poll(() => {
      window.scrollTo(0, document.body.scrollHeight);
      return screen.getByRole('alert').elements().length;
    })
    .toBe(1);
  await expect
    .element(screen.getByRole('alert'))
    .toHaveTextContent('More titles could not be loaded.');
  fails = false;
  await button(screen, 'Load more titles').click();

  await expect.poll(names).toHaveLength(5);
});

test('a search with more than a page loads the next of what it found', async () => {
  holdTheEnd();
  serve({ items: many.slice(0, 5), size: 3 });
  const { screen } = await open();
  await expect.element(screen.getByText('More than 3 titles').first()).toBeVisible();

  await searchBox(screen).fill('invented');
  await expect.element(screen.getByText('3 titles found so far').first()).toBeVisible();
  await button(screen, 'Load more titles').click();

  await expect.element(screen.getByText('5 titles found').first()).toBeVisible();
});

test('the dense list says what the grid says, and the choice is remembered', async () => {
  serve();
  const first = await open();
  await expect.element(first.screen.getByText('The Lamp Room')).toBeVisible();

  await first.screen.getByRole('radio', { name: 'List', exact: true }).click();

  expect(names()).toHaveLength(4);
  expect(document.querySelector('[data-trace]')).toBeNull();
  await first.screen.unmount();
  const again = await open();
  await expect
    .element(again.screen.getByRole('radio', { name: 'List', exact: true }))
    .toBeChecked();
  expect(document.querySelector('[data-trace]')).toBeNull();

  await again.screen.getByRole('link', { name: 'Settings' }).click();
  await again.screen.getByRole('button', { name: 'Sign out' }).click();
  await expect.poll(() => localStorage.length).toBe(0);
});

test('search, filters and scroll survive a change of tab', async () => {
  holdTheEnd();
  serve({ items: many });
  const { screen } = await open();
  await expect.element(screen.getByText('Invented 1', { exact: true })).toBeVisible();
  await searchBox(screen).fill('invented');
  await kindSwitch(screen, 'Films').click();
  await expect.element(screen.getByText('30 titles found').first()).toBeVisible();
  window.scrollTo(0, 1500);
  await expect.poll(() => window.scrollY).toBe(1500);

  // Not Add, whose sheet covers the tabs once it is open.
  await screen.getByRole('link', { name: 'Settings' }).click();
  await expect.element(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await screen.getByRole('link', { name: 'Stubs' }).click();

  await expect.element(searchBox(screen)).toHaveValue('invented');
  await expect.element(kindSwitch(screen, 'Films')).toBeChecked();
  await expect.poll(() => window.scrollY).toBe(1500);
});

async function violations() {
  // Colours are measured where they end up. A cancelled animation rejects, and is over too.
  await Promise.allSettled(document.getAnimations().map((animation) => animation.finished));
  const found = await axe.run(document.body);
  return found.violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)]);
}

async function settled() {
  await document.fonts.ready;
  return document.documentElement.scrollWidth;
}

test.for(['light', 'dark'])(
  'every state of the screen is accessible in the %s theme',
  async (theme) => {
    document.documentElement.setAttribute('data-theme', theme);
    serve();
    const { screen } = await open();
    await arrived(screen);
    expect(await violations()).toEqual([]);

    await button(screen, 'Filters').click();
    await screen.getByRole('dialog').getByText('Watched', { exact: true }).click();
    expect(await violations()).toEqual([]);
    await screen.getByRole('button', { name: 'Show 2 titles' }).click();
    await screen.getByRole('radio', { name: 'List', exact: true }).click();
    await expect.poll(names).toHaveLength(2);
    expect(await violations()).toEqual([]);

    await searchBox(screen).fill('zzz');
    await expect.element(screen.getByRole('heading', { name: 'Nothing fits' })).toBeVisible();
    expect(await violations()).toEqual([]);
  },
);

test('large text fits a 320 pixel screen, in both layouts and in the sheet', async () => {
  await page.viewport(320, 640);
  document.documentElement.style.fontSize = '200%';
  serve({
    items: [
      listed(2, 'Donaudampfschifffahrtsgesellschaft', { status: 'watching', rating: 10 }),
      listed(1, 'Silt', { status: 'watched' }),
    ],
  });
  const { screen } = await open();
  await expect.element(screen.getByText('Silt')).toBeVisible();
  expect(await settled()).toBeLessThanOrEqual(320);

  await screen.getByRole('radio', { name: 'List', exact: true }).click();
  expect(await settled()).toBeLessThanOrEqual(320);

  await button(screen, 'Filters').click();
  const sheet = screen.getByRole('dialog');
  await expect.element(sheet).toBeVisible();
  await sheet.getByText('Watching', { exact: true }).click();
  const popup = sheet.element();
  expect(popup.scrollWidth).toBeLessThanOrEqual(popup.clientWidth);
  const tooSmall = [...popup.querySelectorAll<HTMLElement>('button, select, label:has([role])')]
    .filter(({ offsetWidth, offsetHeight }) => Math.min(offsetWidth, offsetHeight) < 44)
    .filter((control) => control.getAttribute('role') !== 'checkbox')
    .map((control) => control.outerHTML);
  expect(tooSmall).toEqual([]);
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect.element(button(screen, 'Remove filter: Watching')).toBeVisible();
  expect(await settled()).toBeLessThanOrEqual(320);
});

test('a keyboard can search, choose a layout and open the filters', async () => {
  serve();
  const { screen } = await open();
  await arrived(screen);

  searchBox(screen).element().focus();
  await userEvent.keyboard('lamp');
  await userEvent.tab();
  // The browser's own button that empties the field.
  if (document.activeElement === searchBox(screen).element()) await userEvent.tab();
  await expect.element(kindSwitch(screen, 'All')).toHaveFocus();
  await userEvent.tab();
  await expect.element(button(screen, 'Filters')).toHaveFocus();
  await userEvent.tab();
  await expect.element(screen.getByRole('radio', { name: 'Grid' })).toHaveFocus();
  await userEvent.keyboard('{ArrowRight}');
  await expect.element(screen.getByRole('radio', { name: 'List', exact: true })).toBeChecked();
  await userEvent.tab({ shift: true });
  await userEvent.keyboard('{Enter}');
  await expect.element(screen.getByRole('dialog')).toBeVisible();
  await userEvent.keyboard('{Escape}');
  await expect.element(button(screen, 'Filters')).toHaveFocus();
});

test('the filters are not fetched until they are about to be used', async () => {
  serve();
  // The pointer of the test before may rest where Filters is about to be drawn.
  await page.elementLocator(document.documentElement).hover({ position: { x: 1, y: 1 } });
  const { screen } = await open();
  await arrived(screen);
  expect(loadFilterSheet).not.toHaveBeenCalled();

  await button(screen, 'Filters').hover();

  await expect.poll(() => vi.mocked(loadFilterSheet).mock.calls.length).toBeGreaterThan(0);
  expect(screen.getByRole('dialog').elements()).toEqual([]);
});

test('filters that do not load are said there, can be tried again, and lose nothing', async () => {
  serve();
  // Before anything is drawn: a pointer that rests where Filters appears asks for them.
  const failed = () => Promise.reject(new TypeError('Failed to fetch'));
  vi.mocked(loadFilterSheet).mockImplementation(failed);
  const { screen } = await open();
  await arrived(screen);
  await searchBox(screen).fill('silt');

  await button(screen, 'Filters').click();

  await expect.element(screen.getByText('The filters did not load.')).toBeVisible();
  await expect.element(searchBox(screen)).toHaveValue('silt');
  vi.mocked(loadFilterSheet).mockRestore();
  await button(screen, 'Try again').click();
  await expect.element(screen.getByRole('dialog', { name: 'Filter your library' })).toBeVisible();
});

test('filters that fail a second time are got by reloading, when that is pressed', async () => {
  serve();
  vi.mocked(loadFilterSheet).mockImplementation(() =>
    Promise.reject(new TypeError('Failed to fetch')),
  );
  onTestFinished(() => {
    vi.mocked(loadFilterSheet).mockRestore();
  });
  const confirm = vi.spyOn(window, 'confirm');
  onTestFinished(() => confirm.mockRestore());
  const { screen } = await open();
  await arrived(screen);

  await button(screen, 'Filters').click();
  await button(screen, 'Try again').click();
  await expect.element(button(screen, 'Reload the page')).toBeVisible();
  // Coming near Filters again asks for them, and must not reload anything.
  await button(screen, 'Filters').hover();
  expect(reloadPage).not.toHaveBeenCalled();
  await button(screen, 'Reload the page').click();

  // Nothing is typed, so nothing is asked.
  expect(confirm).not.toHaveBeenCalled();
  expect(reloadPage).toHaveBeenCalledOnce();
});

test('filters that are slow to come are said to be loading', async () => {
  serve();
  vi.mocked(loadFilterSheet).mockImplementation(() => new Promise(() => {}));
  const { screen } = await open();
  await arrived(screen);

  await button(screen, 'Filters').click();

  await expect.element(screen.getByText('Loading', { exact: false })).toBeVisible();
  vi.mocked(loadFilterSheet).mockRestore();
});

test('a highest rating chosen first is raised by a lowest rating above it', async () => {
  serve();
  const { screen } = await open();
  await arrived(screen);
  await button(screen, 'Filters').click();
  const sheet = screen.getByRole('dialog');
  const rating = (which: string) => sheet.getByRole('combobox', { name: `${which} rating` });

  await rating('Highest').selectOptions('3');
  await rating('Lowest').selectOptions('7');

  await expect.element(rating('Highest')).toHaveValue('7');
});

/** Time for React to draw, and to run the effects of what it drew. */
const frame = () => new Promise((done) => requestAnimationFrame(done));

test('nothing is asked until typing pauses, and what is shown is for what is typed now', async () => {
  const { searches } = serve();
  const { screen } = await open();
  await arrived(screen);
  await searchBox(screen).fill('lamp');
  await expect.poll(() => asked(searches)).toHaveLength(1);
  await expect.poll(names).toEqual(['The Lamp Room']);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  onTestFinished(() => {
    vi.useRealTimers();
  });

  // Not with `fill`, which moves a faked clock on for as long as the browser takes over it.
  (searchBox(screen).element() as HTMLInputElement).select();
  await userEvent.keyboard('wint');

  // The answer for the old words is still the only one there is, and is not shown for the new.
  // Not with `expect.poll`, which moves a faked clock on at each try.
  while (names().join() !== 'Shōgun Winter') await frame();
  vi.advanceTimersByTime(299);
  // Or a request made too soon would not have been sent yet when it is counted.
  await frame();
  await frame();
  expect(asked(searches)).toHaveLength(1);
  vi.advanceTimersByTime(1);
  while (asked(searches).length < 2) await frame();
});

test('the answer to other words, kept while the next is asked, is not shown as theirs', async () => {
  const { searches } = serve({
    search: (filter) => (filter.text === 'winter' ? new Promise<Response>(() => {}) : undefined),
  });
  const { screen } = await open();
  await arrived(screen);
  await searchBox(screen).fill('lamp');
  await expect.poll(() => asked(searches)).toHaveLength(1);
  await expect.poll(names).toEqual(['The Lamp Room']);

  await searchBox(screen).fill('winter');
  await expect.poll(() => asked(searches)).toHaveLength(2);

  await expect.poll(names).toEqual(['Shōgun Winter']);
});

test('a search that has been overtaken is called off', async () => {
  const { fetch, searches } = serve({ search: () => new Promise<Response>(() => {}) });
  const { screen } = await open();
  await arrived(screen);
  await searchBox(screen).fill('lamp');
  await expect.poll(() => asked(searches)).toHaveLength(1);
  const signal = fetch.mock.calls.findLast(([, init]) => String(init?.body).includes('lamp'))?.[1]
    ?.signal;
  expect(signal?.aborted).toBe(false);

  await searchBox(screen).fill('silt');

  await expect.poll(() => signal?.aborted).toBe(true);
});

test('a stub that two pages both hold is listed once', async () => {
  holdTheEnd();
  serve();
  const fetch = vi.mocked(window.fetch).getMockImplementation();
  vi.mocked(window.fetch).mockImplementation(async (path, init) => {
    if (path !== '/api/stubs/search' || !String(init?.body).includes('"watched"'))
      return fetch?.(path, init) as Promise<Response>;
    const isSecond = String(init?.body).includes('after');
    return Response.json({
      items: isSecond ? library.slice(1, 2) : library.slice(0, 2),
      next: isSecond ? null : 'more',
    });
  });

  const { screen } = await open();

  await button(screen, 'Load more titles').click();

  await arrived(screen);
  expect(names().toSorted()).toEqual([
    'Counterclock',
    'Shōgun Winter',
    'The Lamp Room',
    'Vuurtoring',
  ]);
});

test('what the server found is searched again while the next answer is on its way', async () => {
  holdTheEnd();
  const { searches } = serve({
    size: 3,
    search: (filter) => (filter.text === 'sil' ? new Promise<Response>(() => {}) : undefined),
  });
  const { screen } = await open();
  await expect.element(screen.getByText('The Lamp Room')).toBeVisible();
  await searchBox(screen).fill('s');
  // Silt is further down than what has been loaded, so only the server's answer holds it.
  await expect.poll(names).toEqual(['Shōgun Winter', 'Silt']);

  await searchBox(screen).fill('sil');
  await expect.poll(() => asked(searches)).toHaveLength(2);

  expect(names()).toEqual(['Silt']);
});

test('narrowing the list starts no view transition, which would hold up typing', async () => {
  serve();
  const { screen } = await open();
  await arrived(screen);
  const started = vi.spyOn(document, 'startViewTransition');

  await searchBox(screen).fill('lamp');
  await expect.poll(names).toEqual(['The Lamp Room']);
  await searchBox(screen).fill('');
  await expect.poll(() => names().length).toBe(4);

  expect(started).not.toHaveBeenCalled();
});

test.for([
  ['a phone', 430, 'Back'],
  ['a wide screen', 1200, 'Close'],
] as const)(
  'on %s closing a title returns to its stub, with the search and the filter as they were',
  async ([, width, way]) => {
    await page.viewport(width, 900);
    serve();
    const { screen } = await open();
    await arrived(screen);
    await button(screen, 'Filters').click();
    await screen.getByRole('dialog').getByText('Watched', { exact: true }).click();
    await screen.getByRole('button', { name: 'Show 2 titles' }).click();
    await searchBox(screen).fill('lamp');
    await expect.poll(names).toEqual(['The Lamp Room']);

    const stub = screen.getByRole('link', { name: 'The Lamp Room' });
    await stub.click();
    await screen.getByRole('link', { name: way }).click();

    await expect.element(stub).toHaveFocus();
    await expect.element(searchBox(screen)).toHaveValue('lamp');
    await expect.element(button(screen, 'Remove filter: Watched')).toBeVisible();
    expect(names()).toEqual(['The Lamp Room']);
  },
);

test('the row of the open title is marked, and the whole row is the link', async () => {
  await page.viewport(1200, 900);
  serve();
  const { screen } = await open();
  await screen.getByRole('radio', { name: 'List', exact: true }).click();
  const link = screen.getByRole('link', { name: 'The Lamp Room' });

  await link.click();

  await expect.element(link).toHaveAttribute('aria-current', 'page');
  const row = link.element().closest('article') as HTMLElement;
  const [over, under] = [link.element(), row].map((each) => each.getBoundingClientRect());
  expect([over?.width, over?.height]).toEqual([under?.width, under?.height]);
  expect(getComputedStyle(link.element()).outlineStyle).toBe('solid');
  // The mark is no ring of focus, and stays where one comes after a press.
  (link.element() as HTMLElement).blur();
  (link.element() as HTMLElement).focus({ focusVisible: true });
  expect(getComputedStyle(link.element()).outlineStyle).toBe('solid');
});

test('closing a title that no longer fits the filter leaves focus on the heading', async () => {
  const { state } = serve();
  const { screen, queryClient } = await open();
  await arrived(screen);
  await button(screen, 'Filters').click();
  await screen.getByRole('dialog').getByText('Watched', { exact: true }).click();
  await screen.getByRole('button', { name: 'Show 2 titles' }).click();
  await screen.getByRole('link', { name: 'The Lamp Room' }).click();
  await expect.element(screen.getByRole('link', { name: 'Back' })).toBeVisible();

  // Changed elsewhere while the title is open, as an assistant might.
  state.items = library.map((item) =>
    item.title.name === 'The Lamp Room'
      ? { ...item, stub: { ...item.stub, status: 'dropped' } }
      : item,
  );
  await queryClient.invalidateQueries({ queryKey: ['stubs'] });
  await screen.getByRole('link', { name: 'Back' }).click();

  await expect.element(screen.getByRole('heading', { name: 'Stubs', level: 1 })).toHaveFocus();
  await expect.element(button(screen, 'Remove filter: Watched')).toBeVisible();
  await expect.poll(names).toEqual(['Shōgun Winter']);
});

test.for([900, 1200, 1440])(
  'beside a title at %ipx, the toolbar fits the narrower list',
  async (width) => {
    await page.viewport(width, 800);
    holdTheEnd();
    serve({ items: many.slice(0, 5), size: 3 });
    const { screen } = await open();
    await expect.element(screen.getByText('More than 3 titles').first()).toBeVisible();
    await screen.getByRole('main').getByRole('link').first().click();
    await expect.element(screen.getByRole('link', { name: 'Close' })).toBeVisible();

    const list = (document.querySelector('search') as HTMLElement).getBoundingClientRect();
    const pane = (document.querySelectorAll('[data-page]')[1] as Element).getBoundingClientRect();
    for (const control of [
      searchBox(screen).element(),
      button(screen, 'Filters').element(),
      screen.getByRole('radiogroup', { name: 'Layout' }).element(),
      screen.getByRole('radiogroup', { name: 'Kind' }).element(),
      ...document.querySelectorAll('main ul article'),
    ]) {
      const box = control.getBoundingClientRect();
      expect(box.left).toBeGreaterThanOrEqual(list.left - 1);
      expect(box.right).toBeLessThanOrEqual(list.right + 1);
    }
    expect(list.right).toBeLessThan(pane.left);
    // A short number is not broken in two while the search could give it room.
    const count = screen.getByText('More than 3 titles').first().element() as HTMLElement;
    expect(count.offsetHeight).toBeLessThan(
      2 * Number.parseFloat(getComputedStyle(count).lineHeight),
    );
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  },
);

test('in a narrow list beside a title, no word of a row is broken', async () => {
  await page.viewport(900, 900);
  serve();
  const { screen } = await open();
  await screen.getByRole('radio', { name: 'List', exact: true }).click();
  await screen.getByRole('link', { name: 'The Lamp Room' }).click();
  await expect.element(screen.getByRole('link', { name: 'Close' })).toBeVisible();

  const words = [...document.querySelectorAll('main ul article h2 ~ p, main ul article h3 ~ p')];
  expect(words.length).toBeGreaterThan(0);
  for (const each of words) {
    // A word that is broken makes one line of text into two.
    const line = Number.parseFloat(getComputedStyle(each).lineHeight);
    expect((each as HTMLElement).offsetHeight, each.textContent ?? '').toBeLessThan(2 * line);
  }
});

test('in forced colours the mark of the open title differs from focus in more than colour', async () => {
  await page.viewport(1200, 900);
  await cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'forced-colors', value: 'active' }],
  });
  onTestFinished(async () => {
    await cdp().send('Emulation.setEmulatedMedia', { features: [] });
  });
  serve();
  const { screen } = await open();
  const link = screen.getByRole('link', { name: 'The Lamp Room' });
  await link.click();
  await expect.element(link).toHaveAttribute('aria-current', 'page');
  const outline = () => getComputedStyle(link.element()).outlineStyle;

  (document.activeElement as HTMLElement).blur();
  await expect.poll(outline).toBe('dashed');

  // With the keyboard on it, it is the ring of focus that shows.
  await userEvent.tab();
  (link.element() as HTMLElement).focus();
  await expect.poll(outline).toBe('solid');
});

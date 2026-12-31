import { onlineManager } from '@tanstack/react-query';
import { createMemoryHistory, lazyRouteComponent } from '@tanstack/react-router';
import axe from 'axe-core';
import { afterEach, expect, onTestFinished, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { App } from '../app.tsx';
import '../design/global.css.ts';
import { createAppRouter, type Page } from '../frame/routes.tsx';
import { createQueryClient } from '../server/queries.ts';
import { TitleScreen } from './title.tsx';

afterEach(async () => {
  // Before `fetch` is real again, so that nothing of this test can reach a server.
  await cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.style.fontSize = '';
  onlineManager.setOnline(true);
  await cdp().send('Emulation.setEmulatedMedia', { features: [] });
  window.scrollTo(0, 0);
});

const id = (end: number) => `01a2a558-f400-7001-8000-${String(end).padStart(12, '0')}`;
const LONG = `The Extraordinarily Long and Winding Account of the Lighthouse Keeper's Daughter, ${'Who Waited '.repeat(12)}for the Tide`;

type Over = {
  name?: string;
  kind?: 'film' | 'series';
  hasImage?: boolean;
  status?: string;
  stub?: null;
  source?: string;
};

/** An invented title, with all that can be said of one. */
function entry(end: number, over: Over = {}) {
  const { name = 'Lantern Bay', kind = 'series', hasImage = false, status = 'watching' } = over;
  const viewing = (at: number, values: object) => ({
    id: id(end + at),
    createdAt: '2026-01-01T00:00:00.000Z',
    seasonNumber: kind === 'series' ? 1 : null,
    completed: true,
    rating: null,
    reaction: null,
    reasons: [] as string[],
    ...values,
  });
  return {
    title: {
      id: id(end),
      kind,
      name,
      originalName: 'Baie des Lanternes',
      alternativeNames: [] as string[],
      originalLanguage: null,
      year: 2013,
      endYear: 2015,
      runtimeMinutes: 48,
      overview: 'A harbour town keeps its lamps lit for a boat that is long overdue.',
      genres: ['drama', 'mystery'],
      source: over.source ?? 'tvmaze',
      hasImage,
    },
    stub:
      over.stub === null
        ? null
        : {
            id: id(end + 100),
            status,
            rating: 8,
            reaction: 'Slow, and worth every minute of it.',
            whereWatched: 'At home',
            colour: 3,
            tags: ['cosy', 'sea'],
            reasons: [] as string[],
            ratedAfterSeason: null as number | null,
            version: 3,
          },
    seasonList: kind === 'series' ? 'known' : null,
    nextSeason: null,
    unloggedSeasons: [] as number[],
    isUpToDate: false,
    viewings: [
      viewing(1, { watchedOn: '2024-01-01', datePrecision: 'year', rating: 6 }),
      viewing(2, {
        watchedOn: '2026-12-24',
        datePrecision: 'day',
        rating: 9,
        reaction: 'Better again.',
      }),
    ],
    suggestions: [
      {
        id: id(end + 200),
        createdAt: '2025-11-02T10:00:00.000Z',
        reason: 'You liked films set by the sea.',
        outcome: 'accepted',
        outcomeReason: 'Sounds calm.',
      },
    ],
    seasons:
      kind === 'series'
        ? [
            {
              number: 1,
              name: null,
              episodeCount: 6,
              premieredOn: '2013-03-01',
              isNew: false,
              isDue: false,
            },
            {
              number: 2,
              name: 'Winter',
              episodeCount: 1,
              premieredOn: '2027-03-01',
              isNew: true,
              isDue: true,
            },
          ]
        : [],
    credits:
      over.source === 'manual'
        ? []
        : [
            {
              source: 'tvmaze',
              name: 'TVmaze',
              licence: 'CC-BY-SA-4.0',
              licenceUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
              url: 'https://www.tvmaze.com/shows/1',
            },
          ],
  };
}

type Entry = ReturnType<typeof entry>;
const listedFrom = ({ title, stub }: Entry) => ({
  title,
  stub,
  lastWatchedOn: null,
  lastWatchedPrecision: 'unknown',
});

/** As the server does, so that each section gets only its own. */
function inSection<Item extends { stub: { status: string } | null }>(
  items: readonly Item[],
  init?: RequestInit,
) {
  const { statuses } = JSON.parse(String(init?.body ?? '{}')) as { statuses?: string[] };
  return items.filter(({ stub }) => statuses?.includes(stub?.status ?? '') ?? true);
}

function serve(entries: readonly Entry[], answer?: () => Response | Promise<Response>) {
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/auth/session') return Response.json({});
    if (path === '/api/preferences') return Response.json({ timeZone: 'UTC' });
    if (path === '/api/stubs/search') {
      return Response.json({ items: inSection(entries.map(listedFrom), init), next: null });
    }
    if (answer) return answer();
    const found = entries.find(({ title }) => path === `/api/titles/${title.id}`);
    return found
      ? Response.json(found)
      : Response.json(
          { error: { code: 'title_not_found', message: 'No title has this ID.' } },
          { status: 404 },
        );
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

/** Scrolls, and waits until the page has been told of it, which is a frame later. */
async function scrollPage(top: number) {
  const told = new Promise((done) => addEventListener('scroll', done, { once: true }));
  window.scrollTo(0, top);
  await told;
}

async function open(address: string, pages?: readonly Page[]) {
  const history = createMemoryHistory({ initialEntries: [address] });
  const router = createAppRouter({ history, ...(pages && { pages }) });
  const queryClient = createQueryClient();
  const screen = await render(<App router={router} queryClient={queryClient} />);
  return { screen, history, queryClient };
}

/**
 * What is near the screen has been drawn, and is no longer only taken to be some height, so
 * that it can be tapped and a place among it can be kept.
 */
const drawn = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));

const phone = () => page.viewport(430, 800);
const wide = () => page.viewport(1200, 800);

test('shows the stub and all that is known of the title', async () => {
  await phone();
  const lantern = entry(1);
  serve([lantern]);

  const { screen } = await open(`/titles/${lantern.title.id}`);

  await expect
    .element(screen.getByRole('heading', { level: 1, name: 'Lantern Bay' }))
    .toBeVisible();
  await expect.poll(() => document.title).toBe('Lantern Bay · Counterfoil');
  await expect.element(screen.getByText('Series, 2013 to 2015')).toBeVisible();
  await expect.element(screen.getByText('Watching')).toBeVisible();
  await expect.element(screen.getByText('Slow, and worth every minute of it.')).toBeVisible();
  const tags = screen.getByRole('list', { name: 'Tags' });
  await expect.element(tags).toMatchTextContent(/cosy.*sea/);
  for (const text of ['Where: At home', 'Better again.', 'You liked films set by the sea.']) {
    await expect.element(screen.getByText(text)).toBeVisible();
  }
  await expect.element(screen.getByText('Added to Up next')).toBeVisible();
  const viewings = screen.getByRole('region', { name: 'Viewings' }).getByRole('listitem');
  await expect.element(viewings.first()).toMatchTextContent(/24 December 2026/);
  await expect.element(viewings.nth(1)).toMatchTextContent(/2024/);
  expect(viewings.nth(1).element().textContent).not.toContain('January');
  expect(document.querySelector('img')).toBeNull();
});

test('gives each season a row, with its own rating and whether it is new', async () => {
  await phone();
  serve([entry(1)]);

  const { screen } = await open(`/titles/${id(1)}`);

  const rows = screen.getByRole('region', { name: 'Seasons' }).getByRole('listitem');
  await expect.element(rows.first()).toMatchTextContent(/Season 1/);
  await expect.element(rows.first()).toMatchTextContent(/6 episodes/);
  await expect.element(rows.first()).toMatchTextContent(/Rated 9 out of 10/);
  await expect.element(rows.nth(1)).toMatchTextContent(/Winter/);
  await expect.element(rows.nth(1)).toMatchTextContent(/1 episode/);
  await expect.element(rows.nth(1)).toMatchTextContent(/New/);
  expect(rows.first().element().textContent).not.toContain('New');
});

test('a season is marked as new, and dated as past or to come, as the server says', async () => {
  serve([entry(1)]);

  const { screen } = await open(`/titles/${id(1)}`);

  const rows = screen.getByRole('region', { name: 'Seasons' }).getByRole('listitem');
  await expect.element(rows.first()).toMatchTextContent(/First aired anywhere 1 March 2013/);
  await expect.element(rows.nth(1)).toMatchTextContent(/New.*First airs anywhere 1 March 2027/);
  expect(rows.first().element().textContent).not.toContain('New');
});

test('credits TVmaze and its licence, with links, and says that text may have changed', async () => {
  serve([entry(1)]);

  const { screen } = await open(`/titles/${id(1)}`);

  const sources = screen.getByRole('region', { name: 'Sources' });
  await expect
    .element(sources.getByRole('link', { name: 'TVmaze' }))
    .toHaveAttribute('href', 'https://www.tvmaze.com/shows/1');
  await expect
    .element(sources.getByRole('link', { name: 'CC BY-SA 4.0' }))
    .toHaveAttribute('href', 'https://creativecommons.org/licenses/by-sa/4.0/');
  await expect.element(sources).toMatchTextContent(/may have been shortened or changed/);
});

test('a title typed by hand that nobody has a stub for still has a page', async () => {
  serve([entry(1, { stub: null, source: 'manual', kind: 'film' })]);

  const { screen } = await open(`/titles/${id(1)}`);

  await expect.element(screen.getByText('Not in your library')).toBeVisible();
  await expect.element(screen.getByText('Typed in by you.')).toBeVisible();
  expect(screen.getByRole('region', { name: 'Seasons' }).elements()).toEqual([]);
});

test('a very long title is shown whole', async () => {
  await page.viewport(320, 640);
  serve([entry(1, { name: LONG })]);

  const { screen } = await open(`/titles/${id(1)}`);

  const heading = screen.getByRole('heading', { level: 1, name: LONG });
  await expect.element(heading).toBeVisible();
  const { element } = { element: heading.element() as HTMLElement };
  expect(element.scrollWidth).toBeLessThanOrEqual(element.clientWidth);
  expect(element.scrollHeight).toBeLessThanOrEqual(element.clientHeight + 4);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);
});

test('an ID that is not in the library says so on a ticket', async () => {
  serve([]);

  const { screen } = await open('/titles/nothing%3Fat%2Fall');

  await expect
    .element(screen.getByRole('heading', { level: 1, name: 'No title here' }))
    .toBeVisible();
  expect(document.querySelector('[data-blank]')).not.toBeNull();
  await screen.getByRole('link', { name: 'Go to your stubs' }).click();
  await expect.element(screen.getByRole('heading', { level: 1, name: 'Stubs' })).toHaveFocus();
});

test('a failure says why and tries again', async () => {
  const lantern = entry(1);
  let isBroken = true;
  serve([lantern], () =>
    isBroken
      ? Response.json({ error: { code: 'internal', message: 'It broke.' } }, { status: 500 })
      : Response.json(lantern),
  );
  const { screen } = await open(`/titles/${id(1)}`);
  await expect.element(screen.getByText('Something went wrong on the server.')).toBeVisible();

  isBroken = false;
  await screen.getByRole('button', { name: 'Try again' }).click();

  await expect
    .element(screen.getByRole('heading', { level: 1, name: 'Lantern Bay' }))
    .toBeVisible();
});

test('the poster is asked for by the ID, and has its place before it arrives', async () => {
  serve([entry(1, { hasImage: true })]);

  const { screen } = await open(`/titles/${id(1)}`);

  const poster = screen.getByRole('img', { name: 'Poster for Lantern Bay' });
  await expect.element(poster).toHaveAttribute('src', `/api/image/${id(1)}`);
  const frame = poster.element().parentElement as HTMLElement;
  const { width, height } = frame.getBoundingClientRect();
  expect(width).toBeGreaterThan(80);
  expect(height / width).toBeCloseTo(295 / 210, 1);
});

test('a poster that fails to load leaves its place, and says so', async () => {
  serve([entry(1, { hasImage: true })]);

  const { screen } = await open(`/titles/${id(1)}`);
  const poster = screen.getByRole('img', { name: 'Poster for Lantern Bay' });
  await expect.element(poster).toBeInTheDocument();
  const before = (poster.element().parentElement as HTMLElement).getBoundingClientRect();
  poster.element().dispatchEvent(new Event('error'));

  const words = screen.getByText('The poster did not load.');
  await expect.element(words).toBeVisible();
  const after = (words.element().parentElement as HTMLElement).getBoundingClientRect();
  expect([after.width, after.height]).toEqual([before.width, before.height]);
  expect(document.querySelector('img')).toBeNull();
});

test('each stub in the list is one link, and can be tapped anywhere', async () => {
  // Tall enough that neither stub is under the bar.
  await page.viewport(430, 1000);
  serve([entry(1), entry(1000, { name: 'Silt', status: 'watched', kind: 'film' })]);
  const { screen, history } = await open('/');
  await expect.element(screen.getByRole('link', { name: 'Silt' })).toBeVisible();

  const stubs = screen.getByRole('main').getByRole('link');
  expect(stubs.elements()).toHaveLength(2);
  await drawn();
  for (const article of document.querySelectorAll('article')) {
    const link = article.querySelector('a');
    const { left, right, top, bottom } = article.getBoundingClientRect();
    // The corners, the part that tears off among them.
    for (const [x, y] of [
      [left + 6, bottom - 6],
      [right - 6, top + 6],
      [right - 6, bottom - 6],
    ]) {
      expect(document.elementFromPoint(x ?? 0, y ?? 0)?.closest('a')).toBe(link);
    }
  }
  await screen.getByRole('link', { name: 'Silt' }).click();

  await expect.element(screen.getByRole('heading', { level: 1, name: 'Silt' })).toHaveFocus();
  expect(history.location.pathname).toBe(`/titles/${id(1000)}`);
});

const many = Array.from({ length: 30 }, (_, place) =>
  entry(1000 * (place + 1), { name: `Title ${place + 1}`, kind: 'film' }),
);

test('on a phone it is a page of its own, and Back returns to the same place', async () => {
  await phone();
  serve(many);
  const { screen } = await open('/');
  const link = screen.getByRole('link', { name: 'Title 20', exact: true });
  await expect.element(link).toBeInTheDocument();
  await drawn();
  await scrollPage(1500);
  await drawn();
  // Where the reader is, which the browser may have nudged while drawing what is above.
  const place = window.scrollY;

  (link.element() as HTMLElement).click();

  await expect.element(screen.getByRole('heading', { level: 1, name: 'Title 20' })).toHaveFocus();
  expect(window.scrollY).toBe(0);
  await expect.element(screen.getByRole('heading', { name: 'Stubs' })).not.toBeInTheDocument();
  await screen.getByRole('link', { name: 'Back' }).click();

  await expect.poll(() => window.scrollY).toBe(place);
});

test('from 900px it opens beside the list, which stays where it was', async () => {
  await wide();
  serve(many);
  const { screen, history } = await open('/');
  const link = screen.getByRole('link', { name: 'Title 20', exact: true });
  await expect.element(link).toBeInTheDocument();
  await drawn();
  await scrollPage(600);
  await drawn();
  await expect.poll(() => window.scrollY).toBe(600);

  (link.element() as HTMLElement).click();

  const heading = screen.getByRole('heading', { level: 1, name: 'Title 20' });
  await expect.element(heading).toHaveFocus();
  await expect.element(screen.getByRole('heading', { level: 1, name: 'Stubs' })).toBeVisible();
  await expect.poll(() => window.scrollY).toBe(600);
  await expect.element(link).toHaveAttribute('aria-current', 'page');
  const list = link.element().getBoundingClientRect();
  const beside = heading.element().getBoundingClientRect();
  expect(beside.left).toBeGreaterThan(list.right);
  expect(beside.top).toBeGreaterThanOrEqual(0);

  history.back();
  await expect.poll(() => heading.elements()).toEqual([]);
  expect(window.scrollY).toBe(600);
});

test('opened at its address on a wide screen, the list is beside it', async () => {
  await wide();
  serve([entry(1)]);

  const { screen } = await open(`/titles/${id(1)}`);

  await expect
    .element(screen.getByRole('heading', { level: 1, name: 'Lantern Bay' }))
    .toBeVisible();
  await expect.element(screen.getByRole('heading', { level: 1, name: 'Stubs' })).toBeVisible();
  await screen.getByRole('link', { name: 'Close' }).click();
  await expect.poll(() => screen.getByRole('heading', { level: 1 }).elements()).toHaveLength(1);
});

test('opened at its address on a wide screen, the blank stands where the ticket will', async () => {
  await wide();
  localStorage.setItem('signed-in', 'yes');
  const lantern = entry(1);
  let answerCheck: (response: Response) => void = () => {};
  let answerTitle: (response: Response) => void = () => {};
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string) => {
      if (path === '/api/auth/session') {
        return new Promise<Response>((resolve) => {
          answerCheck = resolve;
        });
      }
      if (path === `/api/titles/${lantern.title.id}`) {
        return new Promise<Response>((resolve) => {
          answerTitle = resolve;
        });
      }
      return Response.json({ items: [], next: null });
    }),
  );
  const { screen } = await open(`/titles/${lantern.title.id}`);
  const pane = () => screen.getByRole('region', { name: 'Title' }).element();
  const top = (selector: string) => pane().querySelector(selector)?.getBoundingClientRect().top;
  await expect.element(screen.getByRole('region', { name: 'Title' })).toBeInTheDocument();
  await drawn();
  const whileChecking = top('[role="status"]:not(:empty)');

  answerCheck(Response.json({}));

  await expect.element(screen.getByRole('link', { name: 'Close' })).toBeVisible();
  await drawn();
  const whileLoading = top('[role="status"]:not(:empty)');

  answerTitle(Response.json(lantern));

  const heading = screen.getByRole('heading', { level: 1, name: 'Lantern Bay' });
  await expect.element(heading).toBeVisible();
  const ticket = heading.element().closest('article')?.getBoundingClientRect().top;
  expect(whileChecking).toBe(ticket);
  expect(whileLoading).toBe(ticket);
});

test.for([
  [1279, 'short', 'Lantern Bay'],
  [1279, 'very long', LONG],
  [1440, 'short', 'Lantern Bay'],
  [1440, 'very long', LONG],
] as const)(
  'at %ipx Close can be used while a %s title loads, and stays where it is',
  async ([width, , name]) => {
    await page.viewport(width, 800);
    const opened = entry(1, { name });
    let answer: (response: Response) => void = () => {};
    serve([], () => new Promise<Response>((resolve) => (answer = resolve)));
    const { screen } = await open(`/titles/${opened.title.id}`);
    const close = screen.getByRole('link', { name: 'Close' });
    await expect.element(close).toBeVisible();
    await document.fonts.ready;
    await drawn();
    const place = () => {
      const { top, left, width: wide, height } = close.element().getBoundingClientRect();
      return { top, left, width: wide, height };
    };
    const loading = place();
    // Nothing lies over the middle of it, or a press would miss.
    expect(
      document.elementFromPoint(loading.left + loading.width / 2, loading.top + loading.height / 2),
    ).toBe(close.element());
    expect(loading.height).toBeGreaterThanOrEqual(44);

    answer(Response.json(opened));
    await expect.element(screen.getByRole('heading', { level: 1, name })).toBeVisible();
    await drawn();

    expect(place()).toEqual(loading);
  },
);

test('the pane keeps room for a scrollbar, so that one that comes does not move Close', async () => {
  await page.viewport(1279, 400);
  // This browser draws its scrollbars over the page, so what is measured is the room kept for one
  // that stands beside it, as on Windows.
  const beside = document.createElement('style');
  beside.textContent = '::-webkit-scrollbar { width: 15px }';
  document.head.append(beside);
  onTestFinished(() => beside.remove());
  const opened = entry(1, { name: LONG });
  let answer: (response: Response) => void = () => {};
  serve([], () => new Promise<Response>((resolve) => (answer = resolve)));
  const { screen } = await open(`/titles/${opened.title.id}`);
  const close = screen.getByRole('link', { name: 'Close' });
  await expect.element(close).toBeVisible();
  await document.fonts.ready;
  await drawn();
  const loading = close.element().getBoundingClientRect().left;

  answer(Response.json(opened));
  await expect.element(screen.getByRole('heading', { level: 1, name: LONG })).toBeVisible();
  await drawn();

  let scrolling = close.element().parentElement as HTMLElement;
  while (getComputedStyle(scrolling).overflowY !== 'auto') {
    scrolling = scrolling.parentElement as HTMLElement;
  }
  expect(scrolling.scrollHeight).toBeGreaterThan(scrolling.clientHeight);
  expect(scrolling.offsetWidth - scrolling.clientWidth).toBe(15);
  expect(close.element().getBoundingClientRect().left).toBe(loading);
});

test.for([
  ['narrower', 1200, 800, 'Close', 'Back'],
  ['wider', 800, 1200, 'Back', 'Close'],
] as const)(
  'the way back keeps focus as the window gets %s than two panes need',
  async ([, from, to, way, becomes]) => {
    await page.viewport(from, 800);
    serve([entry(1)]);
    const { screen } = await open(`/titles/${id(1)}`);
    await expect.element(screen.getByRole('region', { name: 'Sources' })).toBeInTheDocument();
    (screen.getByRole('link', { name: way }).element() as HTMLElement).focus();

    await page.viewport(to, 800);

    await expect.element(screen.getByRole('link', { name: becomes })).toHaveFocus();
  },
);

/** The names given to elements for the browser to carry from one view to the next. */
function watchTransitions() {
  const named: string[][] = [];
  const start = document.startViewTransition.bind(document);
  const names = () =>
    [...document.querySelectorAll<HTMLElement>('[style*="view-transition-name"]')].map(
      (element) => element.style.viewTransitionName,
    );
  vi.spyOn(document, 'startViewTransition').mockImplementation((options) => {
    const { update } = options as StartViewTransitionOptions;
    named.push(names());
    return start({
      ...(options as StartViewTransitionOptions),
      update: async () => {
        await update?.();
        named.push(names());
      },
    });
  });
  return named;
}

test.for([
  ['a phone', phone],
  ['a wide screen', wide],
] as const)('the stub is carried from the list to its page on %s', async ([, size]) => {
  await size();
  serve([entry(1)]);
  const errors = vi.spyOn(console, 'error');
  const { screen } = await open('/');
  await expect.element(screen.getByRole('link', { name: 'Lantern Bay' })).toBeVisible();
  const named = watchTransitions();

  await screen.getByRole('link', { name: 'Lantern Bay' }).click();

  await expect
    .element(screen.getByRole('heading', { level: 1, name: 'Lantern Bay' }))
    .toBeVisible();
  await expect.poll(() => named.length).toBeGreaterThanOrEqual(2);
  expect(named[0]).toContain(`stub-${id(1)}`);
  expect(named[1]).toContain(`stub-${id(1)}`);
  expect(errors).not.toHaveBeenCalled();
});

test.for([
  ['reduce', false],
  ['no-preference', true],
] as const)('with reduced motion set to %s, the page moving is %s', async ([value, moves]) => {
  await phone();
  await cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value }],
  });
  serve([entry(1)]);
  const { screen } = await open('/');
  const link = screen.getByRole('link', { name: 'Lantern Bay' });
  await expect.element(link).toBeVisible();
  const running: boolean[] = [];
  const start = document.startViewTransition.bind(document);
  vi.spyOn(document, 'startViewTransition').mockImplementation((options) => {
    const transition = start(options);
    // Those of the style sheets, which are what can be seen. React keeps some of its own.
    const isMoving = () =>
      document
        .getAnimations()
        .some(
          (each) =>
            'animationName' in each &&
            (each.effect as KeyframeEffect).pseudoElement?.startsWith('::view-transition'),
        );
    transition.ready.then(() => running.push(isMoving())).catch(() => {});
    return transition;
  });

  await link.click();

  await expect.poll(() => running.length).toBeGreaterThan(0);
  expect(running.some(Boolean)).toBe(moves);
});

test('the main action of the page has its place under the stub', async () => {
  serve([entry(1)]);

  const { screen } = await open(`/titles/${id(1)}`);

  const button = screen.getByRole('button', { name: 'Log a viewing' });
  await expect.element(button).toBeVisible();
  const stub = screen
    .getByRole('heading', { name: 'Lantern Bay', level: 1 })
    .element()
    .closest('article') as HTMLElement;
  expect(button.element().getBoundingClientRect().top).toBeGreaterThanOrEqual(
    stub.getBoundingClientRect().bottom,
  );
});

test('what can be followed on the page is reached by keyboard, in order', async () => {
  await phone();
  serve([entry(1)]);
  const { screen, history } = await open('/');
  await expect.element(screen.getByRole('link', { name: 'Lantern Bay' })).toBeVisible();
  (screen.getByRole('link', { name: 'Lantern Bay' }).element() as HTMLElement).focus();
  await userEvent.keyboard('{Enter}');
  await expect.element(screen.getByRole('link', { name: 'CC BY-SA 4.0' })).toBeInTheDocument();
  await expect
    .element(screen.getByRole('heading', { level: 1, name: 'Lantern Bay' }))
    .toHaveFocus();

  const reached: string[] = [];
  for (let press = 0; press < 9; press += 1) {
    await userEvent.tab();
    reached.push(document.activeElement?.textContent ?? '');
  }
  expect(reached).toEqual([
    'Log a viewing',
    'Taking a break',
    'Gave up',
    'Change rating and note',
    'EditEdit the viewing of 24 December 2026',
    'EditEdit the viewing of 2024',
    'Set dateSet date for season 2',
    'TVmaze',
    'CC BY-SA 4.0',
  ]);

  const back = screen.getByRole('link', { name: 'Back' }).element() as HTMLElement;
  back.focus();
  await userEvent.keyboard('{Enter}');
  await expect.poll(() => history.location.pathname).toBe('/');
});

test.for(['light', 'dark'])('has nothing that axe objects to in the %s theme', async (theme) => {
  document.documentElement.dataset['theme'] = theme;
  for (const size of [phone, wide]) {
    await size();
    serve([entry(1, { hasImage: false })]);
    const { screen } = await open(`/titles/${id(1)}`);
    await expect.element(screen.getByRole('region', { name: 'Sources' })).toBeVisible();
    // One that is cancelled rejects, and is as finished as any.
    await Promise.allSettled(document.getAnimations().map((animation) => animation.finished));

    const { violations } = await axe.run(document.body);

    expect(violations.map(({ id: rule, nodes }) => [rule, nodes[0]?.html])).toEqual([]);
    await screen.unmount();
  }
});

test('large text on a small phone fits, poster and all', async () => {
  await page.viewport(320, 640);
  document.documentElement.style.fontSize = '200%';
  serve([entry(1, { hasImage: true, name: LONG })]);

  const { screen } = await open(`/titles/${id(1)}`);
  await expect.element(screen.getByRole('region', { name: 'Sources' })).toBeInTheDocument();
  await document.fonts.ready;

  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);
  for (const link of screen.getByRole('main').getByRole('link').elements()) {
    expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  }
});

const wideList = () => [entry(1), entry(1000, { name: 'Silt', kind: 'film' })];

test('one title opened after another on a wide screen still closes to the list', async () => {
  await wide();
  serve(wideList());
  const { screen, history } = await open('/');
  await screen.getByRole('link', { name: 'Lantern Bay' }).click();
  await expect
    .element(screen.getByRole('heading', { name: 'Lantern Bay', level: 1 }))
    .toBeVisible();
  await screen.getByRole('link', { name: 'Silt' }).click();
  await expect.element(screen.getByRole('heading', { name: 'Silt', level: 1 })).toBeVisible();

  await screen.getByRole('link', { name: 'Close' }).click();

  await expect.poll(() => history.location.pathname).toBe('/');
});

const tabLink = (name: string) =>
  [...document.querySelectorAll('nav a')].find((link) => link.textContent === name);

test.for([
  ['a phone', phone],
  ['a wide screen', wide],
])('on %s the tab that a title was opened from is marked', async ([, size]) => {
  await (size as typeof phone)();
  serve([entry(1)]);
  const { screen, history } = await open('/');
  await screen.getByRole('link', { name: 'Lantern Bay' }).click();
  await expect
    .element(screen.getByRole('heading', { name: 'Lantern Bay', level: 1 }))
    .toBeVisible();

  await expect.poll(() => tabLink('Stubs')?.getAttribute('aria-current')).toBe('true');
  expect(document.querySelectorAll('nav [aria-current]')).toHaveLength(1);
  expect(history.location.state).toMatchObject({ from: '/' });
});

test('a title opened from Up next has Up next beside it, not the library', async () => {
  await wide();
  serve([entry(1)]);
  const { screen, history } = await open('/up-next');

  history.push(`/titles/${id(1)}`, { from: '/up-next' });

  await expect
    .element(screen.getByRole('heading', { name: 'Lantern Bay', level: 1 }))
    .toBeVisible();
  await expect.element(screen.getByRole('heading', { name: 'Up next', level: 1 })).toBeVisible();
  expect(screen.getByRole('heading', { name: 'Stubs' }).elements()).toEqual([]);
  expect(tabLink('Up next')?.getAttribute('aria-current')).toBe('true');
});

test('Back goes to wherever the title was opened from', async () => {
  await phone();
  serve([entry(1)]);
  const { screen, history } = await open('/settings');
  history.push(`/titles/${id(1)}`);

  await screen.getByRole('link', { name: 'Back' }).click();

  await expect.poll(() => history.location.pathname).toBe('/settings');
});

test('what the catalogue says of a title is under About', async () => {
  const lantern = entry(1);
  const title = { ...lantern.title, overview: 'A bay, and its lanterns.', runtimeMinutes: 48 };
  serve([{ ...lantern, title }]);

  const { screen } = await open(`/titles/${id(1)}`);

  const about = screen.getByRole('region', { name: 'About' });
  await expect.element(about).toMatchTextContent(/A bay, and its lanterns\..*48 min/);
});

test('what could not be refreshed stays on the page, and is said to be out of date', async () => {
  let isBroken = false;
  const lantern = entry(1);
  serve([lantern], () =>
    isBroken
      ? Response.json({ error: { message: 'No.' } }, { status: 500 })
      : Response.json(lantern),
  );
  const { screen, queryClient } = await open(`/titles/${id(1)}`);
  await expect.element(screen.getByRole('region', { name: 'Sources' })).toBeVisible();
  isBroken = true;

  await queryClient.refetchQueries({ queryKey: ['titles'] });

  await expect.element(screen.getByText(/could not be refreshed/)).toBeVisible();
  await expect.element(screen.getByRole('region', { name: 'Sources' })).toBeVisible();
});

test('the heading keeps focus when the answer comes after the page', async () => {
  await phone();
  const lantern = entry(1);
  const { promise, resolve } = Promise.withResolvers<Response>();
  serve([], () => promise);
  const { screen, history } = await open('/settings');

  history.push(`/titles/${id(1)}`);
  await expect.element(screen.getByRole('heading', { name: 'Title', level: 1 })).toHaveFocus();
  resolve(Response.json(lantern));

  await expect
    .element(screen.getByRole('heading', { name: 'Lantern Bay', level: 1 }))
    .toHaveFocus();
});

test('the first title of a session is not taken for a missing page while its code loads', async () => {
  await phone();
  serve([entry(1)]);
  const { promise, resolve } = Promise.withResolvers<void>();
  const pages: Page[] = [
    {
      path: 'titles/$id',
      name: () => 'Title',
      beside: '/',
      ownHeading: true,
      Screen: lazyRouteComponent(async () => {
        await promise;
        return { TitleScreen };
      }, 'TitleScreen'),
    },
  ];
  const { screen, history } = await open('/', pages);
  const link = screen.getByRole('link', { name: 'Lantern Bay' });
  await link.click();
  await expect.poll(() => history.location.pathname).toBe(`/titles/${id(1)}`);
  // Long enough for a page to be drawn, and short of the router's own wait.
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));

  expect(document.body.textContent).not.toContain('There is no page here');
  expect(document.activeElement).not.toBe(document.body);

  resolve();
  await expect
    .element(screen.getByRole('heading', { name: 'Lantern Bay', level: 1 }))
    .toHaveFocus();
});

test.for([
  ['a phone', phone, 'Back'],
  ['a wide screen', wide, 'Close'],
] as const)(
  'on %s leaving a title returns to its stub, without scrolling',
  async ([, size, way]) => {
    await size();
    serve(many);
    const { screen } = await open('/');
    const link = screen.getByRole('link', { name: 'Title 20' });
    await expect.element(link).toBeInTheDocument();
    await scrollPage(1500);
    await drawn();
    const left = window.scrollY;
    (link.element() as HTMLElement).focus({ preventScroll: true });
    await userEvent.keyboard('{Enter}');
    await expect.element(screen.getByRole('heading', { name: 'Title 20', level: 1 })).toHaveFocus();

    // A phone's list was out of sight, and a wide screen's is as it stands.
    const before = way === 'Back' ? left : window.scrollY;
    // By key: a click would miss while the pages cross-fade, and be tried again with the list
    // scrolled to another place each time.
    (screen.getByRole('link', { name: way }).element() as HTMLElement).focus({
      preventScroll: true,
    });
    await userEvent.keyboard('{Enter}');

    await expect.element(screen.getByRole('link', { name: 'Title 20' })).toHaveFocus();
    // Where it was, or at the end of a list that has grown shorter on getting wider again.
    const end = document.documentElement.scrollHeight - window.innerHeight;
    expect(window.scrollY).toBe(Math.min(before, end));
  },
);

test('on a wide screen the stub is in sight when its title closes, though the list is laid out anew', async () => {
  await page.viewport(1440, 900);
  serve(many);
  const { screen } = await open('/');
  await screen.getByRole('link', { name: 'Title 1', exact: true }).click();
  await expect.element(screen.getByRole('heading', { name: 'Title 1', level: 1 })).toHaveFocus();
  const link = screen.getByRole('link', { name: 'Title 14' });
  link.element().scrollIntoView({ block: 'start' });
  await link.click();
  await expect.element(screen.getByRole('heading', { name: 'Title 14', level: 1 })).toHaveFocus();

  await screen.getByRole('link', { name: 'Close' }).click();

  await expect.element(link).toHaveFocus();
  const { top, bottom } = link.element().getBoundingClientRect();
  expect(top).toBeGreaterThanOrEqual(0);
  expect(bottom).toBeLessThanOrEqual(window.innerHeight);
});

test('closing after a second title returns to the stub of that one', async () => {
  await wide();
  serve(wideList());
  const { screen } = await open('/');
  await screen.getByRole('link', { name: 'Lantern Bay' }).click();
  await expect
    .element(screen.getByRole('heading', { name: 'Lantern Bay', level: 1 }))
    .toBeVisible();
  await screen.getByRole('link', { name: 'Silt' }).click();
  await expect.element(screen.getByRole('heading', { name: 'Silt', level: 1 })).toBeVisible();

  await screen.getByRole('link', { name: 'Close' }).click();

  await expect.element(screen.getByRole('link', { name: 'Silt' })).toHaveFocus();
});

test('a title whose stub is not in the list leaves focus on the heading of the list', async () => {
  await phone();
  // The page knows the title, and the list does not.
  serve([], () => Response.json(entry(1)));
  const { screen } = await open(`/titles/${id(1)}`);

  await screen.getByRole('link', { name: 'Back' }).click();

  await expect.element(screen.getByRole('heading', { name: 'Stubs', level: 1 })).toHaveFocus();
});

test.for([
  [900, false],
  [1800, true],
] as const)(
  'with text at twice the size, at %ipx there are two panes: %s',
  async ([width, two]) => {
    // The browser's own setting, which is what a media query in em follows.
    await cdp().send('Page.setFontSizes', { fontSizes: { standard: 32, fixed: 26 } });
    try {
      await page.viewport(width, 900);
      serve([entry(1)]);
      const { screen } = await open(`/titles/${id(1)}`);
      await expect.element(screen.getByRole('region', { name: 'Sources' })).toBeInTheDocument();

      expect(getComputedStyle(document.documentElement).fontSize).toBe('32px');
      expect(screen.getByRole('link', { name: 'Close' }).elements()).toHaveLength(two ? 1 : 0);
      if (two) {
        const name = screen.getByRole('link', { name: 'Lantern Bay' });
        await expect.element(name).toBeVisible();
        const article = name.element().closest('article') as HTMLElement;
        const heading = article.querySelector('h2, h3') as HTMLElement;
        // One word to a line at the least, and no word cut in two.
        const lines =
          heading.offsetHeight / Number.parseFloat(getComputedStyle(heading).lineHeight);
        expect(Math.round(lines)).toBeLessThanOrEqual(2);
      }
    } finally {
      await cdp().send('Page.setFontSizes', { fontSizes: { standard: 16, fixed: 13 } });
    }
  },
);

test('stubs side by side are as tall as one another', async () => {
  await page.viewport(1200, 800);
  serve([entry(1, { name: LONG }), entry(1000, { name: 'Silt', kind: 'film' })]);
  const { screen } = await open('/');
  await expect.element(screen.getByRole('link', { name: 'Silt' })).toBeVisible();

  // Until a row is drawn, it is only taken to be some height.
  await expect
    .poll(() => {
      const [one, other] = [...document.querySelectorAll('article')].map(
        (article) => article.getBoundingClientRect().height,
      );
      return Math.round((other ?? 0) - (one ?? 0));
    })
    .toBe(0);
});

test.for([900, 1279, 1440])(
  'at %ipx Close has a row of its own, level with the list’s heading, over the ticket',
  async (width) => {
    await page.viewport(width, 800);
    serve([entry(1)]);
    const { screen } = await open(`/titles/${id(1)}`);
    await expect.element(screen.getByRole('link', { name: 'Lantern Bay' })).toBeVisible();
    await document.fonts.ready;
    const box = (element: Element) => element.getBoundingClientRect();
    const listed = screen.getByRole('heading', { name: 'Stubs', level: 1 }).element();
    const opened = screen.getByRole('heading', { name: 'Lantern Bay', level: 1 }).element();
    const close = screen.getByRole('link', { name: 'Close' }).element();

    expect(Math.abs(box(close).top - box(listed).top)).toBeLessThanOrEqual(1);
    expect(box(opened.closest('article') as Element).top).toBeGreaterThanOrEqual(box(close).bottom);
    // Room at its sides, so that the ring of focus, drawn inside, keeps clear of the word.
    const word = document.createRange();
    word.selectNodeContents(close);
    expect(box(close).width - word.getBoundingClientRect().width).toBeGreaterThanOrEqual(12);
  },
);

const broken: Page[] = [
  {
    path: 'titles/$id',
    name: () => 'Title',
    beside: '/',
    ownHeading: true,
    Screen: () => {
      throw new Error('a fault in this part');
    },
  },
];

const states = [
  'a missing title',
  'a title that fails to load',
  'a failed part',
  'offline',
] as const;

test.for(states.flatMap((state) => [900, 1279, 1440].map((width) => [state, width] as const)))(
  'beside the list, %s keeps clear of the window’s edge and is not covered, at %ipx',
  async ([state, width]) => {
    await page.viewport(width, 800);
    // The fault is reported as it is caught, which is expected here.
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = () =>
      Response.json({ error: { code: 'broken', message: 'It broke.' } }, { status: 500 });
    serve(many, state === 'a title that fails to load' ? failure : undefined);
    const end = state === 'a missing title' ? 999_999 : 1000;
    const { screen } = await open(
      `/titles/${id(end)}`,
      state === 'a failed part' ? broken : undefined,
    );
    await expect.element(screen.getByRole('link', { name: 'Title 1', exact: true })).toBeVisible();
    const shown = {
      'a missing title': () => screen.getByRole('heading', { name: 'No title here' }),
      'a title that fails to load': () => screen.getByRole('alert'),
      'a failed part': () => screen.getByRole('alert'),
      offline: () => screen.getByRole('button', { name: 'Watched it' }),
    }[state];
    if (state !== 'offline') await expect.element(shown()).toBeVisible();
    else {
      await expect.element(shown()).toBeVisible();
      onlineManager.setOnline(false);
      await expect.element(screen.getByText(/You are offline/)).toBeVisible();
    }
    await document.fonts.ready;

    const pane = document.querySelector('main section[aria-labelledby]') as HTMLElement;
    const inSight = () => {
      const things = pane.querySelectorAll('a, button, article, [data-blank], [role="alert"]');
      for (const thing of things) {
        const { top, bottom, left, width: across } = thing.getBoundingClientRect();
        // Not one with nothing in it, nor one that is further down than the screen.
        if (across === 0 || bottom === top || bottom > window.innerHeight) continue;
        expect(top, thing.outerHTML.slice(0, 80)).toBeGreaterThanOrEqual(8);
        const over = document.elementFromPoint(left + across / 2, top + 2);
        expect(thing.contains(over), `${thing.textContent} under ${over?.textContent}`).toBe(true);
      }
      expect(things.length).toBeGreaterThan(0);
    };
    await drawn();
    inSight();
    await scrollPage(600);
    await drawn();
    inSight();
  },
);

test('the pane is a region named by the title, and the list has a way to skip to it', async () => {
  await wide();
  serve(wideList());
  const { screen } = await open(`/titles/${id(1)}`);
  await expect.element(screen.getByRole('region', { name: 'Lantern Bay' })).toBeVisible();
  const skip = screen.getByRole('link', { name: 'Skip to the open title' });
  await expect.element(screen.getByRole('link', { name: 'Silt' })).toBeVisible();
  // Before every stub, so that it is met on the way into the list.
  const links = [...document.querySelectorAll('main a')];
  expect(links[0]).toBe(skip.element());

  (skip.element() as HTMLElement).focus();
  expect(skip.element().getBoundingClientRect().width).toBeGreaterThan(40);
  await userEvent.keyboard('{Enter}');

  await expect
    .element(screen.getByRole('heading', { name: 'Lantern Bay', level: 1 }))
    .toHaveFocus();
});

test('until the name is known, the page shows no heading in its place', async () => {
  await phone();
  serve([], () => new Promise<Response>(() => {}));
  const { screen } = await open(`/titles/${id(1)}`);
  const heading = screen.getByRole('heading', { name: 'Title', level: 1 });
  await expect.element(heading).toBeInTheDocument();
  await expect.element(screen.getByText('Loading.')).toBeVisible();

  expect(heading.element().getBoundingClientRect().width).toBeLessThan(10);
});

test('a suggestion is dated, under a heading that says what it is', async () => {
  const lantern = entry(1);
  serve([lantern]);
  const { screen } = await open(`/titles/${id(1)}`);

  const suggested = screen.getByRole('region', { name: 'Suggested' });
  await expect.element(suggested).toBeVisible();
  expect(suggested.element().textContent).not.toMatch(/Suggested \d/);
});

/** A series whose second season is out, rated when only the first had been finished. */
function ratedEarly() {
  const made = entry(1);
  return {
    ...made,
    stub: { ...(made.stub as NonNullable<Entry['stub']>), ratedAfterSeason: 1, reasons: ['funny'] },
    viewings: made.viewings.map((viewing) => ({ ...viewing, reasons: ['gripping'] })),
    seasons: made.seasons.map((season) => ({ ...season, premieredOn: '2014-03-01', isDue: false })),
  };
}

test('names the reasons, overall and of each viewing, and the season rated after', async () => {
  await phone();
  serve([ratedEarly()]);

  const { screen } = await open(`/titles/${id(1)}`);

  await expect.element(screen.getByRole('list', { name: 'Reasons' })).toMatchTextContent('Funny');
  await expect.element(screen.getByText('Your verdict, after season 1.')).toBeVisible();
  const viewings = screen.getByRole('region', { name: 'Viewings' }).getByRole('listitem');
  await expect.element(viewings.first()).toMatchTextContent(/Gripping/);
});

test('is drawn when a reason is one that this version of the app does not have', async () => {
  await phone();
  const made = ratedEarly();
  const newer = ['funny', 'from_a_newer_version'];
  serve([
    {
      ...made,
      stub: { ...made.stub, reasons: newer },
      viewings: made.viewings.map((viewing) => ({ ...viewing, reasons: newer })),
    },
  ]);

  const { screen } = await open(`/titles/${id(1)}`);

  const pills = screen.getByRole('list', { name: 'Reasons' }).getByRole('listitem');
  await expect.element(pills).toHaveLength(1);
  const viewings = screen.getByRole('region', { name: 'Viewings' }).getByRole('listitem');
  await expect.element(viewings.first()).toMatchTextContent(/Funny/);
});

test('says nothing of the season rated after while no later one is out', async () => {
  await phone();
  const made = ratedEarly();
  serve([{ ...made, seasons: entry(1).seasons }]);

  const { screen } = await open(`/titles/${id(1)}`);

  await expect.element(screen.getByRole('list', { name: 'Reasons' })).toBeVisible();
  await expect.element(screen.getByText(/after season/)).not.toBeInTheDocument();
});

/** Answers reads with the entry, and each write as `write` says. */
function serveWrites(made: ReturnType<typeof entry>, write: (path: string) => Response) {
  const sent: { request: string; body: unknown }[] = [];
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    if (path === '/api/auth/session') return Response.json({});
    if (path === '/api/preferences') return Response.json({ timeZone: 'UTC' });
    if (path === '/api/stubs/search') return Response.json({ items: [], next: null });
    const method = init?.method ?? 'GET';
    if (method === 'GET') return Response.json(made);
    sent.push({ request: `${method} ${path}`, body: JSON.parse(String(init?.body)) });
    return write(path);
  });
  return sent;
}

const savedStub = () =>
  Response.json({
    isRepeat: false,
    items: [
      {
        ok: true,
        outcome: 'saved',
        notSaved: [],
        wasUndone: false,
        writeId: id(901),
        records: [],
      },
    ],
  });

test('sets and changes the overall rating, reasons and note, with Undo', async () => {
  await phone();
  const sent = serveWrites(entry(1), (path) =>
    path === '/api/stubs'
      ? savedStub()
      : Response.json({ outcome: 'saved', writeId: id(902), records: [] }),
  );
  const { screen } = await open(`/titles/${id(1)}`);

  await screen.getByRole('button', { name: 'Change rating and note' }).click();
  const dialog = screen.getByRole('dialog', { name: 'Your verdict' });
  await expect.element(dialog.getByRole('radio', { name: '8' })).toBeChecked();
  await dialog.getByRole('radio', { name: '9' }).click();
  await dialog.getByRole('checkbox', { name: 'Gripping' }).click();
  await dialog.getByRole('textbox', { name: 'What you thought' }).fill('Still good.');
  await dialog.getByRole('button', { name: 'Save verdict' }).click();

  await expect.element(dialog).not.toBeInTheDocument();
  expect(sent[0]).toEqual({
    request: 'PATCH /api/stubs',
    body: {
      stubs: [
        {
          titleId: id(1),
          seen: { id: id(101), version: 3 },
          rating: 9,
          reaction: 'Still good.',
          reasons: ['gripping'],
        },
      ],
    },
  });
  await expect.element(screen.getByText('Saved your verdict on Lantern Bay.')).toBeVisible();
  await screen.getByRole('button', { name: 'Undo' }).click();
  await expect.element(screen.getByText('Undone')).toBeVisible();
  expect(sent[1]).toEqual({ request: 'POST /api/changes/undo', body: { writeId: id(901) } });
});

test('a verdict changed elsewhere is read again, and nothing typed is lost', async () => {
  await phone();
  const made = entry(1);
  let writes = 0;
  const sent = serveWrites(made, () => {
    writes += 1;
    if (writes > 1) return savedStub();
    const stub = made.stub as NonNullable<Entry['stub']>;
    made.stub = { ...stub, version: 4, reaction: 'Changed elsewhere.' };
    return Response.json({ error: { code: 'conflict', message: 'Changed.' } }, { status: 409 });
  });
  const { screen } = await open(`/titles/${id(1)}`);
  await screen.getByRole('button', { name: 'Change rating and note' }).click();
  const dialog = screen.getByRole('dialog');
  await dialog.getByRole('radio', { name: '9' }).click();
  await dialog.getByRole('button', { name: 'Save verdict' }).click();

  await expect
    .element(dialog.getByRole('textbox', { name: 'What you thought' }))
    .toHaveValue('Changed elsewhere.');
  await expect.element(dialog.getByRole('radio', { name: '9' })).toBeChecked();
  await dialog.getByRole('button', { name: 'Save verdict' }).click();

  await expect.element(dialog).not.toBeInTheDocument();
  expect(sent[1]?.body).toEqual({
    stubs: [{ titleId: id(1), seen: { id: id(101), version: 4 }, rating: 9 }],
  });
});

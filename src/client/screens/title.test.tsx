import { createMemoryHistory } from '@tanstack/react-router';
import axe from 'axe-core';
import { afterEach, expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { App } from '../app.tsx';
import { Button } from '../components/button.tsx';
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
    ...values,
  });
  return {
    title: {
      id: id(end),
      kind,
      name,
      originalName: 'Baie des Lanternes',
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
          },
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
            { number: 1, name: null, episodeCount: 6, premieredOn: '2013-03-01', isNew: false },
            { number: 2, name: 'Winter', episodeCount: 1, premieredOn: '2027-03-01', isNew: true },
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

function serve(entries: readonly Entry[], answer?: () => Response | Promise<Response>) {
  const fetch = vi.fn(async (path: string) => {
    if (path === '/api/sessions') return Response.json({});
    if (path === '/api/stubs/search') {
      return Response.json({ items: entries.map(listedFrom), next: null });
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

async function open(address: string, pages?: readonly Page[]) {
  const history = createMemoryHistory({ initialEntries: [address] });
  const router = createAppRouter({ history, ...(pages && { pages }) });
  const screen = await render(<App router={router} queryClient={createQueryClient()} />);
  return { screen, history };
}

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

test('a dropped series has no season marked as new', async () => {
  serve([entry(1, { status: 'dropped' })]);

  const { screen } = await open(`/titles/${id(1)}`);

  const rows = screen.getByRole('region', { name: 'Seasons' }).getByRole('listitem');
  await expect.element(rows.nth(1)).toMatchTextContent(/Winter/);
  expect(rows.nth(1).element().textContent).not.toContain('New');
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
  await phone();
  serve([entry(1), entry(1000, { name: 'Silt', status: 'want', kind: 'film' })]);
  const { screen, history } = await open('/');
  await expect.element(screen.getByRole('link', { name: 'Silt' })).toBeVisible();

  const stubs = screen.getByRole('main').getByRole('link');
  expect(stubs.elements()).toHaveLength(2);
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
  window.scrollTo(0, 1500);
  await expect.poll(() => window.scrollY).toBe(1500);

  (link.element() as HTMLElement).click();

  await expect.element(screen.getByRole('heading', { level: 1, name: 'Title 20' })).toHaveFocus();
  expect(window.scrollY).toBe(0);
  await expect.element(screen.getByRole('heading', { name: 'Stubs' })).not.toBeInTheDocument();
  await screen.getByRole('link', { name: 'Back' }).click();

  await expect.element(screen.getByRole('heading', { level: 1, name: 'Stubs' })).toHaveFocus();
  await expect.poll(() => window.scrollY).toBe(1500);
});

test('from 900px it opens beside the list, which stays where it was', async () => {
  await wide();
  serve(many);
  const { screen, history } = await open('/');
  const link = screen.getByRole('link', { name: 'Title 20', exact: true });
  await expect.element(link).toBeInTheDocument();
  window.scrollTo(0, 600);
  await expect.poll(() => window.scrollY).toBe(600);

  (link.element() as HTMLElement).click();

  const heading = screen.getByRole('heading', { level: 1, name: 'Title 20' });
  await expect.element(heading).toHaveFocus();
  await expect.element(screen.getByRole('heading', { level: 1, name: 'Stubs' })).toBeVisible();
  expect(window.scrollY).toBe(600);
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

function WithAction({ params }: { params: Readonly<Record<string, string>> }) {
  return <TitleScreen params={params} action={(name) => <Button>{`Log ${name}`}</Button>} />;
}

test('the main action of the page has its place under the stub', async () => {
  serve([entry(1)]);
  const pages: Page[] = [
    {
      path: 'titles/$id',
      name: () => 'Title',
      beside: '/',
      ownHeading: true,
      Screen: WithAction,
    },
  ];

  const { screen } = await open(`/titles/${id(1)}`, pages);

  const button = screen.getByRole('button', { name: 'Log Lantern Bay' });
  await expect.element(button).toBeVisible();
  const stub = document.querySelector('[data-page]:last-of-type article') as HTMLElement;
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
  for (let press = 0; press < 2; press += 1) {
    await userEvent.tab();
    reached.push(document.activeElement?.textContent ?? '');
  }
  expect(reached).toEqual(['TVmaze', 'CC BY-SA 4.0']);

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

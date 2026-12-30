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
});

const id = (end: number) => `01a2a558-f400-7001-8000-${String(end).padStart(12, '0')}`;
const TITLE = id(1);

const season = (number: number, premieredOn: string | null, localDate: string | null = null) => ({
  number,
  name: null,
  episodeCount: 6,
  premieredOn,
  localDate,
  isNew: false,
  isDue: (localDate ?? premieredOn ?? '') > '2026-12-30',
});

type Seasons = ReturnType<typeof season>[];

/** An invented series, as the server reads it. */
function entry(seasons: Seasons, hasStub = true) {
  return {
    title: {
      id: TITLE,
      kind: 'series',
      name: 'Lantern Bay',
      originalName: null,
      alternativeNames: [],
      originalLanguage: null,
      year: 2013,
      endYear: null,
      runtimeMinutes: null,
      overview: null,
      genres: [],
      source: 'manual',
      hasImage: false,
    },
    stub: hasStub
      ? {
          id: id(101),
          titleId: TITLE,
          status: 'watching',
          rating: null,
          reaction: null,
          reasons: [],
          whereWatched: null,
          colour: null,
          tags: [],
          ratedAfterSeason: null,
          localSeasonDates: seasons.flatMap(({ number, localDate }) =>
            localDate ? [{ season: number, date: localDate }] : [],
          ),
          version: 3,
        }
      : null,
    viewings: [],
    suggestions: [],
    seasonList: 'known',
    nextSeason: null,
    unloggedSeasons: [],
    isUpToDate: false,
    seasons,
    credits: [],
  };
}

function serve(start: ReturnType<typeof entry>, write?: () => Response | undefined) {
  const state = { entry: start };
  const sent: { request: string; body: unknown }[] = [];
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (path === '/api/auth/session') return Response.json({});
    if (path === '/api/preferences') return Response.json({ timeZone: 'UTC' });
    if (path === '/api/stubs/search') return Response.json({ items: [], next: null });
    if (method === 'GET') return Response.json(state.entry);
    const body = JSON.parse(String(init?.body));
    sent.push({ request: `${method} ${path}`, body });
    const writeId = id(900);
    if (path === '/api/changes/undo') {
      state.entry = start;
      return Response.json({ isRepeat: false, outcome: 'saved', records: [], writeId });
    }
    const instead = write?.();
    if (instead) return instead;
    const [{ localSeasonDate }] = body.stubs;
    const written = entry(
      start.seasons.map((each) =>
        each.number === localSeasonDate.season
          ? season(each.number, each.premieredOn, localSeasonDate.date)
          : each,
      ),
    );
    state.entry = { ...written, viewings: start.viewings };
    return Response.json({ isRepeat: false, items: [{ outcome: 'saved', writeId, records: [] }] });
  });
  return { sent };
}

async function open() {
  const history = createMemoryHistory({ initialEntries: [`/titles/${TITLE}`] });
  const router = createAppRouter({ history });
  const screen = await render(<App router={router} queryClient={createQueryClient()} />);
  await expect
    .element(screen.getByRole('heading', { level: 1, name: 'Lantern Bay' }))
    .toBeVisible();
  return screen;
}

type Screen = Awaited<ReturnType<typeof open>>;

const rows = (screen: Screen) =>
  screen.getByRole('region', { name: 'Seasons' }).getByRole('listitem');

const two = () => [season(1, '2013-03-01'), season(2, '2027-03-01')];
const dated = () => [season(1, '2013-03-01'), season(2, '2014-03-01', '2027-04-02')];
const seen = { id: id(101), version: 3 };

test('a date from the catalogue is said to be the first airing anywhere', async () => {
  serve(entry(two()));

  const screen = await open();

  await expect
    .element(rows(screen).first())
    .toMatchTextContent(/First aired anywhere 1 March 2013/);
  await expect.element(rows(screen).nth(1)).toMatchTextContent(/First airs anywhere 1 March 2027/);
});

test('a date of the owner comes first and is said to be theirs', async () => {
  serve(entry(dated()));

  const screen = await open();

  await expect
    .element(rows(screen).nth(1))
    .toMatchTextContent(/Your date: 2 April 2027.*First airing anywhere: 1 March 2014/);
});

test('sets a date for a season, says so, and takes it back', async () => {
  const { sent } = serve(entry(two()));
  const screen = await open();

  await screen.getByRole('button', { name: 'Set date for season 2' }).click();
  const dialog = screen.getByRole('dialog', { name: 'Your date for season 2' });
  await dialog.getByLabelText('Date').fill('2027-04-02');
  await dialog.getByRole('button', { name: 'Save date' }).click();

  await expect
    .element(screen.getByText('Saved your date for season 2 of Lantern Bay.'))
    .toBeVisible();
  await expect.element(dialog).not.toBeInTheDocument();
  await expect.element(rows(screen).nth(1)).toMatchTextContent(/Your date: 2 April 2027/);
  expect(sent).toEqual([
    {
      request: 'PATCH /api/stubs',
      body: {
        stubs: [{ titleId: TITLE, seen, localSeasonDate: { season: 2, date: '2027-04-02' } }],
      },
    },
  ]);
  await expect
    .element(screen.getByRole('button', { name: 'Change date for season 2' }))
    .toHaveFocus();

  await screen.getByRole('button', { name: 'Undo' }).click();
  await expect.element(screen.getByText(/Your date:/)).not.toBeInTheDocument();
});

test('clears a date that was set', async () => {
  const { sent } = serve(entry(dated()));
  const screen = await open();

  await screen.getByRole('button', { name: 'Change date for season 2' }).click();
  const dialog = screen.getByRole('dialog');
  await expect.element(dialog.getByLabelText('Date')).toHaveValue('2027-04-02');
  await dialog.getByRole('button', { name: 'Clear date' }).click();

  await expect
    .element(screen.getByText('Cleared your date for season 2 of Lantern Bay.'))
    .toBeVisible();
  expect(sent[0]?.body).toMatchObject({
    stubs: [{ localSeasonDate: { season: 2, date: null } }],
  });
});

test('asks for a date before it saves, and keeps the sheet when the server refuses', async () => {
  const { sent } = serve(entry(two()), () =>
    Response.json({ error: { code: 'too_many_season_dates', message: 'No.' } }, { status: 422 }),
  );
  const screen = await open();
  await screen.getByRole('button', { name: 'Set date for season 1' }).click();
  const dialog = screen.getByRole('dialog');

  await dialog.getByRole('button', { name: 'Save date' }).click();
  await expect.element(dialog.getByText('Pick a date.')).toBeVisible();
  expect(sent).toEqual([]);

  await dialog.getByLabelText('Date').fill('2027-01-01');
  await userEvent.keyboard('{Enter}');
  await expect.element(dialog.getByRole('alert')).toMatchTextContent(/too many|as many/);
  await expect.element(dialog).toBeVisible();
  const { violations } = await axe.run(document.body);
  expect(violations).toEqual([]);
});

test('a date stays on one line', async () => {
  serve(entry(dated()));

  const screen = await open();

  await expect.element(rows(screen).first()).toBeVisible();
  const text = rows(screen)
    .elements()
    .map((row) => row.textContent);
  expect(text[0]).toContain('1\u00a0March\u00a02013');
  expect(text[1]).toContain('2\u00a0April\u00a02027');
  expect(text[1]).toContain('1\u00a0March\u00a02014');
});

const viewing = (seasonNumber: number, completed = true) => ({
  id: id(200 + seasonNumber),
  stubId: id(101),
  seasonNumber,
  watchedOn: '2015-01-01',
  datePrecision: 'day' as const,
  completed,
  rating: null,
  reaction: null,
  reasons: [],
  createdAt: '2015-01-01T00:00:00.000Z',
});

test('offers a date only for a season that is still to be watched, or has one', async () => {
  const seasons = [1, 2, 3, 4].map((number) =>
    season(number, '2013-03-01', number === 2 ? '2014-01-01' : null),
  );
  const viewings = [viewing(1), viewing(2), viewing(3, false)];
  serve({ ...entry(seasons), viewings: viewings as never });

  const screen = await open();

  await expect.element(rows(screen).first()).toBeVisible();
  const offered = screen.getByRole('button', { name: /date for season/ });
  expect(offered.elements().map((button) => button.textContent)).toEqual([
    'Change dateChange date for season 2',
    'Set dateSet date for season 3',
    'Set dateSet date for season 4',
  ]);
  const { height, width } = offered.first().element().getBoundingClientRect();
  expect(Math.min(height, width)).toBeGreaterThanOrEqual(44);
});

test('keeps the focus when clearing a date takes its button away', async () => {
  serve({ ...entry(dated()), viewings: [viewing(2)] as never });
  const screen = await open();

  await screen.getByRole('button', { name: 'Change date for season 2' }).click();
  await screen.getByRole('dialog').getByRole('button', { name: 'Clear date' }).click();

  await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole('button', { name: /date for season 2/ }))
    .not.toBeInTheDocument();
  await expect.poll(() => document.activeElement?.textContent).toBe('Log a viewing');
});

test('a season that only the owner has dated counts as out for what was said before', async () => {
  const start = entry([season(1, '2013-03-01'), season(2, null, '2020-01-01')]);
  const stub = { ...start.stub, ratedAfterSeason: 1 };
  serve({ ...start, stub: stub as never });

  const screen = await open();

  await expect.element(screen.getByText('Your verdict, after season 1.')).toBeVisible();
});

test('a title without a stub offers no date of one’s own', async () => {
  serve(entry(two(), false));

  const screen = await open();

  await expect.element(rows(screen).first()).toBeVisible();
  await expect
    .element(screen.getByRole('button', { name: /date for season/ }))
    .not.toBeInTheDocument();
});

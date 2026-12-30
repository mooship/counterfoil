import { createMemoryHistory } from '@tanstack/react-router';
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

type Status = 'want' | 'watching' | 'watched' | 'paused' | 'dropped';

type Over = {
  kind?: 'film' | 'series';
  status?: Status | null;
  seasonList?: 'known' | 'missing' | 'old';
  nextSeason?: number | null;
  isUpToDate?: boolean;
};

/** An invented title, as the server reads it. */
function entry(over: Over = {}) {
  const { kind = 'series', status = 'watching', isUpToDate = false } = over;
  const isSeries = kind === 'series';
  return {
    title: {
      id: TITLE,
      kind,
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
    stub:
      status === null
        ? null
        : {
            id: id(101),
            titleId: TITLE,
            status,
            rating: null,
            reaction: null,
            whereWatched: null,
            colour: null,
            tags: [],
            reasons: [] as string[],
            ratedAfterSeason: null,
            version: 3,
          },
    viewings: [] as object[],
    seasonList: isSeries ? (over.seasonList ?? 'known') : null,
    nextSeason: isSeries ? (over.nextSeason === undefined ? 2 : over.nextSeason) : null,
    unloggedSeasons: [] as number[],
    isUpToDate,
    suggestions: [],
    seasons: isSeries
      ? [1, 2, 3].map((number) => ({
          number,
          name: null,
          episodeCount: 6,
          premieredOn: '2013-03-01',
          isNew: false,
          isDue: false,
        }))
      : [],
    credits: [],
  };
}

type Entry = ReturnType<typeof entry>;
type Sent = { request: string; body: Record<string, unknown> };

const viewingOf = (season: number) => ({
  id: id(700 + season),
  createdAt: '2026-12-29T10:00:00.000Z',
  seasonNumber: season,
  watchedOn: '2026-12-29',
  datePrecision: 'day',
  completed: true,
  rating: null,
  reaction: null,
  reasons: [],
});

function serve(start: Entry, write?: (sent: Sent) => Response | Promise<Response> | undefined) {
  const state = { entry: start };
  const sent: Sent[] = [];
  const keys: (string | null)[] = [];
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (path === '/api/auth/session') return Response.json({});
    if (path === '/api/preferences') return Response.json({ timeZone: 'UTC' });
    if (path === '/api/stubs/search') return Response.json({ items: [], next: null });
    if (method === 'GET') return Response.json(state.entry);
    const body = JSON.parse(String(init?.body));
    const request = `${method} ${path}`;
    sent.push({ request, body });
    keys.push(new Headers(init?.headers).get('Idempotency-Key'));
    const instead = await write?.({ request, body });
    if (instead) return instead;
    const writeId = id(900 + sent.length);
    if (request === 'POST /api/changes/undo') {
      state.entry = start;
      return Response.json({ isRepeat: false, outcome: 'saved', records: [], writeId });
    }
    if (request === 'POST /api/viewings/finished-season') {
      const season = body.seasonNumber as number;
      const viewing = viewingOf(season);
      state.entry = {
        ...state.entry,
        viewings: [...state.entry.viewings, viewing],
        nextSeason: season < 3 ? season + 1 : null,
        isUpToDate: season >= 3,
      };
      return Response.json({
        isRepeat: false,
        outcome: 'saved',
        writeId,
        records: [{ entity: 'viewing', record: viewing }],
      });
    }
    const [{ status }] = body.stubs as [{ status: Status }];
    state.entry = { ...state.entry, stub: entry({ status }).stub };
    return Response.json({
      isRepeat: false,
      items: [{ outcome: 'saved', writeId, records: [] }],
    });
  });
  return { sent, state, keys };
}

async function open(queryClient = createQueryClient()) {
  const history = createMemoryHistory({ initialEntries: [`/titles/${TITLE}`] });
  const router = createAppRouter({ history });
  const screen = await render(<App router={router} queryClient={queryClient} />);
  await expect
    .element(screen.getByRole('heading', { level: 1, name: 'Lantern Bay' }))
    .toBeVisible();
  return screen;
}

type Screen = Awaited<ReturnType<typeof open>>;

const actions = (screen: Screen) => screen.getByRole('group', { name: 'What happened?' });
const button = (screen: Screen, name: string | RegExp) =>
  actions(screen).getByRole('button', { name, exact: true });
const offered = (screen: Screen) =>
  actions(screen)
    .getByRole('button')
    .elements()
    .map((each) => each.textContent);

test.for<[string, Over, string[]]>([
  ['not in the library', { status: null }, ['Save for later', 'Start watching', 'I’ve seen it']],
  ['a film not in the library', { status: null, kind: 'film' }, ['Save for later', 'I’ve seen it']],
  ['a series saved for later', { status: 'want' }, ['Start watching', 'Log a viewing']],
  ['a film saved for later', { status: 'want', kind: 'film' }, ['Watched it']],
  [
    'a series being watched',
    {},
    ['Finished season 2', 'Taking a break', 'Gave up', 'Log a viewing'],
  ],
  [
    'a series picked up midway',
    { nextSeason: 4 },
    ['Finished season 4', 'Taking a break', 'Gave up', 'Log a viewing'],
  ],
  [
    'a series that is up to date, with one due',
    { nextSeason: null, isUpToDate: true },
    ['Log a viewing', 'Taking a break', 'Gave up'],
  ],
  ['a film being watched', { kind: 'film' }, ['Watched it', 'Taking a break', 'Gave up']],
  ['a paused series', { status: 'paused' }, ['Pick it up again', 'Log a viewing']],
  ['a dropped series', { status: 'dropped' }, ['Pick it up again', 'Log a viewing']],
  ['a watched film', { status: 'watched', kind: 'film' }, ['Watched it again']],
  [
    'a series that has ended and is watched',
    { status: 'watched', nextSeason: null },
    ['Log a viewing'],
  ],
])('offers what follows for %s', async ([, over, names]) => {
  serve(entry(over));

  const screen = await open();

  await expect.poll(() => offered(screen)).toEqual(names);
});

test.for<[string, Over, string, string, string]>([
  ['saves for later', { status: null }, 'Save for later', 'want', 'Added Lantern Bay to Up next.'],
  ['starts a series', { status: 'want' }, 'Start watching', 'watching', 'Started Lantern Bay.'],
  ['takes a break', {}, 'Taking a break', 'paused', 'Lantern Bay is paused.'],
  ['gives up', {}, 'Gave up', 'dropped', 'Lantern Bay is dropped.'],
  ['picks up', { status: 'paused' }, 'Pick it up again', 'watching', 'Watching Lantern Bay again.'],
])('%s with one press, without a form or a viewing', async ([, over, name, status, said]) => {
  const { sent } = serve(entry(over));
  const screen = await open();

  await button(screen, name).dblClick();

  await expect.element(screen.getByText(said)).toBeVisible();
  expect(sent).toEqual([
    { request: 'PATCH /api/stubs', body: { stubs: [{ titleId: TITLE, status }] } },
  ]);
  await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
});

test('finishing a season is one press, then offers its rating and the next season', async () => {
  const { sent } = serve(entry());
  const screen = await open();

  await button(screen, 'Finished season 2').dblClick();

  await expect.element(screen.getByText('Finished season 2 of Lantern Bay.')).toBeVisible();
  await expect.element(button(screen, 'Finished season 3')).toBeVisible();
  await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
  expect(sent).toEqual([
    {
      request: 'POST /api/viewings/finished-season',
      body: { titleId: TITLE, seasonNumber: 2 },
    },
  ]);

  await screen.getByRole('button', { name: 'Rate season 2' }).click();
  await expect.element(screen.getByRole('dialog').getByRole('radio', { name: '9' })).toBeVisible();
});

test('Undo takes a finished season back, with the offer to rate it', async () => {
  const { sent } = serve(entry());
  const screen = await open();
  await button(screen, 'Finished season 2').click();

  await screen.getByRole('button', { name: 'Undo' }).click();

  await expect.element(button(screen, 'Finished season 2')).toBeVisible();
  await expect
    .element(screen.getByRole('button', { name: 'Rate season 2' }))
    .not.toBeInTheDocument();
  expect(sent[1]).toEqual({ request: 'POST /api/changes/undo', body: { writeId: id(901) } });
});

test('a second press while the first is on its way logs nothing more', async () => {
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  const answered = Response.json({
    isRepeat: false,
    outcome: 'saved',
    writeId: id(901),
    records: [],
  });
  const { sent } = serve(entry(), async () => {
    await held;
    return answered;
  });
  const screen = await open();
  const finish = button(screen, 'Finished season 2');

  await finish.click();
  (finish.element() as HTMLElement).focus();
  await userEvent.keyboard('{Enter}');
  answer();

  await expect.element(screen.getByText('Finished season 2 of Lantern Bay.')).toBeVisible();
  expect(sent).toHaveLength(1);
});

test.for(['missing', 'old'] as const)('with a list that is %s, the form opens', async (list) => {
  const { sent } = serve(entry({ seasonList: list, nextSeason: null }));
  const screen = await open();

  await button(screen, 'Finished a season').click();

  await expect
    .element(screen.getByRole('dialog').getByRole('combobox', { name: 'Season' }))
    .toBeVisible();
  expect(sent).toEqual([]);
});

test.for(['seasons_missing', 'seasons_old', 'not_next_season'])(
  'refused as %s, the form opens instead',
  async (code) => {
    serve(entry(), () => Response.json({ error: { code, message: 'No.' } }, { status: 409 }));
    const screen = await open();

    await button(screen, 'Finished season 2').click();

    await expect
      .element(screen.getByRole('dialog').getByRole('combobox', { name: 'Season' }))
      .toBeVisible();
  },
);

test('a series that is up to date says so on its stub', async () => {
  serve(entry({ nextSeason: null, isUpToDate: true }));

  const screen = await open();

  await expect.element(screen.getByText('Up to date')).toBeVisible();
});

test('after a lost answer that was saved, trying again never finishes the next season', async () => {
  const queryClient = createQueryClient();
  let writes = 0;
  const { sent, state, keys } = serve(entry(), () => {
    writes += 1;
    if (writes > 1) {
      return Response.json({
        isRepeat: true,
        outcome: 'saved',
        writeId: id(901),
        records: [{ entity: 'viewing', record: viewingOf(2) }],
      });
    }
    state.entry = { ...state.entry, viewings: [viewingOf(2)], nextSeason: 3 };
    throw new TypeError('Lost');
  });
  const screen = await open(queryClient);
  await button(screen, 'Finished season 2').click();
  await expect.element(screen.getByRole('alert')).not.toBeEmptyDOMElement();
  // As when the app comes back to the front, and reads what was saved after all.
  await queryClient.invalidateQueries();
  await expect.element(screen.getByRole('button', { name: /Edit the viewing/ })).toBeVisible();

  await button(screen, 'Finished season 2').click();

  await expect.element(button(screen, 'Finished season 3')).toBeVisible();
  expect(sent.map(({ body }) => body['seasonNumber'])).toEqual([2, 2]);
  expect(keys[1]).toBe(keys[0]);
});

test.for<[string, Over, string, string]>([
  ['a break', {}, 'Taking a break', 'Pick it up again'],
  ['giving up', {}, 'Gave up', 'Pick it up again'],
  ['starting', { status: null }, 'Start watching', 'Finished season 2'],
])('after %s, the focus is on the new main action', async ([, over, pressed, main]) => {
  serve(entry(over));
  const screen = await open();

  await button(screen, pressed).click();

  await expect.element(button(screen, main)).toHaveFocus();
});

test('“Rate season 2” opens a sheet headed so, and leaves the focus on the main action', async () => {
  const { state } = serve(entry(), ({ request, body }) => {
    if (request !== 'PATCH /api/viewings') return undefined;
    state.entry = {
      ...state.entry,
      viewings: [{ ...viewingOf(2), rating: body['rating'] as number }],
    };
    return Response.json({ isRepeat: false, outcome: 'saved', writeId: id(902), records: [] });
  });
  const screen = await open();
  await button(screen, 'Finished season 2').click();
  const rate = screen.getByRole('button', { name: 'Rate season 2' });
  const group = actions(screen).element().getBoundingClientRect();
  await expect.element(rate).toBeVisible();
  expect(rate.element().getBoundingClientRect().width).toBeCloseTo(group.width, 0);
  await expect.element(screen.getByText('Season 2 is logged.')).not.toBeInTheDocument();

  await rate.click();
  const dialog = screen.getByRole('dialog', { name: 'Rate season 2' });
  await dialog.getByRole('radio', { name: '9' }).click();
  await dialog.getByRole('button', { name: 'Save changes' }).click();

  await expect.element(dialog).not.toBeInTheDocument();
  await expect.element(rate).not.toBeInTheDocument();
  await expect.element(button(screen, 'Finished season 3')).toHaveFocus();
});

test('after every season, the focus is on the new main action', async () => {
  const start = { ...entry(), unloggedSeasons: [2, 3] };
  const { state } = serve(start, () => {
    state.entry = {
      ...entry({ status: 'watched', nextSeason: null }),
      viewings: [1, 2, 3].map(viewingOf),
    };
    return Response.json({
      isRepeat: false,
      outcome: 'saved',
      writeId: id(903),
      records: [{ entity: 'stub', record: state.entry.stub }],
    });
  });
  const screen = await open();
  await button(screen, 'Log a viewing').click();
  const dialog = screen.getByRole('dialog');
  await dialog.getByRole('combobox', { name: 'Season' }).selectOptions('Every season so far');

  await dialog.getByRole('button', { name: 'Log viewing' }).click();

  await expect.element(dialog).not.toBeInTheDocument();
  await expect.element(button(screen, 'Log a viewing')).toHaveFocus();
});

const toVerdict = (screen: Screen) =>
  screen
    .getByRole('button', { name: /^(Say why|Rate this title|Change rating and note)$/ })
    .elements()
    .map((each) => each.textContent);

test('a title just given up has one way to the verdict', async () => {
  serve(entry());
  const screen = await open();

  await button(screen, 'Gave up').click();

  await expect.element(screen.getByRole('button', { name: 'Say why' })).toBeVisible();
  expect(toVerdict(screen)).toEqual(['Say why']);
});

test('saying why leaves the focus on the main action', async () => {
  const { state } = serve(entry(), ({ request, body }) => {
    const [change] = (body['stubs'] ?? []) as { reasons?: string[] }[];
    if (request !== 'PATCH /api/stubs' || !change?.reasons) return undefined;
    const { stub } = state.entry;
    state.entry = { ...state.entry, stub: stub && { ...stub, ...change } };
    return Response.json({ items: [{ writeId: id(903), records: [] }] });
  });
  const screen = await open();
  await button(screen, 'Gave up').click();
  await screen.getByRole('button', { name: 'Say why' }).click();
  const dialog = screen.getByRole('dialog', { name: 'Your verdict' });
  await dialog.getByText('3', { exact: true }).click();
  await dialog.getByRole('checkbox', { name: 'Too slow' }).click();

  await dialog.getByRole('button', { name: 'Save verdict' }).click();

  await expect.element(dialog).not.toBeInTheDocument();
  await expect.element(button(screen, 'Pick it up again')).toHaveFocus();
});

test.for<[string, object, string[]]>([
  ['nothing said', {}, []],
  ['a rating', { rating: 7 }, ['Change rating and note']],
  ['reasons', { reasons: ['funny'] }, ['Change rating and note']],
  ['a note', { reaction: 'Soon.' }, ['Change rating and note']],
])('a title saved for later, with %s', async ([, said, buttons]) => {
  const start = entry({ status: 'want' });
  serve({ ...start, stub: start.stub && { ...start.stub, ...said } });

  const screen = await open();

  expect(toVerdict(screen)).toEqual(buttons);
});

test('the ticket in the form says that a series is up to date', async () => {
  serve(entry({ nextSeason: null, isUpToDate: true }));
  const screen = await open();

  await button(screen, 'Log a viewing').click();

  await expect.element(screen.getByRole('dialog').getByText('Up to date')).toBeVisible();
});

test('why the form opened stands clear of the buttons', async () => {
  serve(entry(), () =>
    Response.json({ error: { code: 'seasons_old', message: 'No.' } }, { status: 409 }),
  );
  const screen = await open();
  await button(screen, 'Finished season 2').click();
  const dialog = screen.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect.element(dialog).not.toBeInTheDocument();

  const group = actions(screen).element().getBoundingClientRect();
  const note = screen
    .getByText('We can’t tell which season you finished, so pick it here.')
    .element();
  const above = Number.parseFloat(getComputedStyle(note).paddingTop);
  expect(note.getBoundingClientRect().top + above - group.bottom).toBeGreaterThanOrEqual(8);
});

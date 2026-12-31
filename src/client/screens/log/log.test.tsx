import { onlineManager, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import axe from 'axe-core';
import { afterEach, expect, onTestFinished, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { todayIn } from '#domain/day.ts';
import { App } from '../../app.tsx';
import '../../design/global.css.ts';
import { reloadPage } from '../../frame/reload.ts';
import { createAppRouter } from '../../frame/routes.tsx';
import { m } from '../../paraglide/messages.js';
import { createQueryClient } from '../../server/queries.ts';
import { loadLogSheet } from './load-log-sheet.ts';

vi.mock('./load-log-sheet.ts', { spy: true });
vi.mock('../../frame/reload.ts', () => ({ reloadPage: vi.fn() }));

/** The day in the zone the fake instance is set to, worked out as the app is to. */
const today = () => todayIn(ZONE, new Date());

afterEach(async () => {
  await cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.style.fontSize = '';
  await cdp().send('Emulation.setEmulatedMedia', { features: [] });
  window.scrollTo(0, 0);
});

/** Fourteen hours ahead, so that a device's own day is often not this one. */
const ZONE = 'Pacific/Kiritimati';

const id = (end: number) => `01a2a558-f400-7001-8000-${String(end).padStart(12, '0')}`;

type Over = {
  stub?: object;
  unlogged?: number[];
  kind?: 'film' | 'series';
  status?: string | null;
  viewings?: object[];
  seasons?: number[];
};

function entry(end: number, name: string, over: Over = {}) {
  const { kind = 'film', status = 'want', seasons = [], viewings = [] } = over;
  return {
    title: {
      id: id(end),
      kind,
      name,
      originalName: null,
      alternativeNames: [],
      originalLanguage: null,
      year: 2011,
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
            id: id(end + 100),
            titleId: id(end),
            status,
            rating: null,
            reaction: null,
            whereWatched: null,
            colour: null,
            tags: [],
            reasons: [],
            ratedAfterSeason: null,
            version: 3,
            ...over.stub,
          },
    viewings: viewings.map((viewing): object => ({ reasons: [], ...viewing })),
    seasonList: kind === 'series' ? 'known' : null,
    nextSeason: null,
    unloggedSeasons: over.unlogged ?? [],
    isUpToDate: false,
    suggestions: [],
    seasons: seasons.map((number) => ({
      number,
      name: null,
      episodeCount: 6,
      premieredOn: '2013-03-01',
      isNew: false,
      isDue: false,
    })),
    credits: [],
  };
}

type Entry = ReturnType<typeof entry>;

const match = {
  kind: 'film',
  name: 'Saltwater Hours',
  originalName: null,
  year: 1998,
  endYear: null,
  originalLanguage: 'en',
  genres: [],
  externalIds: [{ provider: 'wikidata', externalId: 'Q900002' }],
  records: [{ provider: 'wikidata', externalId: 'Q900002' }],
  source: 'wikidata',
  sourceLicence: 'CC0-1.0',
  credits: [],
  held: null,
};

type Sent = { request: string; key: string | null; body: Record<string, unknown> };

type Server = {
  entries?: Entry[];
  catalogue?: () => Response;
  preferences?: () => Response | Promise<Response>;
  /** What to answer a write with, by its request. A thrown error is a lost connection. */
  write?: (sent: Sent, count: number) => Response | undefined;
};

function serve({ entries = [], catalogue, preferences, write }: Server = {}) {
  const sent: Sent[] = [];
  const searches: string[] = [];
  let writes = 0;
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (path === '/api/auth/session') return Response.json({});
    if (path === '/api/preferences') return preferences?.() ?? Response.json({ timeZone: ZONE });
    if (path === '/api/stubs/search') {
      const words = String(body.text ?? '').toLowerCase();
      const found = entries.filter(
        ({ title, stub }) =>
          stub &&
          title.name.toLowerCase().includes(words) &&
          (!body.statuses || body.statuses.includes(stub.status)),
      );
      const items = found.map(({ title, stub }) => ({
        title,
        stub,
        lastWatchedOn: null,
        lastWatchedPrecision: 'unknown',
      }));
      return Response.json({ items, next: null });
    }
    if (path === '/api/catalogue/search') {
      searches.push(body.text);
      return catalogue?.() ?? Response.json({ matches: [], failures: [] });
    }
    if (method === 'GET') {
      const found = entries.find(({ title }) => path === `/api/titles/${title.id}`);
      return found
        ? Response.json(found)
        : Response.json({ error: { code: 'title_not_found', message: 'No.' } }, { status: 404 });
    }
    writes += 1;
    const request = `${method} ${path}`;
    const one = { request, key: new Headers(init?.headers).get('Idempotency-Key'), body };
    sent.push(one);
    const answer = write?.(one, writes);
    if (answer) return answer;
    return Response.json(replyTo(request, body, writes, entries));
  });
  return { sent, searches };
}

/** As the server answers a write that it has made. */
function replyTo(
  request: string,
  body: Record<string, never>,
  count: number,
  entries: Entry[],
): object {
  const writeId = id(900 + count);
  const saved = { outcome: 'saved', notSaved: [], wasUndone: false, writeId };
  const stubOf = (titleId: string, status: string) => ({
    entity: 'stub',
    record: {
      ...entries.find(({ title }) => title.id === titleId)?.stub,
      id: id(500),
      titleId,
      status,
      rating: null,
      colour: 2,
      version: 4,
    },
  });
  if (request === 'POST /api/titles' || request === 'POST /api/titles/from-catalogues') {
    const made = entry(50, 'Made', { status: null }).title;
    return { isRepeat: false, ...saved, records: [{ entity: 'title', record: made }] };
  }
  if (request === 'POST /api/viewings') {
    const [viewing] = body['viewings'] as unknown as { titleId: string }[];
    return {
      isRepeat: false,
      items: [
        {
          ok: true,
          ...saved,
          records: [
            { entity: 'viewing', record: { id: id(300) } },
            stubOf(viewing?.titleId ?? '', 'watched'),
          ],
        },
      ],
    };
  }
  if (request === 'PATCH /api/stubs') {
    return {
      isRepeat: false,
      items: [{ ok: true, ...saved, records: [stubOf(id(50), 'want')] }],
    };
  }
  return { isRepeat: false, ...saved, records: [stubOf(id(1), 'watched')] };
}

async function open(address = '/add') {
  const history = createMemoryHistory({ initialEntries: [address] });
  const router = createAppRouter({ history });
  const queryClient = createQueryClient();
  const screen = await render(<App router={router} queryClient={queryClient} />);
  if (address === '/add') {
    // Typed any sooner, the first letters would go nowhere.
    await expect.element(screen.getByRole('textbox', { name: 'Title' })).toHaveFocus();
  }
  return { screen, history, queryClient };
}

const phone = () => page.viewport(430, 900);

const lamp = () => entry(1, 'The Lamp Room');
const bay = () =>
  entry(2, 'Lantern Bay', {
    kind: 'series',
    status: 'watching',
    seasons: [1, 2, 3],
    viewings: [
      {
        id: id(301),
        createdAt: '2026-01-01T00:00:00.000Z',
        seasonNumber: 1,
        completed: true,
        rating: 7,
        reaction: 'Slow start.',
        watchedOn: '2025-03-01',
        datePrecision: 'month',
      },
    ],
  });

test('the Add tab opens the form, with the focus in the title', async () => {
  await phone();
  serve();

  const { screen } = await open('/');
  await screen.getByRole('link', { name: 'Add' }).click();

  const dialog = screen.getByRole('dialog', { name: 'Add a title' });
  await expect.element(dialog).toBeVisible();
  await expect.element(dialog.getByRole('textbox', { name: 'Title' })).toHaveFocus();
});

test('logs a film from the library in a few presses, and says so with Undo', async () => {
  await phone();
  const { sent } = serve({ entries: [lamp()] });
  const { screen } = await open();
  const dialog = screen.getByRole('dialog');

  await userEvent.keyboard('lam');
  await dialog.getByRole('button', { name: 'The Lamp Room' }).click();
  await dialog.getByRole('button', { name: 'Log viewing' }).click();

  await expect.element(dialog).not.toBeInTheDocument();
  expect(sent).toEqual([
    {
      request: 'POST /api/viewings',
      key: expect.any(String),
      body: {
        viewings: [{ titleId: id(1), watchedOn: today(), datePrecision: 'day' }],
      },
    },
  ]);
  await expect.element(screen.getByText('Logged a viewing of The Lamp Room.')).toBeVisible();
  const stub = screen.getByRole('region', { name: 'Just saved' }).getByRole('article');
  await expect.element(stub).toHaveAttribute('data-torn');

  await screen.getByRole('button', { name: 'Undo' }).click();
  await expect.element(screen.getByText('Undone')).toBeVisible();
  expect(sent[1]).toMatchObject({
    request: 'POST /api/changes/undo',
    body: { writeId: id(901) },
  });
});

test('logs the next season of a series, with a rating, words and another day', async () => {
  await phone();
  const { sent } = serve({ entries: [bay()] });
  const { screen } = await open();
  const dialog = screen.getByRole('dialog');

  await userEvent.keyboard('bay');
  await dialog.getByRole('button', { name: 'Lantern Bay' }).click();
  await expect.element(dialog.getByRole('combobox', { name: 'Season' })).toHaveValue('2');
  await dialog.getByRole('radio', { name: '9' }).click();
  await dialog.getByRole('button', { name: 'Add a note' }).click();
  await expect.element(dialog.getByRole('textbox', { name: 'What you thought' })).toHaveFocus();
  await dialog.getByRole('textbox', { name: 'What you thought' }).fill('The sea, again.');
  await dialog.getByRole('radio', { name: 'Don’t remember' }).click();
  await dialog.getByRole('button', { name: 'Log viewing' }).click();

  await expect.element(dialog).not.toBeInTheDocument();
  expect(sent[0]?.body).toEqual({
    viewings: [
      {
        titleId: id(2),
        seasonNumber: 2,
        watchedOn: null,
        datePrecision: 'unknown',
        rating: 9,
        reaction: 'The sea, again.',
      },
    ],
  });
});

test('adds a title of a catalogue, then logs it, and undoes both, newest first', async () => {
  await phone();
  const { sent } = serve({
    catalogue: () => Response.json({ matches: [match], failures: [] }),
  });
  const { screen } = await open();
  const dialog = screen.getByRole('dialog');

  await userEvent.keyboard('salt');
  await dialog.getByRole('button', { name: /Saltwater Hours/ }).click();
  await dialog.getByRole('button', { name: 'I’ve seen it' }).click();
  await dialog.getByRole('button', { name: 'Log viewing' }).click();
  await screen.getByRole('button', { name: 'Undo' }).click();
  await expect.element(screen.getByText('Undone')).toBeVisible();

  expect(sent.map(({ request }) => request)).toEqual([
    'POST /api/titles/from-catalogues',
    'POST /api/viewings',
    'POST /api/changes/undo',
    'POST /api/changes/undo',
  ]);
  expect(sent[0]?.body).toEqual({ kind: 'film', records: match.records });
  expect(sent.slice(2).map(({ body }) => body)).toEqual([
    { writeId: id(902) },
    { writeId: id(901) },
  ]);
});

test('"Try again" under the search keeps the focus until it has worked', async () => {
  await phone();
  const down = () => Response.json({ error: { code: 'internal' } }, { status: 500 });
  const held: ((response: Response) => void)[] = [];
  let isHeld = false;
  serve({
    catalogue: () =>
      // Typed as what is answered at once, and awaited all the same.
      (isHeld ? new Promise<Response>((resolve) => held.push(resolve)) : down()) as Response,
  });
  const { screen } = await open();
  const dialog = screen.getByRole('dialog');
  const again = dialog.getByRole('button', { name: 'Try again' });
  await userEvent.keyboard('Tide Table');
  await expect.element(again).toBeVisible();
  isHeld = true;

  await again.click();

  await expect.element(again).toHaveAttribute('aria-busy', 'true');
  await expect.element(again).toHaveFocus();
  for (const answer of held.splice(0)) answer(down());
  await expect.element(again).not.toHaveAttribute('aria-busy');
  await expect.element(again).toHaveFocus();

  await again.click();
  await expect.element(again).toHaveAttribute('aria-busy', 'true');
  for (const answer of held.splice(0)) answer(Response.json({ matches: [match], failures: [] }));

  await expect.element(again).not.toBeInTheDocument();
  await expect.element(dialog.getByRole('textbox', { name: 'Title' })).toHaveFocus();
});

test('with the catalogues down, a title is added by hand without leaving the form', async () => {
  await phone();
  const { sent } = serve({
    catalogue: () =>
      Response.json({ matches: [], failures: [{ provider: 'tvmaze', reason: 'unavailable' }] }),
  });
  const { screen } = await open();
  const dialog = screen.getByRole('dialog');

  await userEvent.keyboard('Tide Table');
  await expect.element(dialog.getByText(/could not be reached/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Add “Tide Table” by hand' }).click();
  await dialog.getByRole('button', { name: 'I’ve seen it' }).click();
  await expect.element(dialog.getByRole('textbox', { name: 'Name' })).toHaveValue('Tide Table');
  await dialog.getByRole('radio', { name: 'Series' }).click();
  await dialog.getByRole('textbox', { name: /Year/ }).fill('20');
  await dialog.getByRole('button', { name: 'Log viewing' }).click();
  await expect.element(dialog.getByText(/four digits/)).toBeVisible();
  expect(sent).toEqual([]);
  await dialog.getByRole('textbox', { name: /Year/ }).fill('2019');
  await dialog.getByRole('button', { name: 'Log viewing' }).click();

  await expect.element(dialog).not.toBeInTheDocument();
  expect(sent.map(({ body }) => body)).toEqual([
    { kind: 'series', name: 'Tide Table', year: 2019 },
    {
      viewings: [
        {
          titleId: id(50),
          seasonNumber: 1,
          watchedOn: today(),
          datePrecision: 'day',
        },
      ],
    },
  ]);
});

test('a title can be put on Up next, not watched yet', async () => {
  await phone();
  const { sent } = serve();
  const { screen } = await open();
  const dialog = screen.getByRole('dialog');

  await userEvent.keyboard('Tide Table');
  await dialog.getByRole('button', { name: /by hand/ }).click();
  await expect.element(dialog.getByRole('radiogroup', { name: 'Rating' })).not.toBeInTheDocument();
  await expect
    .element(dialog.getByRole('button', { name: 'Start watching' }))
    .not.toBeInTheDocument();
  await dialog.getByRole('button', { name: 'Save for later' }).click();

  await expect
    .element(
      screen
        .getByText('Added Made to Up next.')
        .or(screen.getByText('Added Tide Table to Up next.')),
    )
    .toBeVisible();
  expect(sent[1]?.body).toEqual({ stubs: [{ titleId: id(50), status: 'want' }] });
});

test('a lost connection keeps what was typed, and trying again does not add or log twice', async () => {
  await phone();
  const { sent } = serve({
    write: (_, count) => {
      if (count === 2) throw new TypeError('offline');
      return undefined;
    },
  });
  const { screen } = await open();
  const dialog = screen.getByRole('dialog');
  await userEvent.keyboard('Tide Table');
  await dialog.getByRole('button', { name: /by hand/ }).click();
  await dialog.getByRole('button', { name: 'I’ve seen it' }).click();
  await dialog.getByRole('button', { name: 'Add a note' }).click();
  await dialog.getByRole('textbox', { name: 'What you thought' }).fill('Good.');

  await dialog.getByRole('button', { name: 'Log viewing' }).click();
  await expect.element(dialog.getByRole('alert')).toMatchTextContent(/could not be reached/);
  await expect
    .element(dialog.getByRole('textbox', { name: 'What you thought' }))
    .toHaveValue('Good.');
  await dialog.getByRole('button', { name: 'Log viewing' }).click();

  await expect.element(dialog).not.toBeInTheDocument();
  expect(sent.map(({ request }) => request)).toEqual([
    'POST /api/titles',
    'POST /api/viewings',
    'POST /api/viewings',
  ]);
  expect(sent[2]?.key).toBe(sent[1]?.key);
});

test('a title that the library has by name is offered, or added as a different one', async () => {
  await phone();
  const there = entry(7, 'Tide Table', { status: null });
  const { sent } = serve({
    write: (one) =>
      one.request === 'POST /api/titles' && !one.body['isDifferent']
        ? Response.json(
            {
              error: {
                code: 'title_exists',
                message: 'No.',
                current: [{ entity: 'title', record: there.title }],
              },
            },
            { status: 409 },
          )
        : undefined,
  });
  const { screen } = await open();
  const dialog = screen.getByRole('dialog');
  await userEvent.keyboard('Tide Table');
  await dialog.getByRole('button', { name: /by hand/ }).click();
  await dialog.getByRole('button', { name: 'I’ve seen it' }).click();
  await dialog.getByRole('button', { name: 'Log viewing' }).click();

  await dialog.getByRole('button', { name: 'It is a different one' }).click();

  await expect.element(dialog).not.toBeInTheDocument();
  expect(sent[1]?.body).toMatchObject({ name: 'Tide Table', isDifferent: true });
});

test('the question on closing stands clear of what was found', async () => {
  await page.viewport(430, 700);
  serve({
    entries: Array.from({ length: 12 }, (_, place) => entry(place + 1, `Lamp ${place + 1}`)),
  });
  const { screen } = await open();
  const dialog = screen.getByRole('dialog');
  await userEvent.keyboard('Lamp');
  await expect.element(dialog.getByRole('button', { name: /^Lamp/ }).first()).toBeInTheDocument();

  await dialog.getByRole('button', { name: 'Close' }).click();

  const question = dialog.getByText('Close without saving what you typed?');
  await expect.element(question).toBeVisible();
  const found = dialog.getByRole('textbox', { name: 'Title' }).element().closest('form')
    ?.firstElementChild as Element;
  const { top } = question.element().getBoundingClientRect();
  expect(found.scrollHeight).toBeGreaterThan(found.clientHeight);
  expect(found.getBoundingClientRect().bottom).toBeLessThanOrEqual(top);
});

test('closing with something typed asks once, in the sheet, and Back does the same', async () => {
  await phone();
  serve();
  const { screen, history } = await open();
  const dialog = screen.getByRole('dialog');
  await userEvent.keyboard('Tide');

  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect.element(dialog.getByText('Close without saving what you typed?')).toBeVisible();
  await dialog.getByRole('button', { name: 'Keep editing' }).click();
  await expect.element(dialog.getByRole('textbox', { name: 'Title' })).toHaveValue('Tide');

  history.back();
  await expect.element(dialog.getByText('Close without saving what you typed?')).toBeVisible();
  history.back();
  await expect.element(dialog).not.toBeInTheDocument();
});

test('Back closes a form with nothing typed, and focus goes to what opens it again', async () => {
  await phone();
  serve();
  const { screen, history } = await open();
  await expect.element(screen.getByRole('dialog')).toBeVisible();

  history.back();

  await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
  await expect.element(screen.getByRole('button', { name: 'Add a title' })).toHaveFocus();
});

test('from a title’s page the form is filled in, and the stub tears once it is saved', async () => {
  await phone();
  const lantern = lamp();
  serve({
    entries: [lantern],
    write: () => {
      if (lantern.stub) lantern.stub = { ...lantern.stub, status: 'watched' };
      return undefined;
    },
  });
  const { screen } = await open(`/titles/${id(1)}`);
  const button = screen.getByRole('button', { name: /^Watched it/ });
  const stub = screen.getByRole('article').first();
  await expect.element(stub).not.toHaveAttribute('data-torn');

  await button.click();
  const dialog = screen.getByRole('dialog', { name: 'Log a viewing' });
  await expect.element(dialog.getByRole('heading', { name: 'The Lamp Room' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Log viewing' }).click();

  await expect.element(dialog).not.toBeInTheDocument();
  await expect.element(stub).toHaveAttribute('data-torn');
  await expect.element(button).toHaveFocus();
});

test('offline, a press on Log waits for nothing, and nothing is sent later', async () => {
  await phone();
  const { sent } = serve({ entries: [lamp()] });
  const { screen } = await open(`/titles/${id(1)}`);
  const button = screen.getByRole('button', { name: /^Watched it/ });
  await expect.element(button).toBeVisible();
  // Before the sheet is opened, which is what first asks for the preferences.
  const offline = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  dispatchEvent(new Event('offline'));
  onTestFinished(() => onlineManager.setOnline(true));
  await button.click();
  const dialog = screen.getByRole('dialog', { name: 'Log a viewing' });

  await dialog.getByRole('button', { name: 'Log viewing' }).click();

  await expect.element(dialog.getByText(m.failure_offline())).toBeVisible();
  offline.mockRestore();
  dispatchEvent(new Event('online'));
  await new Promise((resolve) => setTimeout(resolve, 1500));
  expect(sent).toEqual([]);
});

test('a viewing is corrected in the same form, sending only what changed', async () => {
  await phone();
  const { sent } = serve({ entries: [bay()] });
  const { screen } = await open(`/titles/${id(2)}`);

  await screen.getByRole('button', { name: /Edit the viewing of March 2025/ }).click();
  const dialog = screen.getByRole('dialog', { name: 'Correct this viewing' });
  await expect.element(dialog.getByRole('radio', { name: 'March 2025' })).toBeChecked();
  await expect.element(dialog.getByRole('radio', { name: '7' })).toBeChecked();
  await dialog.getByRole('radio', { name: '8' }).click();
  await dialog.getByRole('button', { name: 'Save changes' }).click();

  await expect.element(dialog).not.toBeInTheDocument();
  expect(sent).toMatchObject([
    {
      request: 'PATCH /api/viewings',
      body: { viewingId: id(301), seen: { id: id(102), version: 3 }, rating: 8 },
    },
  ]);
  expect(Object.keys(sent[0]?.body ?? {}).sort()).toEqual(['rating', 'seen', 'viewingId']);
});

test('a viewing is deleted without a question, with Undo', async () => {
  await phone();
  const lantern = bay();
  const { sent } = serve({
    entries: [lantern],
    write: (one) => {
      if (one.request === 'DELETE /api/viewings') lantern.viewings = [];
      return undefined;
    },
  });
  const { screen } = await open(`/titles/${id(2)}`);

  await screen.getByRole('button', { name: /Edit the viewing/ }).click();
  await screen.getByRole('button', { name: 'Delete viewing' }).click();

  await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
  await expect.element(screen.getByText('Deleted a viewing of Lantern Bay.')).toBeVisible();
  await expect.element(screen.getByRole('button', { name: 'Undo' })).toBeVisible();
  await expect.element(screen.getByRole('heading', { level: 1 })).toHaveFocus();
  expect(sent[0]?.request).toBe('DELETE /api/viewings');
});

test('the whole of it can be done by keyboard', async () => {
  await phone();
  const { sent } = serve({ entries: [lamp()] });
  const { screen } = await open();
  // Enter takes the first of the library's own.
  await userEvent.keyboard('lamp');
  await expect.element(screen.getByRole('button', { name: 'The Lamp Room' })).toBeVisible();
  await userEvent.keyboard('{Enter}');
  await expect.element(screen.getByRole('radio', { name: '1', exact: true })).toHaveFocus();
  await userEvent.keyboard(' {ArrowRight}{ArrowRight}');
  // Past "No rating" and the five complaints that a 3 offers, to the note.
  for (let press = 0; press < 7; press += 1) await userEvent.tab();
  await userEvent.keyboard('{Enter}');
  await userEvent.keyboard('Fine.');
  await userEvent.tab();
  await userEvent.keyboard('{ArrowRight}{Enter}');

  await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
  expect(sent[0]?.body).toMatchObject({ viewings: [{ rating: 3, reaction: 'Fine.' }] });
});

test.for(['light', 'dark'])('has no accessibility violations in the %s theme', async (theme) => {
  await phone();
  document.documentElement.setAttribute('data-theme', theme);
  serve({
    entries: [bay()],
    catalogue: () => Response.json({ matches: [match], failures: [] }),
  });
  const { screen } = await open();
  const dialog = screen.getByRole('dialog');
  const clean = async () => expect((await axe.run(document.body)).violations).toEqual([]);

  await userEvent.keyboard('bay');
  await expect.element(dialog.getByRole('button', { name: /Saltwater/ })).toBeVisible();
  await clean();
  await dialog.getByRole('button', { name: 'Lantern Bay' }).click();
  await dialog.getByRole('radio', { name: 'Pick a date' }).click();
  await clean();
  await dialog.getByRole('button', { name: 'Choose another title' }).click();
  await dialog.getByRole('button', { name: /by hand/ }).click();
  await dialog.getByRole('button', { name: 'I’ve seen it' }).click();
  await clean();
  await dialog.getByRole('button', { name: 'Log viewing' }).click();
  await clean();
});

test.for([
  ['a phone of 320 pixels', 320, ''],
  ['text at 200%', 320, '200%'],
])('the form fits %s', async ([, width, size]) => {
  await page.viewport(Number(width), 640);
  document.documentElement.style.fontSize = String(size);
  serve({
    entries: [bay()],
    catalogue: () => Response.json({ matches: [match], failures: [] }),
  });
  const { screen } = await open();
  const dialog = screen.getByRole('dialog');
  const fits = () => {
    const sheet = dialog.element();
    expect(sheet.scrollWidth).toBeLessThanOrEqual(sheet.clientWidth);
    for (const control of sheet.querySelectorAll('button, select, textarea')) {
      if (!control.checkVisibility()) continue;
      expect(control.getBoundingClientRect().height).toBeGreaterThanOrEqual(43.9);
    }
  };

  await userEvent.keyboard('bay');
  await expect.element(dialog.getByRole('button', { name: /Saltwater/ })).toBeVisible();
  fits();
  await dialog.getByRole('button', { name: 'Lantern Bay' }).click();
  await dialog.getByRole('radio', { name: '5' }).click();
  fits();
});

test('pressing the Add tab again opens the form again', async () => {
  await phone();
  serve();
  const { screen } = await open();
  await screen.getByRole('button', { name: 'Close' }).click();
  await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();

  await screen.getByRole('navigation').getByRole('link', { name: 'Add' }).click();

  await expect.element(screen.getByRole('dialog', { name: 'Add a title' })).toBeVisible();
});

test.for([
  ['no-preference', false],
  ['reduce', true],
])('with motion set to %s, the tear is %s an instant change', async ([motion, isInstant]) => {
  await phone();
  await cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: String(motion) }],
  });
  serve({ entries: [lamp()] });
  const { screen } = await open();
  await userEvent.keyboard('lamp');
  await screen.getByRole('button', { name: 'The Lamp Room' }).click();
  await screen.getByRole('button', { name: 'Log viewing' }).click();

  const stub = screen.getByRole('region', { name: 'Just saved' }).getByRole('article');
  await expect.element(stub).toHaveAttribute('data-torn');
  const end = stub.element().querySelector('article > [aria-hidden]') as Element;
  expect(getComputedStyle(end).transitionProperty === 'none').toBe(isInstant);
});

/** As the server says no, having saved nothing. */
const refusal = () =>
  Response.json({ error: { code: 'season_needed', message: 'No.' } }, { status: 422 });

const bodies = (sent: Sent[]) => sent.map(({ body }) => body);

test('a retry sends the same season and day, whatever has changed since', async () => {
  await phone();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime('2026-03-01T09:59:00Z');
  const series = bay();
  const { sent } = serve({
    entries: [series],
    write: (_, count) => {
      if (count > 1) return undefined;
      // It was saved, and the answer was lost.
      const [first] = series.viewings as { id: string; seasonNumber: number }[];
      series.viewings = [...series.viewings, { ...first, id: id(302), seasonNumber: 2 }];
      throw new TypeError('offline');
    },
  });
  const { screen, queryClient } = await open();
  const dialog = screen.getByRole('dialog');
  await userEvent.keyboard('bay');
  await dialog.getByRole('button', { name: 'Lantern Bay' }).click();
  await dialog.getByRole('button', { name: 'Log viewing' }).click();
  await expect.element(dialog.getByRole('alert')).toMatchTextContent(/could not be reached/);
  // Past midnight where the instance is, and with the library read again.
  vi.setSystemTime('2026-03-01T10:01:00Z');
  await queryClient.invalidateQueries();
  await expect.element(dialog.getByRole('combobox', { name: 'Season' })).toHaveValue('2');

  await dialog.getByRole('button', { name: 'Log viewing' }).click();

  await expect.element(dialog).not.toBeInTheDocument();
  expect(sent[1]).toEqual(sent[0]);
});

test('choosing another title leaves nothing of the last one behind', async () => {
  await phone();
  const { sent } = serve({
    entries: [bay()],
    write: (_, count) => {
      if (count === 2) return refusal();
      return undefined;
    },
  });
  const { screen } = await open();
  const dialog = screen.getByRole('dialog');
  await userEvent.keyboard('Tide Table');
  await dialog.getByRole('button', { name: /by hand/ }).click();
  await dialog.getByRole('button', { name: 'I’ve seen it' }).click();
  await dialog.getByRole('button', { name: 'Log viewing' }).click();
  await expect.element(dialog.getByRole('alert')).not.toHaveTextContent('');

  await dialog.getByRole('button', { name: 'Choose another title' }).click();
  await expect.element(dialog.getByRole('alert')).toHaveTextContent('');
  await dialog.getByRole('textbox', { name: 'Title' }).fill('bay');
  await dialog.getByRole('button', { name: 'Lantern Bay' }).click();
  await expect.element(dialog.getByRole('combobox', { name: 'Season' })).toHaveValue('2');
  await dialog.getByRole('button', { name: 'Log viewing' }).click();
  await screen.getByRole('button', { name: 'Undo' }).click();
  await expect.element(screen.getByText('Undone')).toBeVisible();

  // The title that was added for nothing is taken back, and Undo is only about the second.
  expect(sent.slice(2).map(({ request }) => request)).toEqual([
    'POST /api/changes/undo',
    'POST /api/viewings',
    'POST /api/changes/undo',
  ]);
  expect(sent[2]?.body).toEqual({ writeId: id(901) });
  expect(sent[3]?.body).toMatchObject({ viewings: [{ titleId: id(2), seasonNumber: 2 }] });
  expect(sent[4]?.body).toEqual({ writeId: id(904) });
});

test('a title added before the viewing failed is told of, and taken back on discard', async () => {
  await phone();
  const { sent } = serve({
    write: (_, count) => {
      if (count === 2) return refusal();
      return undefined;
    },
  });
  const { screen } = await open();
  const dialog = screen.getByRole('dialog');
  await userEvent.keyboard('Tide Table');
  await dialog.getByRole('button', { name: /by hand/ }).click();
  await dialog.getByRole('button', { name: 'I’ve seen it' }).click();

  await dialog.getByRole('button', { name: 'Log viewing' }).click();

  await expect.element(dialog.getByText('Tide Table was added to your library.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await dialog.getByRole('button', { name: 'Close without saving' }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  await expect.poll(() => bodies(sent).at(-1)).toEqual({ writeId: id(901) });
});

test('what was seen is what the form was opened with, and a conflict keeps what was typed', async () => {
  await phone();
  const series = bay();
  const { sent } = serve({
    entries: [series],
    write: (_, count) => {
      if (count > 1) return undefined;
      return Response.json(
        { error: { code: 'conflict', message: 'No.', current: [] } },
        { status: 409 },
      );
    },
  });
  const { screen, queryClient } = await open(`/titles/${id(2)}`);
  await screen.getByRole('button', { name: /Edit the viewing of March 2025/ }).click();
  const dialog = screen.getByRole('dialog');
  await dialog.getByRole('textbox', { name: 'What you thought' }).fill('Better than that.');
  // Changed elsewhere while the form was open.
  series.stub = series.stub && { ...series.stub, version: 4 };
  series.viewings = series.viewings.map((viewing) => ({ ...viewing, rating: 2 }));
  await queryClient.invalidateQueries();

  await dialog.getByRole('button', { name: 'Save changes' }).click();

  // Sent once it is noted on the device.
  await expect.poll(() => sent[0]?.body).toMatchObject({ seen: { version: 3 } });
  await expect.element(dialog.getByRole('alert')).toMatchTextContent(/library has changed/);
  await expect
    .element(dialog.getByRole('textbox', { name: 'What you thought' }))
    .toHaveValue('Better than that.');
  await expect.element(dialog.getByRole('radio', { name: '2', exact: true })).toBeChecked();
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(sent[1]?.body).toEqual({
    viewingId: id(301),
    seen: { id: id(102), version: 4 },
    reaction: 'Better than that.',
  });
});

test('a delete after a change elsewhere is sent with what the form saw', async () => {
  await phone();
  const series = bay();
  const { sent } = serve({ entries: [series] });
  const { screen, queryClient } = await open(`/titles/${id(2)}`);
  await screen.getByRole('button', { name: /Edit the viewing/ }).click();
  await expect.element(screen.getByRole('button', { name: 'Delete viewing' })).toBeVisible();
  series.stub = series.stub && { ...series.stub, version: 4 };
  await queryClient.invalidateQueries();

  await screen.getByRole('button', { name: 'Delete viewing' }).click();

  await expect.poll(() => sent[0]?.body).toMatchObject({ seen: { version: 3 } });
});

test.for([
  ['Today', '2026-03-02'],
  ['Yesterday', '2026-03-01'],
])('%s is a day in the time zone of the instance', async ([choice, day]) => {
  await phone();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime('2026-03-01T12:00:00Z');
  const { sent } = serve({ entries: [lamp()] });
  const { screen } = await open();
  const dialog = screen.getByRole('dialog');
  await userEvent.keyboard('lamp');
  await dialog.getByRole('button', { name: 'The Lamp Room' }).click();
  await dialog.getByRole('radio', { name: String(choice) }).click();

  await dialog.getByRole('button', { name: 'Log viewing' }).click();

  await expect
    .poll(() => sent[0]?.body)
    .toEqual({
      viewings: [{ titleId: id(1), watchedOn: day, datePrecision: 'day' }],
    });
});

test.for([
  ['a phone', 430, 932],
  ['a wide screen', 1440, 900],
])('the ratings are big enough to press on %s', async ([, width, height]) => {
  await page.viewport(Number(width), Number(height));
  serve({ entries: [lamp()] });
  const { screen } = await open();
  await userEvent.keyboard('lamp');
  await screen.getByRole('button', { name: 'The Lamp Room' }).click();

  for (const radio of screen.getByRole('radio', { name: /^\d+$/ }).elements()) {
    const { width: across, height: down } = (
      radio.parentElement as Element
    ).getBoundingClientRect();
    expect(across).toBeGreaterThanOrEqual(43.9);
    expect(down).toBeGreaterThanOrEqual(43.9);
  }
});

/** Whether the bar with Save lies over an element. */
function isCovered(element: Element) {
  const save = document.querySelector('[role="dialog"] button[type="submit"]') as Element;
  return element.getBoundingClientRect().bottom > save.getBoundingClientRect().top;
}

test.for([
  ['932 pixels high', 932],
  ['560 pixels high', 560],
])('the bar with Save covers no field on a phone %s', async ([, height]) => {
  await page.viewport(430, Number(height));
  serve({ entries: [bay()] });
  const { screen } = await open();
  const dialog = screen.getByRole('dialog');
  await userEvent.keyboard('bay');
  await dialog.getByRole('button', { name: 'Lantern Bay' }).click();
  await dialog.getByRole('button', { name: 'Add a note' }).click();
  const note = dialog.getByRole('textbox', { name: 'What you thought' });
  await note.click();
  await userEvent.keyboard('A line.{Enter}'.repeat(12));
  await userEvent.keyboard('The last.');
  await expect.poll(() => isCovered(note.element())).toBe(false);

  await dialog.getByRole('radio', { name: 'Pick a date' }).click();
  await dialog.getByRole('button', { name: 'Log viewing' }).click();

  const error = dialog.getByText(/Choose a day that has come/);
  await expect.element(error).toBeVisible();
  await expect.poll(() => isCovered(error.element())).toBe(false);
  // And it is where it can be seen.
  await expect.element(error).toBeInViewport();
});

test('after Undo, what was just saved is no longer shown', async () => {
  await phone();
  serve({ entries: [lamp()] });
  const { screen } = await open();
  await userEvent.keyboard('lamp');
  await screen.getByRole('button', { name: 'The Lamp Room' }).click();
  await screen.getByRole('button', { name: 'Log viewing' }).click();
  const card = screen.getByRole('region', { name: 'Just saved' });
  await expect.element(card).toBeVisible();

  await screen.getByRole('button', { name: 'Undo' }).click();

  await expect.element(card).not.toBeInTheDocument();
});

test.for([
  ['is corrected with it, and said', 8, 'Its rating is now 9 out of 10.'],
  ['was the owner’s own, and is not spoken of', 4, ''],
])('the rating of a film %s', async ([, rating, said]) => {
  await phone();
  const lantern = entry(1, 'The Lamp Room', {
    status: 'watched',
    viewings: [
      {
        id: id(301),
        createdAt: '2026-01-01T00:00:00.000Z',
        seasonNumber: null,
        completed: true,
        rating: 8,
        reaction: null,
        watchedOn: '2025-03-01',
        datePrecision: 'day',
      },
    ],
  });
  lantern.stub = lantern.stub && { ...lantern.stub, rating: Number(rating) as never };
  serve({
    entries: [lantern],
    write: (one) =>
      Response.json({
        isRepeat: false,
        outcome: 'saved',
        writeId: id(901),
        records: [
          {
            entity: 'stub',
            record: { ...lantern.stub, rating: rating === 8 ? one.body['rating'] : rating },
          },
        ],
      }),
  });
  const { screen } = await open(`/titles/${id(1)}`);
  await screen.getByRole('button', { name: /Edit the viewing/ }).click();
  await screen.getByRole('radio', { name: '9' }).click();

  await screen.getByRole('button', { name: 'Save changes' }).click();

  await expect
    .element(screen.getByRole('status').filter({ hasText: 'Saved the changes' }))
    .toHaveTextContent(`Saved the changes to a viewing of The Lamp Room.${said ? ` ${said}` : ''}`);
});

test('opening a viewing puts the focus on the first field as it is, and keeping on returns it', async () => {
  await phone();
  serve({
    entries: [
      entry(1, 'The Lamp Room', {
        status: 'watched',
        viewings: [{ ...bay().viewings[0], seasonNumber: null }],
      }),
    ],
  });
  const { screen } = await open(`/titles/${id(1)}`);
  await screen.getByRole('button', { name: /Edit the viewing/ }).click();
  const dialog = screen.getByRole('dialog');
  await expect.element(dialog.getByRole('radio', { name: '7' })).toHaveFocus();

  const note = dialog.getByRole('textbox', { name: 'What you thought' });
  await note.fill('Changed.');
  await dialog.getByRole('button', { name: 'Close' }).click();
  await dialog.getByRole('button', { name: 'Keep editing' }).click();

  await expect.element(note).toHaveFocus();
});

test('focus that was moved while the form was on its way stays where it was put', async () => {
  await phone();
  const zone = Promise.withResolvers<Response>();
  serve({ entries: [bay()], preferences: () => zone.promise });
  const { screen } = await open(`/titles/${id(2)}`);
  await screen.getByRole('button', { name: /Edit the viewing/ }).click();
  const dialog = screen.getByRole('dialog', { name: 'Correct this viewing' });
  await expect.element(dialog.getByRole('status')).toHaveTextContent('Loading.');

  await userEvent.tab();
  const close = dialog.getByRole('button', { name: 'Close' });
  await expect.element(close).toHaveFocus();
  zone.resolve(Response.json({ timeZone: ZONE }));

  await expect.element(dialog.getByRole('button', { name: 'Save changes' })).toBeVisible();
  await expect.element(close).toHaveFocus();
});

test('a Tab that comes before the sheet has taken the focus counts as moving', async () => {
  await phone();
  const zone = Promise.withResolvers<Response>();
  serve({ entries: [bay()], preferences: () => zone.promise });
  const { screen } = await open(`/titles/${id(2)}`);
  const opener = screen.getByRole('button', { name: /Edit the viewing/ });
  await expect.element(opener).toBeVisible();
  // A sheet takes the focus a frame after it opens, which on a busy device can be late.
  const frames: FrameRequestCallback[] = [];
  const held = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) => {
    frames.push(frame);
    return 0;
  });
  await opener.click();
  const dialog = screen.getByRole('dialog', { name: 'Correct this viewing' });
  await expect.element(dialog.getByRole('status')).toHaveTextContent('Loading.');

  await userEvent.tab();
  held.mockRestore();
  for (const frame of frames.splice(0)) requestAnimationFrame(frame);
  const close = dialog.getByRole('button', { name: 'Close' });
  await expect.element(close).toHaveFocus();
  zone.resolve(Response.json({ timeZone: ZONE }));

  await expect.element(dialog.getByRole('button', { name: 'Save changes' })).toBeVisible();
  await expect.element(close).toHaveFocus();
});

test('what takes the focus after a wait is in sight with large text', async () => {
  await page.viewport(320, 640);
  document.documentElement.style.fontSize = '200%';
  const zone = Promise.withResolvers<Response>();
  const viewing = bay().viewings[0];
  serve({
    entries: [
      entry(1, 'The Lamp Room at the End of the Northern Harbour', {
        status: 'watched',
        viewings: [{ ...viewing, seasonNumber: null }] as never,
      }),
    ],
    preferences: () => zone.promise,
  });
  const { screen } = await open(`/titles/${id(1)}`);
  await screen.getByRole('button', { name: /Edit the viewing/ }).click();
  const dialog = screen.getByRole('dialog', { name: 'Correct this viewing' });
  await expect.element(dialog.getByText('Loading.').first()).toBeInTheDocument();

  zone.resolve(Response.json({ timeZone: ZONE }));

  // The first field is the rating, which the ticket above it puts below the screen.
  await expect.element(dialog.getByRole('radio', { name: '7', exact: true })).toHaveFocus();
  await expect.poll(() => dialog.element().getAnimations().length).toBe(0);
  // Neither below the screen nor behind the bar at the foot of the sheet.
  await expect
    .poll(() => {
      const radio = document.activeElement as HTMLElement;
      const { left, top, bottom } = radio.getBoundingClientRect();
      return [top + 2, bottom - 2].every((y) =>
        radio.closest('label')?.contains(document.elementFromPoint(left + 4, y)),
      );
    })
    .toBe(true);
});

test('the sheet for a verdict is one from the wait to the form', async () => {
  await phone();
  const answer = Promise.withResolvers<Response>();
  vi.stubGlobal('fetch', () => answer.promise);
  const { LogSheet } = await loadLogSheet();
  const screen = await render(
    <QueryClientProvider client={createQueryClient()}>
      <LogSheet
        sheet={{ open: true, onOpenChange: () => {} }}
        request={{ number: 1, mode: 'verdict', titleId: id(1) }}
      />
    </QueryClientProvider>,
  );
  const dialog = screen.getByRole('dialog', { name: 'Your verdict' });
  await expect.element(dialog.getByRole('status')).toHaveTextContent('Loading.');
  const waiting = dialog.element();
  await expect.poll(() => waiting.getAnimations().length).toBe(0);
  const { top, height } = waiting.getBoundingClientRect();

  answer.resolve(Response.json(entry(1, 'The Lamp Room', { status: 'watched' })));

  await expect.element(dialog.getByRole('button', { name: 'Save verdict' })).toBeVisible();
  expect(dialog.element()).toBe(waiting);
  // As high as it was, so that nothing of it jumps.
  expect(waiting.getBoundingClientRect()).toMatchObject({ top, height });
  await expect.element(dialog.getByRole('radio', { name: '1', exact: true })).toHaveFocus();
});

/** Notes, at each change of the page, how a stub and the sheet stood. */
function watchTears(isStub: (article: Element) => boolean) {
  const seen: { torn: boolean; sheet: boolean }[] = [];
  const observer = new MutationObserver(() => {
    const article = [...document.querySelectorAll('article')].find(isStub);
    const dialog = document.querySelector('[role="dialog"]:not([data-ending-style])');
    if (article) seen.push({ torn: article.hasAttribute('data-torn'), sheet: dialog !== null });
  });
  observer.observe(document.body, { subtree: true, childList: true, attributes: true });
  return { seen, stop: () => observer.disconnect() };
}

test('a title’s stub does not tear while the form is over it', async () => {
  await phone();
  const lantern = lamp();
  serve({
    entries: [lantern],
    write: (_, count) => {
      if (count > 1) return undefined;
      // Watched at the server, though the answer never arrives.
      if (lantern.stub) lantern.stub = { ...lantern.stub, status: 'watched' };
      throw new TypeError('offline');
    },
  });
  const { screen, queryClient } = await open(`/titles/${id(1)}`);
  const stub = screen.getByRole('article', { includeHidden: true }).first();
  await screen.getByRole('button', { name: /^Watched it/ }).click();
  const dialog = screen.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Log viewing' }).click();
  await expect.element(dialog.getByRole('alert')).toMatchTextContent(/could not be reached/);

  await queryClient.invalidateQueries();

  await expect.element(stub).toMatchTextContent(/Watched/);
  await expect.element(stub).not.toHaveAttribute('data-torn');
  await dialog.getByRole('button', { name: 'Log viewing' }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  await expect.element(stub).toHaveAttribute('data-torn');
});

test('what was watched before is shown torn, and does not tear again', async () => {
  await phone();
  serve({ entries: [entry(1, 'The Lamp Room', { status: 'watched' })] });
  const { screen } = await open();
  await userEvent.keyboard('lamp');
  await screen.getByRole('button', { name: 'The Lamp Room' }).click();
  const watched = watchTears(
    (article) => article.closest('section[aria-label="Just saved"]') !== null,
  );

  await screen.getByRole('button', { name: 'Log viewing' }).click();

  await expect.element(screen.getByRole('region', { name: 'Just saved' })).toBeVisible();
  await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
  watched.stop();
  expect(watched.seen.length).toBeGreaterThan(0);
  expect(watched.seen.filter(({ torn }) => !torn)).toEqual([]);
});

const unavailable = () =>
  Response.json({ error: { code: 'internal', message: 'No.' } }, { status: 500 });

test('a time zone that cannot be read is said, and asked for again with the title', async () => {
  await phone();
  let isDown = true;
  serve({ entries: [bay()], preferences: () => (isDown ? unavailable() : (undefined as never)) });
  const { screen } = await open(`/titles/${id(2)}`);
  await screen.getByRole('button', { name: /Edit the viewing/ }).click();
  const dialog = screen.getByRole('dialog');
  const retry = dialog.getByRole('button', { name: 'Try again' });
  await expect.element(retry).toBeVisible();

  isDown = false;
  await retry.click();

  await expect.element(dialog.getByRole('button', { name: 'Save changes' })).toBeVisible();
});

test('the form for adding does without the time zone until it sends, and says then', async () => {
  await phone();
  let isDown = true;
  const { sent } = serve({
    entries: [lamp()],
    preferences: () => (isDown ? unavailable() : (undefined as never)),
  });
  const { screen } = await open();
  const dialog = screen.getByRole('dialog');
  await userEvent.keyboard('lamp');
  await dialog.getByRole('button', { name: 'The Lamp Room' }).click();
  await dialog.getByRole('button', { name: 'Log viewing' }).click();
  await expect.element(dialog.getByRole('alert')).not.toHaveTextContent('');
  expect(sent).toEqual([]);

  isDown = false;
  await dialog.getByRole('button', { name: 'Log viewing' }).click();

  await expect.element(dialog).not.toBeInTheDocument();
  expect(sent).toHaveLength(1);
});

/** A server that logs the viewing it is first sent, and loses the answer. */
function lost(others: (sent: Sent, count: number) => Response | undefined = () => undefined) {
  return serve({
    entries: [lamp()],
    write: (one, count) => {
      if (count === 1) throw new TypeError('offline');
      if (one.request !== 'POST /api/viewings') return others(one, count);
      return Response.json({
        isRepeat: true,
        items: [
          {
            ok: true,
            outcome: 'saved',
            notSaved: [],
            wasUndone: false,
            writeId: id(901),
            records: [
              { entity: 'viewing', record: { id: id(300) } },
              { entity: 'stub', record: { ...lamp().stub, status: 'watched', version: 4 } },
            ],
          },
        ],
      });
    },
  });
}

async function sendAndLose() {
  await phone();
  const { screen } = await open();
  const dialog = screen.getByRole('dialog');
  await userEvent.keyboard('lamp');
  await dialog.getByRole('button', { name: 'The Lamp Room' }).click();
  await dialog.getByRole('button', { name: 'Log viewing' }).click();
  await expect.element(dialog.getByRole('alert')).toMatchTextContent(/could not be reached/);
  return { screen, dialog };
}

test('a form changed after a lost answer corrects what was saved, and logs no second', async () => {
  const { sent } = lost();
  const { screen, dialog } = await sendAndLose();
  await dialog.getByRole('radio', { name: '9' }).click();

  await dialog.getByRole('button', { name: 'Log viewing' }).click();

  await expect.element(dialog).not.toBeInTheDocument();
  expect(sent.map(({ request }) => request)).toEqual([
    'POST /api/viewings',
    'POST /api/viewings',
    'PATCH /api/viewings',
  ]);
  expect(sent[1]).toEqual(sent[0]);
  expect(sent[2]?.body).toEqual({
    viewingId: id(300),
    seen: { id: id(101), version: 4 },
    rating: 9,
  });
  await expect.element(screen.getByText('Logged a viewing of The Lamp Room.')).toBeVisible();
});

test('where what was saved cannot be corrected, it says so and logs no second', async () => {
  const { sent } = lost(() =>
    Response.json({ error: { code: 'conflict', message: 'No.', current: [] } }, { status: 409 }),
  );
  const { screen, dialog } = await sendAndLose();
  await dialog.getByRole('radio', { name: '9' }).click();

  await dialog.getByRole('button', { name: 'Log viewing' }).click();

  await expect.element(dialog).not.toBeInTheDocument();
  expect(sent.filter(({ request }) => request === 'POST /api/viewings')).toHaveLength(2);
  await expect.element(screen.getByText(/was already saved, without your last/)).toBeVisible();
  await expect
    .element(screen.getByRole('region', { name: 'Just saved' }).getByRole('link'))
    .toHaveAttribute('href', `/titles/${id(1)}`);
});

const MAYBE = 'A viewing of The Lamp Room may have been logged. Look on its page or in Activity.';

async function leaveBy(dialog: ReturnType<typeof page.getByRole>, way: string) {
  await dialog.getByRole('button', { name: way, exact: true }).click();
  if (way === 'Close') await dialog.getByRole('button', { name: 'Close without saving' }).click();
}

// The app cannot tell these two apart, and must send the viewing in neither.
const fates = {
  'never got it': () =>
    serve({
      entries: [lamp()],
      write: (_, count) => {
        if (count === 1) throw new TypeError('offline');
        return undefined;
      },
    }),
  'did get it': () => lost(),
};

test.for(
  (['Close', 'Choose another title'] as const).flatMap((way) =>
    (['never got it', 'did get it'] as const).map((fate) => [way, fate] as const),
  ),
)('“%s” after a lost answer sends nothing, when the server %s', async ([way, fate]) => {
  const { sent } = fates[fate]();
  const { screen, dialog } = await sendAndLose();

  await leaveBy(dialog, way);

  await expect.element(screen.getByText(MAYBE)).toBeVisible();
  expect(sent.map(({ request }) => request)).toEqual(['POST /api/viewings']);
});

/** A title is added by hand, which the server calls Made, and the answer to its viewing is lost. */
async function addAndLose(undo: () => Response | undefined) {
  await phone();
  const server = serve({
    write: (one, count) => {
      if (count === 2) throw new TypeError('offline');
      if (one.request === 'POST /api/changes/undo') return undo();
      return undefined;
    },
  });
  const { screen } = await open();
  const dialog = screen.getByRole('dialog');
  await userEvent.keyboard('Tide Table');
  await dialog.getByRole('button', { name: /by hand/ }).click();
  await dialog.getByRole('button', { name: 'I’ve seen it' }).click();
  await dialog.getByRole('button', { name: 'Log viewing' }).click();
  await expect.element(dialog.getByRole('alert')).toMatchTextContent(/could not be reached/);
  return { ...server, screen, dialog };
}

const leavings = {
  Close: (dialog: ReturnType<typeof page.getByRole>) => leaveBy(dialog, 'Close'),
  'Not watched yet': async (dialog: ReturnType<typeof page.getByRole>) => {
    await dialog.getByRole('button', { name: 'Not watched yet' }).click();
    await dialog.getByRole('button', { name: 'Save for later' }).click();
  },
};

const outcomes = {
  // Undone, so there was no viewing to be in the way.
  'never got it': { undo: () => undefined, said: 'Nothing of Made was saved.' },
  // Refused, because there is one.
  'did get it': {
    undo: () => Response.json({ error: { code: 'newer_change', message: 'No.' } }, { status: 409 }),
    said: 'A viewing of Made may have been logged. Look on its page or in Activity.',
  },
};

test.for(
  (['Close', 'Not watched yet'] as const).flatMap((way) =>
    (['never got it', 'did get it'] as const).map((fate) => [way, fate] as const),
  ),
)(
  'leaving by “%s” takes a new title back only by its undo, when the server %s the viewing',
  async ([way, fate]) => {
    const { undo, said: told } = outcomes[fate];
    const said =
      way === 'Not watched yet'
        ? told.replace('logged.', 'logged, so it was not added to Up next.')
        : told;
    const { sent, screen, dialog } = await addAndLose(undo);

    await leavings[way](dialog);

    await expect.element(dialog).not.toBeInTheDocument();
    await expect.element(screen.getByText(said)).toBeVisible();
    expect(sent.map(({ request }) => request)).toEqual([
      'POST /api/titles',
      'POST /api/viewings',
      'POST /api/changes/undo',
    ]);
  },
);

test('a discard that cannot reach the server says that a viewing may have been logged', async () => {
  serve({
    entries: [lamp()],
    write: () => {
      throw new TypeError('offline');
    },
  });
  const { screen, dialog } = await sendAndLose();

  await leaveBy(dialog, 'Close');

  await expect.element(screen.getByText(MAYBE)).toBeVisible();
});

test('Back from an untouched form after a lost answer says that it may have been logged', async () => {
  await phone();
  serve({
    entries: [lamp()],
    write: () => {
      throw new TypeError('offline');
    },
  });
  const { screen, history } = await open(`/titles/${id(1)}`);
  await screen.getByRole('button', { name: /^Watched it/ }).click();
  const dialog = screen.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Log viewing' }).click();
  await expect.element(dialog.getByRole('alert')).not.toHaveTextContent('');

  history.back();

  await expect.element(screen.getByText(MAYBE)).toBeVisible();
});

test('a day picked over one that has since been forgotten elsewhere is kept', async () => {
  await phone();
  const series = bay();
  series.viewings = [{ ...series.viewings[0], datePrecision: 'day' } as object];
  serve({
    entries: [series],
    write: () =>
      Response.json({ error: { code: 'conflict', message: 'No.', current: [] } }, { status: 409 }),
  });
  const { screen } = await open(`/titles/${id(2)}`);
  await screen.getByRole('button', { name: /Edit the viewing/ }).click();
  const dialog = screen.getByRole('dialog');
  await dialog.getByLabelText('Date watched').fill('2025-02-01');
  series.viewings = [
    { ...series.viewings[0], watchedOn: null, datePrecision: 'unknown' } as object,
  ];

  await dialog.getByRole('button', { name: 'Save changes' }).click();

  await expect.element(dialog.getByRole('alert')).toMatchTextContent(/library has changed/);
  await expect.element(dialog.getByRole('radio', { name: 'Pick a date' })).toBeChecked();
  await expect.element(dialog.getByLabelText('Date watched')).toHaveValue('2025-02-01');
});

test('that it is a different one is not said of the next title', async () => {
  await phone();
  const { sent } = serve({
    write: (_, count) => {
      if (count === 2) throw new TypeError('offline');
      if (count !== 1) return undefined;
      const record = entry(7, 'Tide Table').title;
      const current = [{ entity: 'title', record }];
      return Response.json(
        { error: { code: 'title_exists', message: 'No.', current } },
        { status: 409 },
      );
    },
  });
  const { screen } = await open();
  const dialog = screen.getByRole('dialog');
  await userEvent.keyboard('Tide Table');
  await dialog.getByRole('button', { name: /by hand/ }).click();
  await dialog.getByRole('button', { name: 'I’ve seen it' }).click();
  await dialog.getByRole('button', { name: 'Log viewing' }).click();
  await dialog.getByRole('button', { name: 'It is a different one' }).click();
  await expect.element(dialog.getByRole('alert')).toMatchTextContent(/could not be reached/);

  await dialog.getByRole('button', { name: 'Choose another title' }).click();
  await dialog.getByRole('textbox', { name: 'Title' }).fill('Salt');
  await dialog.getByRole('button', { name: /by hand/ }).click();
  await dialog.getByRole('button', { name: 'I’ve seen it' }).click();
  await dialog.getByRole('button', { name: 'Log viewing' }).click();

  await expect.element(dialog).not.toBeInTheDocument();
  expect(sent[2]?.body).toEqual({ kind: 'film', name: 'Salt' });
});

test('a form that fails to load a second time is got by reloading', async () => {
  await phone();
  serve({ entries: [bay()] });
  vi.mocked(loadLogSheet).mockRejectedValue(new TypeError('Failed to fetch'));
  onTestFinished(() => {
    vi.mocked(loadLogSheet).mockRestore();
  });
  const { screen } = await open(`/titles/${id(2)}`);
  await screen.getByRole('button', { name: /Edit the viewing/ }).click();

  await screen.getByRole('button', { name: 'Try again' }).click();
  await screen.getByRole('button', { name: 'Reload the page' }).click();

  expect(reloadPage).toHaveBeenCalledOnce();
});

test('the ring of a field is not cut off by what scrolls', async () => {
  serve();
  await open();
  // The title, which has the focus as the form opens.
  await expect.poll(() => document.activeElement?.tagName).toBe('INPUT');
  const field = document.activeElement as HTMLElement;
  let scrolled = field.parentElement as HTMLElement;
  while (getComputedStyle(scrolled).overflowY !== 'auto') {
    scrolled = scrolled.parentElement as HTMLElement;
  }

  const look = getComputedStyle(field);
  const reach = Number.parseFloat(look.outlineWidth) + Number.parseFloat(look.outlineOffset);
  const [inner, outer] = [field, scrolled].map((each) => each.getBoundingClientRect());
  expect(Number(inner?.left) - Number(outer?.left)).toBeGreaterThanOrEqual(reach);
  expect(Number(outer?.right) - Number(inner?.right)).toBeGreaterThanOrEqual(reach);
  expect(Number(inner?.top) - Number(outer?.top)).toBeGreaterThanOrEqual(reach);
});

const pill = (dialog: ReturnType<typeof page.getByRole>, name: string) =>
  dialog.getByRole('checkbox', { name });

async function openOn(entries: Entry[], name: string, more: Server = {}) {
  await phone();
  const server = serve({ entries, ...more });
  const { screen } = await open();
  const dialog = screen.getByRole('dialog');
  await userEvent.keyboard(name.slice(0, 5));
  await dialog.getByRole('button', { name }).click();
  return { ...server, screen, dialog };
}

test('offers reasons by the rating, keeps those still offered and names those that go', async () => {
  const { sent, dialog } = await openOn([lamp()], 'The Lamp Room');
  await expect.element(dialog.getByRole('button', { name: 'Add a note' })).toBeVisible();
  await expect.element(dialog.getByRole('checkbox', { name: 'Funny' })).not.toBeInTheDocument();

  await dialog.getByRole('radio', { name: '6' }).click();
  await pill(dialog, 'Funny').click();
  await pill(dialog, 'Too slow').click();
  await dialog.getByRole('radio', { name: '9' }).click();

  await expect.element(pill(dialog, 'Funny')).toBeChecked();
  await expect.element(pill(dialog, 'Too slow')).not.toBeInTheDocument();
  await expect
    .element(dialog.getByText('Removed, as this rating does not offer them: Too slow.'))
    .toBeVisible();

  await dialog.getByRole('button', { name: 'Log viewing' }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(sent[0]?.body).toMatchObject({ viewings: [{ rating: 9, reasons: ['funny'] }] });
});

test('shows saved reasons that the rating would not offer, and keeps them', async () => {
  const seen = entry(1, 'The Lamp Room', {
    viewings: [
      {
        id: id(301),
        createdAt: '2026-01-01T00:00:00.000Z',
        seasonNumber: null,
        completed: true,
        rating: 9,
        reaction: 'Long.',
        reasons: ['too_slow'],
        watchedOn: null,
        datePrecision: 'unknown',
      },
    ],
  });
  await phone();
  const { sent } = serve({ entries: [seen] });
  const { screen } = await open(`/titles/${id(1)}`);
  await screen.getByRole('button', { name: /Edit/ }).click();
  const dialog = screen.getByRole('dialog');

  await expect.element(pill(dialog, 'Too slow')).toBeChecked();
  await expect.element(dialog.getByRole('textbox', { name: 'What you thought' })).toBeVisible();
  // Away from the rating and back, it is as it was.
  await dialog.getByRole('radio', { name: '8' }).click();
  await expect.element(pill(dialog, 'Too slow')).not.toBeInTheDocument();
  await dialog.getByRole('radio', { name: '9' }).click();
  await expect.element(pill(dialog, 'Too slow')).toBeChecked();
  await pill(dialog, 'Funny').click();
  await dialog.getByRole('button', { name: 'Save changes' }).click();

  await expect.element(dialog).not.toBeInTheDocument();
  expect(sent[0]?.body).toEqual({
    viewingId: id(301),
    seen: { id: id(101), version: 3 },
    reasons: ['funny', 'too_slow'],
  });
});

test('keeps a reason that this version of the app does not have, whatever the rating', async () => {
  const made = lamp();
  const reasons = ['from_a_newer_version'] as never;
  await phone();
  const { sent } = serve({
    entries: [
      {
        ...made,
        viewings: [
          {
            id: id(301),
            createdAt: '2026-01-01T00:00:00.000Z',
            seasonNumber: null,
            completed: true,
            rating: 9,
            reaction: null,
            reasons,
            watchedOn: null,
            datePrecision: 'unknown',
          },
        ],
      },
    ],
  });
  const { screen } = await open(`/titles/${id(1)}`);
  await screen.getByRole('button', { name: /Edit/ }).click();
  const dialog = screen.getByRole('dialog');

  await dialog.getByRole('radio', { name: '3' }).click();
  await pill(dialog, 'Too slow').click();
  await expect.element(dialog.getByText(/Removed/)).not.toBeInTheDocument();
  await dialog.getByRole('button', { name: 'Save changes' }).click();

  await expect.element(dialog).not.toBeInTheDocument();
  expect(sent[0]?.body).toMatchObject({ reasons: ['too_slow', 'from_a_newer_version'] });
});

const tides = (stub: object = {}) =>
  entry(2, 'Lantern Bay', {
    kind: 'series',
    status: 'watching',
    seasons: [1, 2, 3],
    unlogged: [1, 2, 3],
    stub,
  });

const everyReply = () =>
  Response.json({
    isRepeat: false,
    outcome: 'saved',
    notSaved: [],
    wasUndone: false,
    writeId: id(950),
    records: [
      { entity: 'stub', record: { id: id(102), status: 'watched', rating: null, version: 4 } },
    ],
  });

test('logs every season so far, without a date, for the series as a whole', async () => {
  const { sent, dialog, screen } = await openOn([tides()], 'Lantern Bay', { write: everyReply });

  await dialog.getByRole('combobox', { name: 'Season' }).selectOptions('Every season so far');
  await expect.element(dialog.getByRole('radio', { name: 'Don’t remember' })).toBeChecked();
  await expect
    .element(dialog.getByText('Your rating, reasons and note here are for the whole series.'))
    .toBeVisible();
  await dialog.getByRole('radio', { name: '9' }).click();
  await pill(dialog, 'Gripping').click();
  await dialog.getByRole('button', { name: 'Log viewing' }).click();

  await expect.element(dialog).not.toBeInTheDocument();
  expect(sent).toEqual([
    {
      request: 'POST /api/viewings/every-season',
      key: expect.any(String),
      body: {
        titleId: id(2),
        watchedOn: null,
        datePrecision: 'unknown',
        rating: 9,
        reasons: ['gripping'],
      },
    },
  ]);
  await expect
    .element(screen.getByText('Logged every season so far of Lantern Bay.'))
    .toBeVisible();
});

test('every season is not offered with none left to log, or with no list to go by', async () => {
  const { dialog } = await openOn([bay()], 'Lantern Bay');

  await expect.element(dialog.getByRole('combobox', { name: 'Season' })).toBeVisible();
  await expect
    .element(dialog.getByRole('option', { name: 'Every season so far' }))
    .not.toBeInTheDocument();
});

test('asks before every season replaces what the series says', async () => {
  const stub = { rating: 5, reaction: 'Uneven.', reasons: ['loose_plot'] };
  const { sent, dialog } = await openOn([tides(stub)], 'Lantern Bay', { write: everyReply });
  await dialog.getByRole('combobox', { name: 'Season' }).selectOptions('Every season so far');
  await expect.element(dialog.getByText('Uneven.')).toBeVisible();
  await expect.element(dialog.getByText('Loose plot')).toBeVisible();

  await dialog.getByRole('radio', { name: '9' }).click();
  await dialog.getByRole('button', { name: 'Log viewing' }).click();
  await dialog.getByRole('button', { name: 'Keep editing' }).click();
  expect(sent).toEqual([]);
  await dialog.getByRole('button', { name: 'Log viewing' }).click();
  await dialog.getByRole('button', { name: 'Replace and log' }).click();

  await expect.element(dialog).not.toBeInTheDocument();
  expect(sent[0]?.body).toMatchObject({
    rating: 9,
    reasons: [],
    seen: { id: id(102), version: 3 },
  });
});

test('the question says exactly what every season replaces', async () => {
  const stub = { rating: 5, reaction: 'Uneven.', reasons: ['loose_plot'] };
  const { dialog } = await openOn([tides(stub)], 'Lantern Bay', { write: everyReply });
  await dialog.getByRole('combobox', { name: 'Season' }).selectOptions('Every season so far');
  await dialog.getByRole('radio', { name: '9' }).click();

  await dialog.getByRole('button', { name: 'Log viewing' }).click();

  await expect
    .element(dialog.getByRole('group', { name: /replace/i }))
    .toHaveAccessibleName(
      'Replace what the series has? Rating 5 becomes 9. Reasons removed: Loose plot.',
    );
});

test('a new rating with the same number still asks before it removes reasons', async () => {
  const stub = { rating: 9, reasons: ['loose_plot'] };
  const { sent, dialog } = await openOn([tides(stub)], 'Lantern Bay', { write: everyReply });
  await dialog.getByRole('combobox', { name: 'Season' }).selectOptions('Every season so far');
  await dialog.getByRole('radio', { name: '9' }).click();

  await dialog.getByRole('button', { name: 'Log viewing' }).click();

  await expect.element(dialog.getByRole('button', { name: 'Replace and log' })).toBeVisible();
  expect(sent).toEqual([]);
});

test('a lost answer to every season is sent again as the same write', async () => {
  const { sent, dialog } = await openOn([tides()], 'Lantern Bay', {
    write: (_, count) => {
      if (count === 1) throw new TypeError('Lost');
      return everyReply();
    },
  });
  await dialog.getByRole('combobox', { name: 'Season' }).selectOptions('Every season so far');
  await dialog.getByRole('button', { name: 'Log viewing' }).click();
  await expect.element(dialog.getByRole('alert')).not.toBeEmptyDOMElement();

  await dialog.getByRole('button', { name: 'Log viewing' }).click();

  await expect.element(dialog).not.toBeInTheDocument();
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
});

test('a change after a lost answer to every season is a change to the series, asked first', async () => {
  const { sent, dialog } = await openOn([tides({ rating: 5 })], 'Lantern Bay', {
    write: ({ request }, count) => {
      if (count === 1) throw new TypeError('Lost');
      if (request !== 'PATCH /api/stubs') return everyReply();
      const reply = { ok: true, outcome: 'saved', writeId: id(951), records: [] };
      return Response.json({ isRepeat: false, items: [reply] });
    },
  });
  await dialog.getByRole('combobox', { name: 'Season' }).selectOptions('Every season so far');
  await dialog.getByRole('button', { name: 'Log viewing' }).click();
  await expect.element(dialog.getByRole('alert')).not.toBeEmptyDOMElement();

  await dialog.getByRole('radio', { name: '9' }).click();
  await dialog.getByRole('button', { name: 'Log viewing' }).click();
  await dialog.getByRole('button', { name: 'Replace and log' }).click();

  await expect.element(dialog).not.toBeInTheDocument();
  expect(sent.map(({ request }) => request)).toEqual([
    'POST /api/viewings/every-season',
    'POST /api/viewings/every-season',
    'PATCH /api/stubs',
  ]);
  expect(sent[1]).toEqual(sent[0]);
  expect(sent[2]?.body).toEqual({
    stubs: [{ titleId: id(2), seen: { id: id(102), version: 4 }, rating: 9, reasons: [] }],
  });
});

test('a double press does not answer the question that it brings up', async () => {
  const { sent, dialog } = await openOn([tides({ rating: 5 })], 'Lantern Bay');
  await dialog.getByRole('combobox', { name: 'Season' }).selectOptions('Every season so far');
  await dialog.getByRole('radio', { name: '9' }).click();

  await dialog.getByRole('button', { name: 'Log viewing' }).dblClick();

  await expect.element(dialog.getByRole('button', { name: 'Replace and log' })).toBeVisible();
  expect(sent).toEqual([]);
});

test('a title of a catalogue is saved for later, started or seen, and only seen asks more', async () => {
  await phone();
  const { sent } = serve({
    catalogue: () => Response.json({ matches: [{ ...match, kind: 'series' }], failures: [] }),
  });
  const { screen } = await open();
  const dialog = screen.getByRole('dialog');
  await userEvent.keyboard('Saltwater');
  await dialog.getByRole('button', { name: /^Saltwater Hours/ }).click();
  await expect.element(dialog.getByRole('button', { name: 'Save for later' })).toBeVisible();
  await expect.element(dialog.getByRole('button', { name: 'I’ve seen it' })).toBeVisible();
  await expect.element(dialog.getByRole('radiogroup', { name: 'Rating' })).not.toBeInTheDocument();

  await dialog.getByRole('button', { name: 'Start watching' }).click();

  await expect.element(dialog).not.toBeInTheDocument();
  expect(sent.map(({ request }) => request)).toEqual([
    'POST /api/titles/from-catalogues',
    'PATCH /api/stubs',
  ]);
  expect(sent[1]?.body).toEqual({ stubs: [{ titleId: id(50), status: 'watching' }] });
});

test('a double press on “I’ve seen it” logs nothing', async () => {
  await phone();
  const { sent } = serve();
  const { screen } = await open();
  const dialog = screen.getByRole('dialog');
  await userEvent.keyboard('Tide Table');
  await dialog.getByRole('button', { name: /by hand/ }).click();
  const seen = dialog.getByRole('button', { name: 'I’ve seen it' });
  await expect.element(seen).toBeVisible();

  // Both presses land where the button was, and the second finds what took its place.
  (seen.element() as HTMLElement).click();
  const log = dialog.getByRole('button', { name: 'Log viewing' });
  await expect.element(log).toBeVisible();
  log
    .element()
    .dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 2 }));

  await expect.element(log).toBeVisible();
  await expect.element(dialog).toBeInTheDocument();
  expect(sent).toEqual([]);
});

test('every saved reason that a score dropped is back at the saved rating, offered or not', async () => {
  const stub = { rating: 6, reasons: ['too_slow'] };
  await phone();
  serve({ entries: [entry(1, 'The Lamp Room', { status: 'watched', stub })] });
  const { screen } = await open(`/titles/${id(1)}`);
  await screen.getByRole('button', { name: 'Change rating and note' }).click();
  const dialog = screen.getByRole('dialog');
  await expect.element(pill(dialog, 'Too slow')).toBeChecked();

  await dialog.getByRole('radio', { name: '9' }).click();
  await expect.element(pill(dialog, 'Too slow')).not.toBeInTheDocument();
  await dialog.getByRole('radio', { name: '6' }).click();

  await expect.element(pill(dialog, 'Too slow')).toBeChecked();
  // One that the owner has since untapped stays so.
  await pill(dialog, 'Too slow').click();
  await dialog.getByRole('radio', { name: '5' }).click();
  await dialog.getByRole('radio', { name: '6' }).click();
  await expect.element(pill(dialog, 'Too slow')).not.toBeChecked();
});

test.for([
  [430, 932, ''],
  [320, 700, '200%'],
] as const)(
  'what was removed is named under the rating, and seen, at %s by %s %s',
  async ([width, height, fontSize]) => {
    serve({ entries: [lamp()] });
    await page.viewport(width, height);
    document.documentElement.style.fontSize = fontSize;
    const { screen } = await open();
    const dialog = screen.getByRole('dialog');
    await userEvent.keyboard('lamp');
    await dialog.getByRole('button', { name: 'The Lamp Room' }).click();
    await dialog.getByRole('radio', { name: '6' }).click();
    await pill(dialog, 'Too slow').click();
    await pill(dialog, 'Weak ending').click();

    await dialog.getByRole('radio', { name: '9' }).click();

    const line = dialog.getByText(/^Removed, as this rating/);
    await expect.element(line).toMatchTextContent(/Too slow.*Weak ending/);
    const scale = dialog.getByRole('radiogroup', { name: 'Rating' }).element();
    const pills = dialog.getByRole('checkbox', { name: 'Funny' }).element();
    // “No rating” stays with the scores, and the line comes after it.
    const none = dialog.getByRole('button', { name: 'No rating' }).element();
    await expect
      .poll(() => {
        const box = line.element().getBoundingClientRect();
        const seen = (y: number) =>
          line.element().contains(document.elementFromPoint(box.left + 2, y));
        return (
          seen(box.top + 2) &&
          seen(box.bottom - 2) &&
          none.getBoundingClientRect().top >= scale.getBoundingClientRect().bottom &&
          box.top >= none.getBoundingClientRect().bottom &&
          box.bottom <= pills.getBoundingClientRect().top
        );
      })
      .toBe(true);
  },
);

test('a season chosen after a lost answer to every season keeps its rating off the series', async () => {
  const { sent, dialog, screen } = await openOn([tides()], 'Lantern Bay', {
    write: (_, count) => {
      if (count === 1) throw new TypeError('Lost');
      return everyReply();
    },
  });
  await dialog.getByRole('combobox', { name: 'Season' }).selectOptions('Every season so far');
  await dialog.getByRole('button', { name: 'Log viewing' }).click();
  await expect.element(dialog.getByRole('alert')).not.toBeEmptyDOMElement();

  await dialog.getByRole('combobox', { name: 'Season' }).selectOptions('Season 2');
  await dialog.getByRole('radio', { name: '9' }).click();
  await dialog.getByRole('button', { name: 'Log viewing' }).click();

  await expect.element(dialog).not.toBeInTheDocument();
  expect(sent.map(({ request }) => request)).toEqual([
    'POST /api/viewings/every-season',
    'POST /api/viewings/every-season',
  ]);
  expect(sent[1]).toEqual(sent[0]);
  await expect
    .element(screen.getByText(/Lantern Bay was already saved, without your last change/))
    .toBeVisible();
});

test('“Not watched yet” leaves the focus on “Save for later”', async () => {
  await phone();
  serve();
  const { screen } = await open();
  const dialog = screen.getByRole('dialog');
  await userEvent.keyboard('Tide Table');
  await dialog.getByRole('button', { name: /by hand/ }).click();
  await dialog.getByRole('button', { name: 'I’ve seen it' }).click();

  await dialog.getByRole('button', { name: 'Not watched yet' }).click();

  await expect.element(dialog.getByRole('button', { name: 'Save for later' })).toHaveFocus();
});

test('the actions beside “Save for later” fill the row', async () => {
  await phone();
  serve();
  const { screen } = await open();
  const dialog = screen.getByRole('dialog');
  await userEvent.keyboard('Tide Table');
  await dialog.getByRole('button', { name: /by hand/ }).click();
  const width = (name: string) =>
    dialog.getByRole('button', { name }).element().getBoundingClientRect().width;
  await expect.element(dialog.getByRole('button', { name: 'I’ve seen it' })).toBeVisible();

  await expect.poll(() => width('I’ve seen it')).toBeCloseTo(width('Save for later'), 0);
});

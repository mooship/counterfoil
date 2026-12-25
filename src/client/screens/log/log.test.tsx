import { createMemoryHistory } from '@tanstack/react-router';
import axe from 'axe-core';
import { afterEach, expect, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { App } from '../../app.tsx';
import '../../design/global.css.ts';
import { createAppRouter } from '../../frame/routes.tsx';
import { createQueryClient } from '../../server/queries.ts';
import { dayOf } from './dates.ts';

afterEach(async () => {
  await cleanup();
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.style.fontSize = '';
  await cdp().send('Emulation.setEmulatedMedia', { features: [] });
  window.scrollTo(0, 0);
});

const id = (end: number) => `01a2a558-f400-7001-8000-${String(end).padStart(12, '0')}`;

type Over = {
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
            version: 3,
          },
    viewings,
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
  /** What to answer a write with, by its request. A thrown error is a lost connection. */
  write?: (sent: Sent, count: number) => Response | undefined;
};

function serve({ entries = [], catalogue, write }: Server = {}) {
  const sent: Sent[] = [];
  const searches: string[] = [];
  let writes = 0;
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (path === '/api/sessions') return Response.json({});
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
      items: [{ ok: true, ...saved, records: [stubOf(viewing?.titleId ?? '', 'watched')] }],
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
  const screen = await render(<App router={router} queryClient={createQueryClient()} />);
  if (address === '/add') {
    // Typed any sooner, the first letters would go nowhere.
    await expect.element(screen.getByRole('textbox', { name: 'Title' })).toHaveFocus();
  }
  return { screen, history };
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
        viewings: [{ titleId: id(1), watchedOn: dayOf(new Date()), datePrecision: 'day' }],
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
          watchedOn: dayOf(new Date()),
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
  await dialog.getByRole('radio', { name: 'Not watched yet' }).click();
  await expect.element(dialog.getByRole('radiogroup', { name: 'Rating' })).not.toBeInTheDocument();
  await dialog.getByRole('button', { name: 'Add to Up next' }).click();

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
  await dialog.getByRole('button', { name: 'Log viewing' }).click();

  await dialog.getByRole('button', { name: 'It is a different one' }).click();

  await expect.element(dialog).not.toBeInTheDocument();
  expect(sent[1]?.body).toMatchObject({ name: 'Tide Table', isDifferent: true });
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
  const button = screen.getByRole('button', { name: 'Log a viewing' });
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
  await userEvent.tab();
  await userEvent.tab();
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

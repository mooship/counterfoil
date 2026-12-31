import { onlineManager } from '@tanstack/react-query';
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
  document.documentElement.style.fontSize = '';
  onlineManager.setOnline(true);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const id = (end: number) => `01a2a558-f400-7001-8000-${String(end).padStart(12, '0')}`;
const TITLE = id(1);
const unreachable = 'The server could not be reached. Check your connection, then try again.';
const HOLDER = id(2);

type Kind = 'film' | 'series';

/** An invented title, as the server reads it. */
function entry({ titleId = TITLE, name = 'Lantern Bay', kind = 'film' as Kind } = {}) {
  return {
    title: {
      id: titleId,
      kind,
      name,
      originalName: null,
      alternativeNames: [],
      originalLanguage: null,
      year: null,
      endYear: null,
      runtimeMinutes: null,
      overview: null,
      genres: [],
      source: 'manual',
      hasImage: false,
    },
    stub: {
      id: id(101),
      titleId,
      status: 'watched',
      rating: 8,
      reaction: null,
      whereWatched: null,
      colour: null,
      tags: [],
      reasons: [],
      ratedAfterSeason: null,
      version: 3,
    },
    viewings: [],
    seasonList: null,
    nextSeason: null,
    unloggedSeasons: [],
    isUpToDate: false,
    suggestions: [],
    seasons: [],
    credits: [],
  };
}

function match(over: Record<string, unknown> = {}) {
  return {
    kind: 'film',
    name: 'Lantern Bay',
    originalName: null,
    year: 1998,
    endYear: null,
    originalLanguage: 'en',
    genres: [],
    externalIds: [{ provider: 'wikidata', externalId: 'Q900001' }],
    records: [{ provider: 'wikidata', externalId: 'Q900001' }],
    source: 'wikidata',
    sourceLicence: 'CC0-1.0',
    credits: [],
    held: null,
    ...over,
  };
}

type Sent = { request: string; body: Record<string, unknown> };

type Server = {
  kind?: Kind;
  name?: string;
  /** The other title cannot be read, as with no connection. */
  isHolderLost?: boolean;
  matches?: ReturnType<typeof match>[];
  catalogue?: () => Response | Promise<Response>;
  write?: (sent: Sent) => Response | Promise<Response> | undefined;
};

const refusal = (code: string, status: number, current: object[] = []) =>
  Response.json({ error: { code, message: code, current, blockedBy: null } }, { status });

function serve({
  kind = 'film',
  name = 'Lantern Bay',
  isHolderLost,
  matches = [match()],
  catalogue,
  write,
}: Server = {}) {
  const manual = entry({ kind, name });
  const state = { entry: manual };
  const sent: Sent[] = [];
  const searches: unknown[] = [];
  const keys: (string | null)[] = [];
  const link = () => {
    state.entry = {
      ...manual,
      title: { ...manual.title, source: 'wikidata', year: 1998 as never },
    };
  };
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (path === '/api/auth/session') return Response.json({});
    if (path === '/api/preferences') return Response.json({ timeZone: 'UTC' });
    if (path === '/api/stubs/search') return Response.json({ items: [], next: null });
    if (path === '/api/catalogue/search') {
      searches.push(JSON.parse(String(init?.body)));
      return catalogue?.() ?? Response.json({ matches, failures: [] });
    }
    if (path === `/api/titles/${HOLDER}`) {
      if (isHolderLost) throw new TypeError('Failed to fetch');
      return Response.json(entry({ titleId: HOLDER, name: 'Lantern Bay Nights' }));
    }
    if (method === 'GET') return Response.json(state.entry);
    const body = JSON.parse(String(init?.body));
    const request = `${method} ${path}`;
    sent.push({ request, body });
    keys.push(new Headers(init?.headers).get('Idempotency-Key'));
    const instead = await write?.({ request, body });
    if (instead) return instead;
    if (request === 'POST /api/changes/undo') state.entry = manual;
    else link();
    const writeId = id(900 + sent.length);
    return Response.json({ isRepeat: false, outcome: 'saved', records: [], writeId });
  });
  return { sent, keys, searches, link };
}

async function open() {
  const history = createMemoryHistory({ initialEntries: [`/titles/${TITLE}`] });
  const router = createAppRouter({ history });
  const screen = await render(<App router={router} queryClient={createQueryClient()} />);
  await expect.element(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
  return { screen, history };
}

const opener = () => page.getByRole('button', { name: 'Find in catalogues' });
const dialog = () => page.getByRole('dialog', { name: 'Find in catalogues' });
const result = (name = /Lantern Bay/) => dialog().getByRole('button', { name });

async function openSheet() {
  const opened = await open();
  await opener().click();
  await expect.element(dialog()).toBeVisible();
  return opened;
}

test('a title typed by hand is matched in one write, which can be undone', async () => {
  const { sent, searches } = serve();
  await openSheet();

  const field = dialog().getByRole('textbox', { name: 'Title' });
  await expect.element(field).toHaveValue('Lantern Bay');
  await expect.element(field).toHaveFocus();
  await result().click();

  await expect.element(page.getByText('Details for Lantern Bay were added.')).toBeVisible();
  await expect.element(dialog()).not.toBeInTheDocument();
  await expect.element(opener()).not.toBeInTheDocument();
  // The button that opened the sheet is gone, so focus goes to the main action.
  await expect.element(page.getByRole('button', { name: 'Watched it again' })).toHaveFocus();
  // Strict mode may ask twice, of which the first is given up.
  expect(new Set(searches.map((asked) => JSON.stringify(asked)))).toEqual(
    new Set(['{"text":"Lantern Bay","kind":"film"}']),
  );
  expect(sent).toEqual([
    {
      request: 'POST /api/titles/link',
      body: { titleId: TITLE, records: [{ provider: 'wikidata', externalId: 'Q900001' }] },
    },
  ]);

  await page.getByRole('button', { name: 'Undo' }).click();

  await expect.element(opener()).toBeVisible();
  expect(sent.at(-1)).toEqual({ request: 'POST /api/changes/undo', body: { writeId: id(901) } });
});

test('a match with a record at both catalogues is sent whole, as one write', async () => {
  const records = [
    { provider: 'wikidata', externalId: 'Q900001' },
    { provider: 'tvmaze', externalId: '900001' },
  ];
  const { sent } = serve({ kind: 'series', matches: [match({ kind: 'series', records })] });
  await openSheet();

  await result().click();

  await expect.element(page.getByText('Details for Lantern Bay were added.')).toBeVisible();
  expect(sent).toEqual([{ request: 'POST /api/titles/link', body: { titleId: TITLE, records } }]);
});

test('only matches of the same kind are offered, and the name can be changed', async () => {
  const series = match({
    kind: 'series',
    name: 'Lantern Bay the series',
    records: [{ provider: 'tvmaze', externalId: '900009' }],
  });
  const { searches } = serve({ matches: [match(), series] });
  await openSheet();

  await expect.element(result()).toBeVisible();
  await expect.element(dialog().getByText('Lantern Bay the series')).not.toBeInTheDocument();
  await dialog().getByRole('textbox', { name: 'Title' }).fill('Saltwater');

  await expect.poll(() => searches.at(-1)).toEqual({ text: 'Saltwater', kind: 'film' });
});

test('says that there is nothing by that name', async () => {
  const { sent } = serve({ matches: [] });
  await openSheet();

  await expect
    .element(dialog().getByRole('status').filter({ hasText: 'no film by that name' }))
    .toBeVisible();
  expect(sent).toEqual([]);
});

test('says which title has a match already, links to it, and changes nothing', async () => {
  const held = { titleId: HOLDER, status: 'watched' };
  const { sent } = serve({ matches: [match({ held })] });
  const { history } = await openSheet();

  await result().click();

  await expect
    .element(dialog().getByRole('alert'))
    .toHaveTextContent('This is Lantern Bay Nights in your library already. Nothing was changed.');
  expect(sent).toEqual([]);
  await dialog().getByRole('link', { name: 'Go to Lantern Bay Nights' }).click();

  const heading = page.getByRole('heading', { level: 1, name: 'Lantern Bay Nights' });
  await expect.element(heading).toHaveFocus();
  await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
  expect(history.location.pathname).toBe(`/titles/${HOLDER}`);
  // The sheet is not left behind in the history, to open again on the way back.
  history.back();
  await expect.element(opener()).toBeVisible();
  await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
});

test('says which title has it where only the server knew', async () => {
  const holder = { entity: 'title', record: entry({ titleId: HOLDER, name: 'Silt' }).title };
  serve({ write: () => refusal('held_by_another', 409, [holder]) });
  await openSheet();

  await result().click();

  await expect
    .element(dialog().getByRole('alert'))
    .toHaveTextContent('This is Silt in your library already. Nothing was changed.');
  await expect.element(dialog().getByRole('link', { name: 'Go to Silt' })).toBeVisible();
});

test.for([
  [
    'kind_differs',
    409,
    'That is a series and this a film, or the other way round. Choose another.',
  ],
  ['imdb_differs', 409, 'That is another title, as their IMDb numbers differ. Choose another.'],
  ['catalogue_failed', 502, 'The catalogue did not answer, so nothing was changed. Try again.'],
  ['record_not_found', 404, 'The catalogue no longer has this. Choose another.'],
] as const)('says in plain words why %s changed nothing', async ([code, status, words]) => {
  serve({ write: () => refusal(code, status) });
  await openSheet();

  await result().click();

  await expect.element(dialog().getByRole('alert')).toHaveTextContent(words);
  await expect.element(result()).toBeVisible();
});

test('a title that was matched meanwhile is not matched again', async () => {
  const server = serve({
    write: () => {
      server.link();
      return refusal('already_linked', 409);
    },
  });
  await openSheet();

  await result().click();

  await expect
    .element(dialog().getByRole('alert'))
    .toHaveTextContent(
      'Details were added to this title from another match meanwhile. Nothing was changed.',
    );
  await dialog().getByRole('button', { name: 'Close' }).click();
  await expect.element(dialog()).not.toBeInTheDocument();
  await expect.element(opener()).not.toBeInTheDocument();
});

test('a match that was there already is said, with nothing to undo', async () => {
  serve({
    write: () =>
      Response.json({ isRepeat: false, outcome: 'unchanged', records: [], writeId: null }),
  });
  await openSheet();

  await result().click();

  await expect.element(page.getByText('Lantern Bay had these details already.')).toBeVisible();
  await expect.element(page.getByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
});

test('with the catalogues down it says so, and can be tried again', async () => {
  let isDown = true;
  serve({
    catalogue: () =>
      isDown
        ? Response.json({ error: { code: 'internal', message: 'down' } }, { status: 500 })
        : Response.json({ matches: [match()], failures: [] }),
  });
  await openSheet();

  const down = dialog().getByRole('status').filter({ hasText: 'could not be reached' });
  await expect.element(down).toBeVisible();
  isDown = false;
  await dialog().getByRole('button', { name: 'Try again' }).click();

  await expect.element(result()).toBeVisible();
});

test('with one catalogue down and nothing found, it does not say there is nothing', async () => {
  const failures = [{ provider: 'tvmaze', reason: 'unavailable' }];
  serve({ catalogue: () => Response.json({ matches: [], failures }) });
  await openSheet();

  await expect
    .element(dialog().getByRole('status').filter({ hasText: 'could not be reached' }))
    .toBeVisible();
});

test('offline it says that the catalogues need a connection', async () => {
  const { searches } = serve();
  await open();
  await expect.element(opener()).toBeVisible();
  onlineManager.setOnline(false);
  await opener().click();

  await expect
    .element(dialog().getByRole('status').filter({ hasText: 'need a connection' }))
    .toBeVisible();
  expect(searches).toEqual([]);
});

test('a second press while the first is out sends nothing more', async () => {
  let answer: (response: Response) => void = () => {};
  const { sent, searches } = serve({
    write: () =>
      new Promise<Response>((resolve) => {
        answer = resolve;
      }),
  });
  await openSheet();
  await expect.element(result()).toBeVisible();
  const before = searches.length;

  await result().dblClick();
  await result().click();

  await expect
    .element(dialog().getByRole('status').filter({ hasText: 'Adding details' }))
    .toBeVisible();
  expect(sent).toHaveLength(1);
  answer(Response.json({ isRepeat: false, outcome: 'saved', records: [], writeId: id(900) }));
  await expect.element(dialog()).not.toBeInTheDocument();
  // What the write makes stale is not searched for again while the sheet is still up.
  expect(searches).toHaveLength(before);
});

test('closing gives the focus back to the button, and the keys reach every part', async () => {
  serve();
  await open();
  await expect.element(opener()).toBeVisible();
  (opener().element() as HTMLElement).focus();
  await userEvent.keyboard('{Enter}');

  await expect.element(dialog().getByRole('textbox', { name: 'Title' })).toHaveFocus();
  await expect.element(result()).toBeVisible();
  await userEvent.keyboard('{Tab}');
  await expect.element(result()).toHaveFocus();
  await userEvent.keyboard('{Escape}');

  await expect.element(dialog()).not.toBeInTheDocument();
  await expect.element(opener()).toHaveFocus();
});

test('at 200% text on a narrow screen nothing is cut off sideways', async () => {
  await page.viewport(320, 700);
  document.documentElement.style.fontSize = '200%';
  serve({ matches: [match({ name: 'Lantern Bay and the Extraordinarily Long Lighthouse' })] });
  await openSheet();
  await expect.element(result()).toBeVisible();

  const sheet = dialog().element();
  expect(sheet.scrollWidth).toBeLessThanOrEqual(sheet.clientWidth);
});

test('a title with a catalogue record is not offered a match', async () => {
  serve().link();
  await open();

  await expect.element(page.getByRole('button', { name: 'Watched it again' })).toBeVisible();
  await expect.element(opener()).not.toBeInTheDocument();
});

test("a match that carries the title's own ID is not taken for another's", async () => {
  const held = { titleId: TITLE, status: 'watched' };
  const { sent } = serve({ matches: [match({ held })] });
  await openSheet();

  await result().click();

  await expect.element(page.getByText('Details for Lantern Bay were added.')).toBeVisible();
  expect(sent).toHaveLength(1);
});

test('after an answer that says nothing of the write, the page is read again', async () => {
  const server = serve({
    write: () => {
      server.link();
      return Promise.reject(new TypeError('Failed to fetch'));
    },
  });
  await openSheet();

  await result().click();
  await expect.element(dialog().getByRole('alert')).toHaveTextContent(unreachable);
  await dialog().getByRole('button', { name: 'Close' }).click();

  await expect.element(dialog()).not.toBeInTheDocument();
  await expect.element(opener()).not.toBeInTheDocument();
});

test('a lost answer and another press are one write', async () => {
  const written = new Map<string, unknown>();
  let isLost = true;
  const server = serve({
    write: ({ body }) => {
      written.set(server.keys.at(-1) ?? '', body);
      if (!isLost) return undefined;
      isLost = false;
      return Promise.reject(new TypeError('Failed to fetch'));
    },
  });
  await openSheet();

  await result().click();
  await expect.element(dialog().getByRole('alert')).toHaveTextContent(unreachable);
  await result().click();

  await expect.element(page.getByText('Details for Lantern Bay were added.')).toBeVisible();
  expect(server.sent).toHaveLength(2);
  expect(written.size).toBe(1);
});

test('offline, the title that holds a match cannot be read, and that is said', async () => {
  const held = { titleId: HOLDER, status: 'watched' };
  const { sent } = serve({ matches: [match({ held })], isHolderLost: true });
  await openSheet();
  await expect.element(result()).toBeVisible();
  onlineManager.setOnline(false);

  await result().click();

  await expect.element(dialog().getByRole('alert')).toHaveTextContent(unreachable);
  // One message about the connection is enough.
  await expect
    .element(dialog().getByText('The catalogues need a connection.'))
    .not.toBeInTheDocument();
  expect(sent).toEqual([]);
});

test('offline, a press that cannot be sent is answered with one message', async () => {
  serve({ write: () => Promise.reject(new TypeError('Failed to fetch')) });
  await openSheet();
  await expect.element(result()).toBeVisible();
  onlineManager.setOnline(false);
  await expect.element(dialog().getByText('The catalogues need a connection.')).toBeVisible();

  await result().click();

  await expect.element(dialog().getByRole('alert')).toHaveTextContent(unreachable);
  await expect
    .element(dialog().getByText('The catalogues need a connection.'))
    .not.toBeInTheDocument();
});

test('what is said of one match goes with the next press, and with other words', async () => {
  const held = match({
    name: 'Lantern Bay Nights',
    held: { titleId: HOLDER, status: 'watched' },
    records: [{ provider: 'wikidata', externalId: 'Q900003' }],
  });
  serve({ matches: [match(), held], write: () => refusal('catalogue_failed', 502) });
  await openSheet();
  const other = () => dialog().getByRole('link', { name: 'Go to Lantern Bay Nights' });

  await result(/Nights/).click();
  await expect.element(other()).toBeVisible();
  await result(/^Lantern Bay Film/).click();

  await expect
    .element(dialog().getByRole('alert'))
    .toHaveTextContent('The catalogue did not answer, so nothing was changed. Try again.');
  await expect.element(other()).not.toBeInTheDocument();

  await result(/Nights/).click();
  await expect.element(other()).toBeVisible();
  await dialog().getByRole('textbox', { name: 'Title' }).fill('Lantern Ba');

  await expect.element(other()).not.toBeInTheDocument();
  await expect.element(dialog().getByRole('alert')).toHaveTextContent('');
});

test('a name too long to search for is cut to the limit', async () => {
  // A character of two units, which the limit would otherwise cut in half.
  const name = `${'x'.repeat(199)}\u{1F3EE} and more`;
  const { searches } = serve({ name });
  await openSheet();

  await expect
    .element(dialog().getByRole('textbox', { name: 'Title' }))
    .toHaveValue('x'.repeat(199));
  await expect.poll(() => searches.at(-1)).toEqual({ text: 'x'.repeat(199), kind: 'film' });
});

test('a late answer does not close the log form that was opened meanwhile', async () => {
  let answer: (response: Response) => void = () => {};
  serve({
    write: () =>
      new Promise<Response>((resolve) => {
        answer = resolve;
      }),
  });
  await openSheet();
  await result().click();
  await dialog().getByRole('button', { name: 'Close' }).click();
  await expect.element(dialog()).not.toBeInTheDocument();
  await page.getByRole('button', { name: 'Watched it again' }).click();
  const form = page.getByRole('dialog', { name: 'Log a viewing' });
  await expect.element(form).toBeVisible();

  answer(Response.json({ isRepeat: false, outcome: 'saved', records: [], writeId: id(900) }));

  await expect.element(page.getByText('Details for Lantern Bay were added.')).toBeInTheDocument();
  // The close was in the same turn as the message, and the history of the test is at once.
  await expect.element(form).toBeVisible();
});

const failures = [{ provider: 'tvmaze', reason: 'unavailable' }];

test.for([
  ['all that there was to say', []],
  ['some matches', [match()]],
] as const)('with a catalogue that fails, and %s, it can be tried again', async ([, found]) => {
  let isDown = true;
  serve({
    catalogue: () =>
      Response.json(isDown ? { matches: found, failures } : { matches: [match()], failures: [] }),
  });
  await openSheet();
  const again = () => dialog().getByRole('button', { name: 'Try again' });
  await expect.element(again()).toBeVisible();
  isDown = false;

  await again().click();

  await expect.element(result()).toBeVisible();
  await expect.element(again()).not.toBeInTheDocument();
});

test('an answer with a failure is not kept, so that reopening searches again', async () => {
  let isDown = true;
  serve({
    catalogue: () =>
      Response.json(isDown ? { matches: [], failures } : { matches: [match()], failures: [] }),
  });
  await openSheet();
  await expect.element(dialog().getByRole('button', { name: 'Try again' })).toBeVisible();
  await dialog().getByRole('button', { name: 'Close' }).click();
  await expect.element(dialog()).not.toBeInTheDocument();
  isDown = false;

  await opener().click();

  await expect.element(result()).toBeVisible();
});

test('during an outage it is not announced that nothing was found', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  serve({ catalogue: () => Response.json({ matches: [], failures }) });
  await openSheet();
  await expect
    .element(dialog().getByRole('status').filter({ hasText: 'could not be reached' }))
    .toBeVisible();

  // Past the pause after which a count is announced.
  await vi.advanceTimersByTimeAsync(1000);

  expect(dialog().element().textContent).not.toContain('found in the catalogues');
});

test.for([
  ['the search fails', () => Response.json({ error: { code: 'internal' } }, { status: 500 })],
  ['a catalogue fails', () => Response.json({ matches: [], failures })],
] as const)('where %s, "Try again" keeps the focus until it has worked', async ([, down]) => {
  const held: ((response: Response) => void)[] = [];
  let isHeld = false;
  serve({
    catalogue: () => (isHeld ? new Promise<Response>((resolve) => held.push(resolve)) : down()),
  });
  await openSheet();
  const again = () => dialog().getByRole('button', { name: 'Try again' });
  await expect.element(again()).toBeVisible();
  isHeld = true;

  await again().click();

  await expect.element(again()).toHaveAttribute('aria-busy', 'true');
  await expect.element(again()).toHaveFocus();
  for (const answer of held.splice(0)) answer(down());
  await expect.element(again()).not.toHaveAttribute('aria-busy');
  await expect.element(again()).toHaveFocus();

  await again().click();
  await expect.element(again()).toHaveAttribute('aria-busy', 'true');
  for (const answer of held.splice(0)) {
    answer(Response.json({ matches: [match()], failures: [] }));
  }

  await expect.element(result()).toBeVisible();
  await expect.element(again()).not.toBeInTheDocument();
  await expect.element(dialog().getByRole('textbox', { name: 'Title' })).toHaveFocus();
});

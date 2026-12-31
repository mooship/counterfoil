import { beforeEach, describe, expect, test } from 'vitest';
import type { ConnectPorts } from '#application/connected-apps/ports.ts';
import { createInMemoryCatalogue } from '#application/in-memory/catalogue.ts';
import { createInMemoryImages } from '#application/in-memory/images.ts';
import { createInMemoryCopy } from '#application/in-memory/library-copy.ts';
import { createClosedImport } from '#application/in-memory/library-import.ts';
import {
  acceptedIn,
  createTestLibrary,
  giveSeasons,
  owner,
  seasonsTo,
} from '#application/in-memory/use-cases.ts';
import type { CatalogueTitle } from '#application/ports/catalogue-provider.ts';
import type { HealthPorts } from '#application/ports/health.ts';
import { refreshSeasons } from '#application/refresh-seasons.ts';
import type { Change } from '#domain/change.ts';
import type { Title } from '#domain/title.ts';
import { createApi, type LogEntry } from '../api.ts';

const publicOrigin = 'https://stubs.example';
const nobody = '01a2a558-f400-7001-8000-ffffffffffff';

const record: CatalogueTitle = {
  externalId: 'Q900001',
  kind: 'film',
  name: 'Lantern Bay',
  originalName: null,
  alternativeNames: [],
  year: 1987,
  endYear: null,
  runtimeMinutes: 91,
  originalLanguage: 'en',
  overview: null,
  imageRef: null,
  seasons: [],
  genres: ['drama'],
  externalIds: [{ provider: 'wikidata', externalId: 'Q900001' }],
  source: 'wikidata',
  sourceLicence: 'CC0-1.0',
};

type Reply = {
  // biome-ignore lint/suspicious/noExplicitAny: a test says itself what it expects to find.
  error?: { code: string; message: string; isRepeat?: boolean; current?: any; items?: any };
  isRepeat?: boolean;
  // biome-ignore lint/suspicious/noExplicitAny: a test says itself what it expects to find.
  items?: any[];
  next?: string | null;
} & Record<string, unknown>;

/** The change that links a series to the record that its seasons are asked for by. */
function linkedToTvmaze(title: Title, id: string): Change {
  return {
    id,
    actor: 'owner',
    clientId: null,
    clientName: null,
    operation: 'link_title',
    createdAt: title.createdAt,
    entity: 'title',
    before: title,
    after: { ...title, externalIds: [{ provider: 'tvmaze', externalId: '7' }] },
  };
}

/** A series of which one season has been watched, and that a refresh has found more of. */
async function seriesWithSeasons(found: CatalogueTitle['seasons']) {
  const series = await example.addTitle({ name: 'Paper Harbour', kind: 'series' });
  await example.ports.library.save([{ changes: [linkedToTvmaze(series, example.newId())] }]);
  await example.log([
    { titleId: series.id, seasonNumber: 1, watchedOn: '2026-11-01', datePrecision: 'day' },
  ]);
  const catalogue = createInMemoryCatalogue(
    [{ ...record, kind: 'series', externalId: '7', source: 'tvmaze', seasons: found }],
    { id: 'tvmaze' },
  );
  const { jobs, seasons, newId, ports } = example;
  await refreshSeasons(
    { jobs, seasons, newId, now: ports.now, catalogue },
    new AbortController().signal,
  );
  return series;
}

type Sent = { body?: unknown; headers?: Record<string, string | undefined> };

function createExample() {
  const owned = createTestLibrary();
  const logs: LogEntry[] = [];
  let keys = 0;
  const lastBackup: { takenAt: Date | null } = { takenAt: null };
  const api = createApi({
    instance: {
      publicOrigin,
      sourceUrl: 'https://github.com/mooship/counterfoil',
      library: {
        ...owned.ports,
        seasons: owned.seasons,
        catalogues: {
          wikidata: createInMemoryCatalogue([record]),
          tvmaze: createInMemoryCatalogue([], { id: 'tvmaze', isDown: true }),
        },
      },
      settings: {
        ...owned.ports,
        jobs: owned.jobs,
        backups: { readTakenAt: async () => lastBackup.takenAt },
      },
      health: {} as HealthPorts,
      copy: createInMemoryCopy().copy,
      imports: createClosedImport(),
      deletion: { deleteEverything: async () => false },
      // Signs in whoever sends a cookie. How signing in works is tested in scripts/sign-in.
      ports: {
        secrets: { hash: async (token: string) => token },
        store: { findSession: async () => ({ id: 'session-1', updatedAt: new Date(0) }) },
        now: () => new Date(0),
      } as unknown as ConnectPorts,
      instanceName: 'Stubs',
      images: createInMemoryImages(),
      oauth: { answer: async () => new Response(null) },
      loadPage: async () => '',
      allowMcpRequest: async () => true,
      allowAttempt: async () => true,
    },
    log: (entry) => logs.push(entry),
    now: () => 0,
    newRequestId: () => 'request-1',
  });

  /** As the app sends it when signed in, but for the headers given. Undefined leaves one out. */
  async function send(route: string, { body, headers }: Sent = {}) {
    const [method = '', path = ''] = route.split(' ');
    keys += 1;
    const all = {
      Cookie: '__Host-session=example',
      ...(method !== 'GET' && {
        Origin: publicOrigin,
        'Content-Type': 'application/json',
        'Idempotency-Key': `key ${keys}`,
      }),
      ...headers,
    };
    const response = await api.request(path, {
      method,
      headers: Object.entries(all).flatMap(([name, value]): [string, string][] =>
        value === undefined ? [] : [[name, value]],
      ),
      ...(body !== undefined && { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    });
    const text = await response.text();
    const reply = (text.startsWith('{') ? JSON.parse(text) : {}) as Reply;
    return { status: response.status, headers: response.headers, text, reply };
  }
  return { ...owned, api, logs, send, lastBackup };
}

let example: ReturnType<typeof createExample>;
let titleId: string;
/** A series with seasons, for the routes that need one. */
let seriesId: string;
/** A title on the watchlist, for the route that orders it. */
let wantedId: string;

/** A series of two seasons that are out. */
async function addSeries() {
  const { id } = await example.addTitle({ kind: 'series', name: 'Orchard Street' });
  await giveSeasons(example.ports, id, seasonsTo(2));
  return id;
}
/** What the library starts with: a film seen once, a suggestion of it, and a taste rule. */
let known: { viewingId: string; suggestionId: string; changeId: string };

beforeEach(async () => {
  example = createExample();
  titleId = (await example.addTitle()).id;
  example.wait(1);
  const suggested = await example.suggest([{ titleId, reason: 'It is set by the sea.' }]);
  example.wait(1);
  await example.log([{ titleId, watchedOn: '2026-12-01', datePrecision: 'day', rating: 8 }]);
  const entry = await example.entry(titleId);
  const [change] = await example.changes();
  example.wait(1);
  await example.rule({ kind: 'avoid', text: 'no prequels' });
  example.wait(1);
  known = {
    viewingId: entry?.viewings[0]?.id ?? '',
    suggestionId: acceptedIn(suggested).suggestion?.id ?? '',
    changeId: change?.id ?? '',
  };
});

/** A body that each route with one accepts, and whether the route needs a key. */
const bodies: Record<string, { body: () => object; keyed: boolean }> = {
  'POST /api/catalogue/search': { body: () => ({ text: 'lantern' }), keyed: false },
  'POST /api/stubs/search': { body: () => ({ text: 'paper' }), keyed: false },
  'POST /api/new-seasons/search': { body: () => ({ limit: 5 }), keyed: false },
  'PATCH /api/stubs': { body: () => ({ stubs: [{ titleId, rating: 9 }] }), keyed: true },
  'POST /api/watchlist/order': { body: () => ({ titleIds: [wantedId] }), keyed: true },
  'POST /api/titles': { body: () => ({ kind: 'film', name: 'Lantern Bay' }), keyed: true },
  'POST /api/titles/link': {
    body: () => ({ titleId, provider: 'wikidata', externalId: 'Q900001' }),
    keyed: true,
  },
  'POST /api/titles/from-catalogues': {
    body: () => ({ kind: 'film', records: [{ provider: 'wikidata', externalId: 'Q900001' }] }),
    keyed: true,
  },
  'POST /api/viewings': { body: () => ({ viewings: [{ titleId }] }), keyed: true },
  'POST /api/viewings/finished-season': {
    body: () => ({ titleId: seriesId, seasonNumber: 1 }),
    keyed: true,
  },
  'POST /api/viewings/every-season': { body: () => ({ titleId: seriesId }), keyed: true },
  'PATCH /api/viewings': { body: () => ({ viewingId: known.viewingId, rating: 2 }), keyed: true },
  'DELETE /api/viewings': { body: () => ({ viewingId: known.viewingId }), keyed: true },
  'PATCH /api/suggestions': {
    body: () => ({ suggestions: [{ suggestionId: known.suggestionId, outcome: 'accepted' }] }),
    keyed: true,
  },
  'POST /api/taste-rules': { body: () => ({ kind: 'prefer', text: 'heists' }), keyed: true },
  'POST /api/changes/undo': { body: () => ({ changeId: known.changeId }), keyed: true },
  'PUT /api/preferences': { body: () => ({ timeZone: 'Europe/Helsinki' }), keyed: false },
};

const lists = ['GET /api/suggestions/open', 'GET /api/taste-rules', 'GET /api/changes'];
const reads = [
  ...lists,
  'GET /api/stubs/labels',
  'GET /api/titles/:id',
  'GET /api/titles/:id/listed',
];
const aboutTheInstance = ['GET /api/preferences', 'GET /api/about', 'GET /api/settings/backup'];
/** Tested with signing in, connecting apps and images: scripts/sign-in, scripts/connect, ../image. */
const testedElsewhere =
  /^\/api\/(export|import|delete-everything|auth|passkeys|sessions|sign-out|connected-apps|image)(\/|$)/;
/** What anyone may ask for. A route that is not here must be under /api, and so private. */
const publicRoutes = [
  'GET /health',
  'GET /manifest.webmanifest',
  'GET /source',
  'GET /source/licence',
  'ALL /authorize',
  'GET /authorize',
  'POST /authorize',
  'ALL /token',
  'ALL /register',
  'ALL /mcp',
  'ALL /.well-known/oauth-authorization-server',
  'ALL /.well-known/oauth-protected-resource/mcp',
];

const routesOf = ({ api }: ReturnType<typeof createExample>) => [
  ...new Set(
    api.routes
      .filter(({ path }) => !path.endsWith('/*'))
      .map(({ method, path }) => `${method} ${path}`),
  ),
];

describe('every route', () => {
  test('under /api needs a session unless it is for signing in, and is closed to other sites', async () => {
    const routes = routesOf(example).filter((route) => !publicRoutes.includes(route));
    expect(routes.length).toBeGreaterThan(Object.keys(bodies).length);
    for (const route of routes) {
      const [method = '', path = ''] = route.split(' ');
      expect(path).toMatch(/^\/api\//);
      const address = path.replace(/:\w+/g, nobody);
      const methods = method === 'ALL' ? ['GET', 'POST'] : [method];
      for (const each of methods) {
        const anonymous = await example.send(`${each} ${address}`, {
          headers: { Cookie: undefined },
        });
        if (!path.startsWith('/api/auth/')) {
          expect([route, anonymous.status]).toEqual([route, 401]);
          expect(anonymous.reply.error?.code).toBe('not_signed_in');
        }
        for (const site of ['cross-site', 'same-site']) {
          const { status, reply } = await example.send(`${each} ${address}`, {
            headers: { 'Sec-Fetch-Site': site },
          });
          expect([route, status, reply.error?.code]).toEqual([route, 403, 'wrong_origin']);
        }
        if (each === 'GET') continue;
        for (const Origin of ['https://elsewhere.example', 'null', undefined]) {
          const { status, reply } = await example.send(`${each} ${address}`, {
            headers: { Origin },
          });
          expect([route, status, reply.error?.code]).toEqual([route, 403, 'wrong_origin']);
        }
      }
    }
  });

  test('about the library or the instance is tested here', () => {
    const own = routesOf(example).filter(
      (route) => !publicRoutes.includes(route) && !testedElsewhere.test(route.split(' ')[1] ?? ''),
    );
    expect(own.sort()).toEqual([...Object.keys(bodies), ...reads, ...aboutTheInstance].sort());
  });
});

describe.each(Object.entries(bodies))('%s', (route, { body, keyed }) => {
  beforeEach(async () => {
    if (route.endsWith('-season')) seriesId = await addSeries();
    if (route.endsWith('/order')) {
      wantedId = (await example.addTitle({ name: 'Salt Orchard' })).id;
      await example.update([{ titleId: wantedId, status: 'want' }]);
    }
  });

  test('does what it is asked, and its answer is never stored', async () => {
    const { status, headers, reply } = await example.send(route, { body: body() });

    expect([status, reply.error]).toEqual([200, undefined]);
    expect(headers.get('Cache-Control')).toBe('no-store');
    expect(headers.get('X-Content-Type-Options')).toBe('nosniff');
  });

  test.each([
    ['an unknown field', () => ({ body: { ...body(), extra: 1 } })],
    ['no fields', () => ({ body: {} })],
    ['a list', () => ({ body: [body()] })],
    ['broken JSON', () => ({ body: '{"' })],
    ['no body', () => ({})],
    ['a form', () => ({ body: body(), headers: { 'Content-Type': 'text/plain' } })],
  ])('refuses %s and writes nothing', async (name, sent) => {
    // Every filter of a list may be left out.
    const isList = ['POST /api/stubs/search', 'POST /api/new-seasons/search'].includes(route);
    if (name === 'no fields' && isList) return;
    const before = await example.changes();

    const { status, reply } = await example.send(route, sent());

    expect([status, reply.error?.code]).toEqual([400, 'invalid_input']);
    expect(await example.changes()).toEqual(before);
  });

  test('refuses a body that is too large', async () => {
    const { status, reply } = await example.send(route, {
      body: { ...body(), text: 'x'.repeat(100 * 1024) },
    });

    expect([status, reply.error?.code]).toEqual([413, 'too_large']);
  });

  test.runIf(keyed)('needs a key, and does a request that is sent again once', async () => {
    const send = (key: string | undefined, sent = body()) =>
      example.send(route, { body: sent, headers: { 'Idempotency-Key': key } });

    expect((await send(undefined)).status).toBe(400);
    expect((await send('x'.repeat(201))).status).toBe(400);
    const sent = body();
    const first = await send('one', sent);
    const written = await example.changes();
    const second = await send('one', sent);

    expect(second.status).toBe(200);
    expect(second.reply).toEqual({ ...first.reply, isRepeat: true });
    expect(await example.changes()).toEqual(written);
    const other = await example.send('POST /api/titles', {
      body: { kind: 'series', name: 'Another' },
      headers: { 'Idempotency-Key': 'one' },
    });
    expect([other.status, other.reply.error?.code]).toEqual([409, 'key_reused']);
  });
});

describe('one title as the lists have it', () => {
  const listed = (id: string) => example.send(`GET /api/titles/${id}/listed`);

  test('is what a search of everything gives for it, with a dated viewing or none', async () => {
    const undated = (await example.addTitle({ name: 'Salt Orchard' })).id;
    await example.update([{ titleId: undated, status: 'want' }]);
    const { items } = (await example.send('POST /api/stubs/search', { body: {} })).reply;
    expect(items).toHaveLength(2);

    for (const item of items as { title: { id: string } }[]) {
      const { status, reply } = await listed(item.title.id);
      expect(status).toBe(200);
      expect(reply).toEqual(item);
    }
  });

  test('is null for a title with no stub, and for one that there is not', async () => {
    const bare = (await example.addTitle({ name: 'Salt Orchard' })).id;

    for (const id of [bare, nobody]) {
      const { status, text } = await listed(id);
      expect([status, text]).toEqual([200, 'null']);
    }
  });
});

describe('the seasons of a series', () => {
  const read = async (id: string) => (await example.send(`GET /api/titles/${id}`)).reply;

  test('are told of with the title, and finished one at a time or all at once', async () => {
    const id = await addSeries();
    expect(await read(id)).toMatchObject({
      seasonList: 'known',
      nextSeason: 1,
      unloggedSeasons: [1, 2],
      isUpToDate: false,
    });

    const finished = await example.send('POST /api/viewings/finished-season', {
      body: { titleId: id, seasonNumber: 1 },
    });
    expect(finished.reply).toMatchObject({ isRepeat: false, outcome: 'saved' });
    expect(await read(id)).toMatchObject({ nextSeason: 2, unloggedSeasons: [2] });

    await example.send('POST /api/viewings/every-season', { body: { titleId: id, rating: 8 } });
    expect(await read(id)).toMatchObject({
      nextSeason: null,
      unloggedSeasons: [],
      isUpToDate: true,
      stub: { ratedAfterSeason: 2 },
    });
    const { items } = (await example.send('POST /api/stubs/search', { body: { isUpToDate: true } }))
      .reply;
    expect(items).toMatchObject([{ isUpToDate: true, title: { id } }]);
  });

  test.for([
    ['finished-season', { seasonNumber: 2 }, 'not_next_season'],
    ['finished-season', { seasonNumber: 0 }, 'invalid_input'],
    ['every-season', { datePrecision: 'day' }, 'invalid_input'],
  ] as const)('%s with %o is refused with %s', async ([route, said, code]) => {
    const body = { titleId: await addSeries(), ...said };

    const { reply } = await example.send(`POST /api/viewings/${route}`, { body });

    expect(reply.error?.code).toBe(code);
  });

  test('are not guessed where they are missing, and a film has none', async () => {
    const { id } = await example.addTitle({ kind: 'series', name: 'Salt Road' });
    expect(await read(id)).toMatchObject({ seasonList: 'missing', nextSeason: null });
    expect(await read(titleId)).toMatchObject({
      seasonList: null,
      nextSeason: null,
      unloggedSeasons: [],
      isUpToDate: false,
    });

    const { status, reply } = await example.send('POST /api/viewings/finished-season', {
      body: { titleId: id, seasonNumber: 1 },
    });

    expect([status, reply.error?.code]).toEqual([409, 'seasons_missing']);
  });
});

describe('lists', () => {
  test.each(lists)(
    '%s gives pages that follow each other, and refuses what it does not know',
    async (route) => {
      await example.addTitle({ name: 'Second' }).then(async ({ id }) => {
        await example.log([{ titleId: id, watchedOn: '2026-11-01', datePrecision: 'day' }]);
        await example.suggest([{ titleId: id, reason: 'Why not.', despiteHistory: true }]);
        await example.rule({ kind: 'prefer', text: 'heists' });
      });

      const first = await example.send(`${route}?limit=1`);
      expect(first.reply.items).toHaveLength(1);
      const after = encodeURIComponent(first.reply.next ?? '');
      const second = await example.send(`${route}?limit=1&after=${after}`);
      const all = await example.send(route);

      expect(all.reply.items?.slice(0, 2)).toEqual([
        ...(first.reply.items ?? []),
        ...(second.reply.items ?? []),
      ]);
      expect(all.reply.next).toBeNull();
      for (const query of ['limit=51', 'after=x', 'limit=1&limit=2', 'search=private']) {
        const { status, reply } = await example.send(`${route}?${query}`);
        expect([query, status, reply.error?.code]).toEqual([query, 400, 'invalid_input']);
      }
    },
  );

  test('stubs are filtered and paged by a body, which keeps the search out of the address', async () => {
    const { id } = await example.addTitle({ name: 'Paper Harbour', kind: 'series' });
    await example.update([{ titleId: id, status: 'want', tags: ['cosy'] }]);
    const search = (body: object) => example.send('POST /api/stubs/search', { body });
    const namesIn = ({ items }: Reply) => items?.map(({ title }) => title.name);

    const first = (await search({ text: 'pap', limit: 1 })).reply;
    expect(namesIn(first)).toEqual(['The Paper Lighthouse']);
    const second = (await search({ text: 'pap', limit: 1, after: first.next })).reply;
    expect(namesIn(second)).toEqual(['Paper Harbour']);
    expect(second.next).toBeNull();
    expect(namesIn((await search({ statuses: ['want'], tag: 'cosy' })).reply)).toEqual([
      'Paper Harbour',
    ]);
    expect(namesIn((await search({ minRating: 8 })).reply)).toEqual(['The Paper Lighthouse']);
    expect((await search({ limit: 51 })).status).toBe(400);
    expect(JSON.stringify(example.logs)).not.toMatch(/pap|cosy/i);
  });

  test('stubs are sorted as the body asks, and an order that is not one is refused', async () => {
    const { id } = await example.addTitle({ name: 'Amber' });
    await example.update([{ titleId: id, status: 'want' }]);
    const search = (body: object) => example.send('POST /api/stubs/search', { body });

    const { reply } = await search({ order: 'name', limit: 1 });
    expect(reply.items?.map(({ title }) => title.name)).toEqual(['Amber']);
    const rest = (await search({ order: 'name', after: reply.next })).reply;
    expect(rest.items?.map(({ title }) => title.name)).toEqual(['The Paper Lighthouse']);
    expect((await search({ order: 'size' })).status).toBe(400);
  });

  test.each([
    ['text', { text: 'harb' }],
    ['kind', { kind: 'series' }],
    ['genre', { genre: 'crime' }],
    ['language', { language: 'fr' }],
    ['tag', { tag: 'cosy' }],
    ['status', { statuses: ['paused'] }],
    ['highest rating', { maxRating: 5 }],
    ['first day', { watchedFrom: '2026-12-05' }],
    ['days between', { watchedFrom: '2026-12-05', watchedTo: '2026-12-15' }],
  ])('stubs are filtered by %s', async (_case, filter) => {
    const { id } = await example.addTitle({
      name: 'Paper Harbour',
      kind: 'series',
      genres: ['crime'],
      originalLanguage: 'fr',
    });
    await example.log([
      { titleId: id, seasonNumber: 1, watchedOn: '2026-12-10', datePrecision: 'day' },
    ]);
    await example.update([{ titleId: id, status: 'paused', rating: 3, tags: ['cosy'] }]);

    const { reply } = await example.send('POST /api/stubs/search', { body: filter });

    expect(reply.items?.map(({ title }) => title.name)).toEqual(['Paper Harbour']);
  });

  test('stubs are filtered by the lowest rating and the last day', async () => {
    const { id } = await example.addTitle({ name: 'Paper Harbour' });
    await example.log([{ titleId: id, watchedOn: '2026-12-10', datePrecision: 'day', rating: 3 }]);

    for (const filter of [{ minRating: 8 }, { watchedTo: '2026-12-05' }]) {
      const { reply } = await example.send('POST /api/stubs/search', { body: filter });
      expect(reply.items?.map(({ title }) => title.id)).toEqual([titleId]);
    }
  });

  test('taste rules that are not active are listed apart', async () => {
    const { rule } = acceptedIn(await example.rule({ kind: 'avoid', text: 'gore', active: false }));

    const { reply } = await example.send('GET /api/taste-rules?active=false');

    expect(reply.items).toEqual([expect.objectContaining({ id: rule?.id, active: false })]);
  });
});

describe('reading', () => {
  test('a title comes with all there is about it, and its credits', async () => {
    await example.send('POST /api/titles/link', {
      body: { titleId, provider: 'wikidata', externalId: 'Q900001' },
    });

    const { status, reply } = await example.send(`GET /api/titles/${titleId}`);

    expect(status).toBe(200);
    expect(reply).toMatchObject({
      title: { id: titleId, source: 'wikidata' },
      stub: { titleId, rating: 8 },
      viewings: [{ id: known.viewingId }],
      suggestions: [{ id: known.suggestionId }],
      credits: [{ name: 'Wikidata', url: 'https://www.wikidata.org/wiki/Q900001' }],
    });
  });

  test('what is not a field of the address is refused', async () => {
    for (const path of [`titles/${titleId}`, 'stubs/labels']) {
      const { status, reply } = await example.send(`GET /api/${path}?include=viewings`);
      expect([path, status, reply.error?.code]).toEqual([path, 400, 'invalid_input']);
    }
    const written = await example.send('PATCH /api/stubs?dryRun=true', {
      body: { stubs: [{ titleId, rating: 9 }] },
    });
    expect(written.status).toBe(400);
  });

  test.for([nobody, 'private-title'])('there is no title %s', async (id) => {
    const { status, reply } = await example.send(`GET /api/titles/${id}`);

    expect([status, reply.error?.code]).toEqual([404, 'title_not_found']);
    expect(JSON.stringify(example.logs)).not.toContain(id);
  });

  test('new seasons are listed with their series, but not those of a dropped one', async () => {
    const season = { number: 2, name: null, episodeCount: 6, premieredOn: '2027-02-01' };
    const series = await seriesWithSeasons([season]);
    const search = async () =>
      (await example.send('POST /api/new-seasons/search', { body: {} })).reply;

    expect((await search()).items).toMatchObject([
      { title: { name: 'Paper Harbour', hasImage: false }, colour: null, season, isDue: true },
    ]);
    await example.update([{ titleId: series.id, status: 'dropped' }]);
    expect(await search()).toEqual({ items: [], next: null });
  });

  test('new seasons come in pages that follow each other, of at most fifty', async () => {
    const seasons = [2, 3].map((number) => ({
      number,
      name: null,
      episodeCount: null,
      premieredOn: `2027-0${number}-01`,
    }));
    await seriesWithSeasons(seasons);
    const search = (body: object) => example.send('POST /api/new-seasons/search', { body });

    const first = (await search({ limit: 1 })).reply;
    const second = (await search({ limit: 1, after: first.next })).reply;

    expect([first, second].map(({ items }) => items?.[0]?.season.number)).toEqual([3, 2]);
    expect(second.next).toBeNull();
    for (const refused of [{ limit: 51 }, { after: 'x' }]) {
      const { status, reply } = await search(refused);
      expect([status, reply.error?.code]).toEqual([400, 'invalid_input']);
    }
  });

  test('the labels in use are counted', async () => {
    await example.update([{ titleId, tags: ['cosy'] }]);

    const { status, reply } = await example.send('GET /api/stubs/labels');

    expect(status).toBe(200);
    expect(reply).toEqual({ genres: [], tags: [{ name: 'cosy', titles: 1 }], languages: [] });
  });

  test('a recent change names its title', async () => {
    const { reply } = await example.send('GET /api/changes');

    const named = reply.items?.map(({ entity, title }) => [entity, title?.name ?? null]);
    expect(named).toContainEqual(['viewing', 'The Paper Lighthouse']);
    expect(named?.[0]).toEqual(['taste_rule', null]);
  });

  test('a catalogue search names the one that is down, and what the library has', async () => {
    await example.send('POST /api/titles/link', {
      body: { titleId, provider: 'wikidata', externalId: 'Q900001' },
    });

    const { status, reply } = await example.send('POST /api/catalogue/search', {
      body: { text: 'lantern' },
    });

    expect(status).toBe(200);
    expect(reply).toMatchObject({
      matches: [{ name: 'Lantern Bay', held: { titleId, status: 'watched' } }],
      failures: [{ provider: 'tvmaze', reason: 'unavailable' }],
    });
    expect(JSON.stringify(example.logs)).not.toMatch(/lantern/i);
  });
});

describe('writing', () => {
  test('is recorded as done by the owner', async () => {
    await example.send('PATCH /api/stubs', { body: { stubs: [{ titleId, rating: 9 }] } });
    await example.send('POST /api/titles/link', {
      body: { titleId, provider: 'wikidata', externalId: 'Q900001' },
    });

    const [linked, updated] = await example.changes();
    for (const change of [linked, updated]) {
      expect(change).toMatchObject({ actor: 'owner', clientName: null });
    }
  });

  test('a key of the owner is not the same key of a connected app', async () => {
    const stubs = [{ titleId, rating: 9 }];
    const app = {
      actor: 'assistant',
      clientId: 'app',
      clientName: 'App',
      begunAt: new Date(0),
      key: 'one',
    } as const;
    await example.update([{ titleId, rating: 2 }], app);

    const { status, reply } = await example.send('PATCH /api/stubs', {
      body: { stubs },
      headers: { 'Idempotency-Key': 'one' },
    });

    expect([status, reply.isRepeat]).toEqual([200, false]);
    expect((await example.entry(titleId))?.stub?.rating).toBe(9);
  });

  test('a conflict answers with the record as it is now', async () => {
    const seen = await example.entry(titleId).then((entry) => entry?.stub);
    await example.update([{ titleId, rating: 3 }], owner);
    const { stub } = (await example.entry(titleId)) ?? {};

    const { status, reply } = await example.send('PATCH /api/stubs', {
      body: { stubs: [{ titleId, seen: { id: seen?.id, version: seen?.version }, rating: 9 }] },
    });

    expect(status).toBe(409);
    expect(reply).toEqual({
      error: {
        code: 'conflict',
        message: 'The library has changed, so nothing was written.',
        current: [{ entity: 'stub', record: JSON.parse(JSON.stringify(stub)) }],
        blockedBy: null,
      },
    });
    expect(example.logs.at(-1)).toMatchObject({ status: 409, errorCode: 'conflict' });
  });

  test('a batch says what became of each item, in order', async () => {
    const { status, reply } = await example.send('POST /api/viewings', {
      body: {
        viewings: [
          { titleId },
          { titleId: nobody },
          { titleId, seasonNumber: 1 },
          { titleId, watchedOn: '2026-12-25', datePrecision: 'day' },
        ],
      },
    });

    expect(status).toBe(207);
    expect(reply.error).toMatchObject({ code: 'not_all_saved', isRepeat: false });
    const items: { code?: string; outcome?: string; message?: string }[] = reply.error?.items;
    expect(items.map((item) => item.code ?? item.outcome)).toEqual([
      'saved',
      'title_not_found',
      'season_not_allowed',
      'date_in_future',
    ]);
    expect(items.map(({ message }) => typeof message)).toEqual([
      'undefined',
      ...Array(3).fill('string'),
    ]);
    expect(example.logs.at(-1)).toMatchObject({ errorCode: 'not_all_saved' });
  });

  test('a batch that is refused whole is no success either', async () => {
    const { status, reply } = await example.send('POST /api/viewings', {
      body: { viewings: [{ titleId: nobody }, { titleId, seasonNumber: 1 }] },
    });

    expect([status, reply.error?.code]).toEqual([207, 'not_all_saved']);
    expect(reply.items).toBeUndefined();
  });

  test('a batch holds at most 25 items', async () => {
    const viewings = Array(26).fill({ titleId });

    const { status } = await example.send('POST /api/viewings', { body: { viewings } });

    expect(status).toBe(400);
  });

  test.for([
    ['POST /api/viewings', () => ({ viewings: [{ titleId: nobody }] }), 404, 'title_not_found'],
    [
      'POST /api/viewings',
      () => ({ viewings: [{ titleId, watchedOn: '2026-12-25', datePrecision: 'day' }] }),
      422,
      'date_in_future',
    ],
    ['DELETE /api/viewings', () => ({ viewingId: nobody }), 404, 'viewing_not_found'],
    ['PATCH /api/viewings', () => ({ viewingId: nobody, rating: 2 }), 404, 'viewing_not_found'],
    [
      'POST /api/titles',
      () => ({ kind: 'film', name: 'the paper lighthouse' }),
      409,
      'title_exists',
    ],
    ['POST /api/changes/undo', () => ({ changeId: nobody }), 404, 'change_not_found'],
  ] as const)(
    '%s with one item answers with its status: %i',
    async ([route, body, status, code]) => {
      const sent = await example.send(route, { body: body() });

      expect([sent.status, sent.reply.error?.code]).toEqual([status, code]);
      expect(sent.reply.error?.message).toEqual(expect.any(String));
    },
  );

  test('what was just saved can be undone by its write ID', async () => {
    const before = await example.entry(titleId);
    const saved = await example.send('POST /api/viewings', { body: { viewings: [{ titleId }] } });

    const { status } = await example.send('POST /api/changes/undo', {
      body: { writeId: saved.reply.items?.[0]?.writeId },
    });

    expect(status).toBe(200);
    expect((await example.entry(titleId))?.viewings).toEqual(before?.viewings);
  });

  test('linking takes the records of a match, as the screen sends them', async () => {
    const records = [{ provider: 'wikidata', externalId: 'Q900001' }];

    const { status } = await example.send('POST /api/titles/link', { body: { titleId, records } });

    expect(status).toBe(200);
  });

  test('linking says what is in the way', async () => {
    const link = (body: object) =>
      example.send('POST /api/titles/link', {
        body: { titleId, provider: 'wikidata', externalId: 'Q900001', ...body },
      });

    const missing = await link({ externalId: 'Q900009' });
    expect([missing.status, missing.reply.error?.code]).toEqual([404, 'record_not_found']);
    const down = await link({ provider: 'tvmaze', externalId: '1' });
    expect([down.status, down.reply.error?.code]).toEqual([502, 'catalogue_failed']);
    const { id: series } = await example.addTitle({ name: 'A series', kind: 'series' });
    const wrong = await link({ titleId: series });
    expect([wrong.status, wrong.reply.error?.code]).toEqual([409, 'kind_differs']);
    await link({});
    const { id: other } = await example.addTitle({ name: 'Another' });
    const held = await link({ titleId: other });
    expect([held.status, held.reply.error?.code]).toEqual([409, 'held_by_another']);
    expect(held.reply.error?.current[0].record.id).toBe(titleId);
    expect(example.logs.at(-1)).toMatchObject({ errorCode: 'held_by_another' });
    expect((await link({ provider: 'tmdb' })).status).toBe(400);
  });

  test('a link that loses a race answers with the title as it is now', async () => {
    const { library } = example.ports;
    const { save } = library;
    library.save = async (...writes) => {
      library.save = save;
      await example.send('POST /api/titles/link', {
        body: { titleId, provider: 'wikidata', externalId: 'Q900001' },
      });
      return save(...writes);
    };

    const { status, reply } = await example.send('POST /api/titles/link', {
      body: { titleId, provider: 'wikidata', externalId: 'Q900001' },
    });

    expect([status, reply.error?.code]).toEqual([409, 'conflict']);
    expect(reply.error?.current).toEqual([
      { entity: 'title', record: expect.objectContaining({ id: titleId, source: 'wikidata' }) },
    ]);
  });
});

describe('settings', () => {
  const timeZone = async () => (await example.send('GET /api/preferences')).reply['timeZone'];

  test('the time zone is what the instance was set up with, until another is chosen', async () => {
    expect(await timeZone()).toBe('UTC');

    await example.send('PUT /api/preferences', { body: { timeZone: 'Pacific/Kiritimati' } });

    expect(await timeZone()).toBe('Pacific/Kiritimati');
    // It is 24 December in UTC, and the next day there.
    const log = (watchedOn: string) =>
      example.send('POST /api/viewings', {
        body: { viewings: [{ titleId, watchedOn, datePrecision: 'day' }] },
      });
    expect((await log('2026-12-25')).status).toBe(200);
    expect((await log('2026-12-26')).reply.error?.code).toBe('date_in_future');
  });

  test('another time zone leaves the days that were logged as they are', async () => {
    const before = await example.entry(titleId);

    await example.send('PUT /api/preferences', { body: { timeZone: 'Pacific/Pago_Pago' } });

    expect(await example.entry(titleId)).toEqual(before);
  });

  test.each([['Middle/Earth'], ['+02:00'], [''], [null], [7], ['x'.repeat(5000)]])(
    'refuses %s as a time zone, and keeps the one there was',
    async (wrong) => {
      const { status, reply } = await example.send('PUT /api/preferences', {
        body: { timeZone: wrong },
      });

      expect([status, reply.error?.code]).toEqual([400, 'invalid_input']);
      expect(await timeZone()).toBe('UTC');
    },
  );

  test('says which version runs, where facts come from and how the last jobs went', async () => {
    const { headers, reply } = await example.send('GET /api/about');

    expect(headers.get('Cache-Control')).toBe('no-store');
    expect(reply['version']).toMatch(/^\d+\.\d+\.\d+$/);
    expect(reply['sources']).toEqual([
      expect.objectContaining({ name: 'Wikidata', licence: 'CC0-1.0' }),
      expect.objectContaining({ name: 'TVmaze', url: 'https://www.tvmaze.com/' }),
    ]);
    expect(reply['jobs']).toEqual([]);

    const run = {
      name: 'season_refresh',
      startedAt: new Date(1),
      finishedAt: new Date(2),
      done: 12,
      failed: 1,
      errorCode: 'passed_over',
    } as const;
    const state = { ...run, stepId: 'one', position: 'private', stepsBegun: 1 };
    await example.jobs.save(state, null, new Date(2));

    // Not where the job had got to, which is the ID of a title.
    expect((await example.send('GET /api/about')).reply['jobs']).toEqual([
      JSON.parse(JSON.stringify(run)),
    ]);
  });

  test('the last backup is told as a time and whether it is overdue, and nothing else', async () => {
    const { status, reply } = await example.send('GET /api/settings/backup');

    expect(status).toBe(200);
    expect(reply).toEqual({ takenAt: null, isOverdue: true });
  });

  test.each([
    [1, false],
    [20, true],
  ])('a backup taken %i days ago is told with its time, overdue: %s', async (days, isOverdue) => {
    const takenAt = new Date(example.ports.now().getTime() - days * 24 * 60 * 60_000);
    example.lastBackup.takenAt = takenAt;

    const { reply } = await example.send('GET /api/settings/backup');

    expect(reply).toEqual({ takenAt: takenAt.toISOString(), isOverdue });
  });

  test.each(aboutTheInstance)('%s takes nothing in its address', async (route) => {
    const { status, reply } = await example.send(`${route}?search=private`);

    expect([status, reply.error?.code]).toEqual([400, 'invalid_input']);
  });
});

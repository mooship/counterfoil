import { afterAll, beforeAll, expect, test } from 'vitest';
import { createInMemoryCatalogue } from '#application/in-memory/catalogue.ts';
import type { CatalogueTitle } from '#application/ports/catalogue-provider.ts';
import { recordSuggestions } from '#application/record-suggestions.ts';
import { recordSuggestionsSchema } from '#domain/record-suggestions.ts';
import { sha256 } from '#infrastructure/sha-256.ts';
import { createInstance, newDevice, seedPasskey } from '../sign-in/instance.ts';
import { createExamples, saveAll } from './examples.ts';
import { createD1Storage, createTestIds, openD1Storage } from './storage-under-test.ts';
import { watch } from './watched-d1.ts';

const QUERY_LIMIT = 50;

let local: Awaited<ReturnType<typeof openD1Storage>>;

beforeAll(async () => {
  local = await openD1Storage();
}, 30_000);

afterAll(() => local.close());

type Item = { records: { record: { id: string } }[]; writeId: string };
/** A write of one thing answers with an item, and any other with a list. */
type Reply = Item & { items: Item[] };

const record: CatalogueTitle = {
  externalId: 'Q900001',
  kind: 'series',
  name: 'Lantern Bay',
  originalName: null,
  alternativeNames: [],
  year: 1987,
  endYear: null,
  runtimeMinutes: null,
  originalLanguage: null,
  overview: null,
  imageRef: null,
  seasons: [],
  genres: ['drama'],
  externalIds: [{ provider: 'wikidata', externalId: 'Q900001' }],
  source: 'wikidata',
  sourceLicence: 'CC0-1.0',
};

const other: CatalogueTitle = {
  ...record,
  externalId: 'Q900002',
  name: 'Paper Harbour',
  externalIds: [{ provider: 'wikidata', externalId: 'Q900002' }],
};
const show: CatalogueTitle = {
  ...other,
  externalId: '900002',
  externalIds: [{ provider: 'tvmaze', externalId: '900002' }],
  source: 'tvmaze',
  sourceLicence: 'CC-BY-SA-4.0',
};

test('no request of the app needs more than half of the queries allowed', async () => {
  const watched = watch(local.d1);
  const instance = createInstance(watched.d1, {
    catalogues: {
      wikidata: createInMemoryCatalogue([record, other]),
      tvmaze: createInMemoryCatalogue([show], { id: 'tvmaze' }),
    },
  });
  const { cookie } = await seedPasskey(local.d1, newDevice(), {
    name: 'Phone',
    now: instance.now(),
  });
  await local.d1.prepare('UPDATE sessions SET expires_at = expires_at * 2').run();
  const counts: Record<string, number> = {};
  let keys = 0;
  const ask = async (route: string, body?: object, name = route): Promise<Reply> => {
    const [method = '', path = ''] = route.split(' ');
    // A session is renewed once a day, which costs a query more.
    instance.pass(25 * 60 * 60 * 1000);
    keys += 1;
    watched.ran.length = 0;
    const headers = { 'Idempotency-Key': String(keys) };
    const response = await instance.send(method, path, { cookie, body, headers });
    counts[name] = watched.ran.length;
    expect([route, response.status]).toEqual([route, 200]);
    return (await response.json()) as Reply;
  };
  const idIn = ({ records }: Reply) => records[0]?.record.id ?? '';

  const added = await ask('POST /api/titles', { kind: 'series', name: 'Title 0' });
  const make = createExamples();
  const others = Array.from({ length: 24 }, (_, place) =>
    make.title({ kind: 'series', name: `Title ${place + 1}` }),
  );
  await saveAll(
    createD1Storage(local.d1).library,
    others.map((title) => make.creation({ title })),
  );
  const titleIds = [idIn(added), ...others.map(({ id }) => id)];
  const [titleId = ''] = titleIds;
  const each = (fields: object) => titleIds.map((id) => ({ titleId: id, ...fields }));
  const day = { watchedOn: '2026-12-01', datePrecision: 'day' };
  // Only an assistant suggests anything, so there is no route for it.
  const suggested = await recordSuggestions(
    {
      ...createD1Storage(local.d1),
      newId: createTestIds(),
      now: () => new Date(instance.now()),
      hash: sha256,
    },
    recordSuggestionsSchema.parse({ suggestions: each({ reason: 'It is short.' }) }),
    { actor: 'assistant', clientId: 'app', clientName: 'App', begunAt: new Date(0) },
  );
  const suggestions = (suggested.ok ? suggested.items : []).flatMap((item) =>
    item.ok ? [{ suggestionId: item.records[0]?.record.id, outcome: 'accepted' }] : [],
  );
  expect(suggestions).toHaveLength(25);

  await ask('GET /api/suggestions/open?limit=50');
  await ask('PATCH /api/suggestions', { suggestions });
  await ask('POST /api/viewings', { viewings: each({ seasonNumber: 1, ...day }) });
  await ask('PATCH /api/stubs', { stubs: each({ tags: ['cosy', 'rainy'] }) });
  const link = { titleId, provider: 'wikidata', externalId: 'Q900001' };
  await ask('POST /api/titles/link', link);
  await ask('POST /api/titles/from-catalogues', {
    kind: 'series',
    records: [
      { provider: 'wikidata', externalId: 'Q900002' },
      { provider: 'tvmaze', externalId: '900002' },
    ],
  });
  await ask('POST /api/catalogue/search', { text: 'lantern' });
  await ask('POST /api/taste-rules', { kind: 'avoid', text: 'no prequels' });
  await ask('GET /api/taste-rules?limit=50');
  await ask('POST /api/stubs/search', { text: 'title', tag: 'cosy', limit: 50 });
  await ask(`GET /api/titles/${titleId}`, undefined, 'GET /api/titles/:id');
  await ask(`GET /api/titles/${titleId}/listed`, undefined, 'GET /api/titles/:id/listed');
  await ask('GET /api/stubs/labels');
  await ask('POST /api/new-seasons/search', {});
  await ask('GET /api/changes?limit=50');
  const one = { viewings: [{ titleId, seasonNumber: 2 }] };
  const { items } = await ask('POST /api/viewings', one, 'POST /api/viewings, one');
  await ask('POST /api/changes/undo', { writeId: items[0]?.writeId });
  const { viewings } = (await ask(
    `GET /api/titles/${titleId}`,
    undefined,
    'GET /api/titles/:id',
  )) as unknown as { viewings: { id: string }[] };
  await ask('DELETE /api/viewings', { viewingId: viewings[0]?.id });

  expect(counts).toEqual({
    'DELETE /api/viewings': 17,
    'GET /api/changes?limit=50': 4,
    'GET /api/stubs/labels': 5,
    'GET /api/suggestions/open?limit=50': 3,
    'GET /api/taste-rules?limit=50': 3,
    'GET /api/titles/:id': 9,
    'GET /api/titles/:id/listed': 4,
    'PATCH /api/stubs': 15,
    'PATCH /api/suggestions': 16,
    'POST /api/catalogue/search': 6,
    'POST /api/changes/undo': 19,
    'POST /api/new-seasons/search': 4,
    'POST /api/stubs/search': 5,
    'POST /api/taste-rules': 9,
    'POST /api/titles': 11,
    'POST /api/titles/from-catalogues': 18,
    'POST /api/titles/link': 21,
    'POST /api/viewings': 16,
    'POST /api/viewings, one': 18,
  });
  for (const count of Object.values(counts)) expect(count).toBeLessThanOrEqual(QUERY_LIMIT / 2);
});

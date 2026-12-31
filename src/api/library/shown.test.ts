import { expect, test } from 'vitest';
import type { ConnectPorts } from '#application/connected-apps/ports.ts';
import { createInMemoryCatalogue } from '#application/in-memory/catalogue.ts';
import { createInMemoryImages } from '#application/in-memory/images.ts';
import { createInMemoryCopy } from '#application/in-memory/library-copy.ts';
import { createClosedImport } from '#application/in-memory/library-import.ts';
import { createTestLibrary } from '#application/in-memory/use-cases.ts';
import type { CatalogueTitle } from '#application/ports/catalogue-provider.ts';
import type { HealthPorts } from '#application/ports/health.ts';
import { createApi } from '../api.ts';

const address = 'https://static.tvmaze.com/uploads/images/medium_portrait/1/1.jpg';

const record: CatalogueTitle = {
  externalId: '900001',
  kind: 'series',
  name: 'Lantern Bay',
  originalName: null,
  alternativeNames: [],
  year: 1987,
  endYear: null,
  runtimeMinutes: null,
  originalLanguage: null,
  overview: null,
  imageRef: address,
  seasons: [],
  genres: [],
  externalIds: [{ provider: 'tvmaze', externalId: '900001' }],
  source: 'tvmaze',
  sourceLicence: 'CC-BY-SA-4.0',
};

function setUp() {
  const owned = createTestLibrary();
  const api = createApi({
    instance: {
      instanceName: 'Stubs',
      publicOrigin: 'https://stubs.example',
      sourceUrl: 'https://github.com/mooship/counterfoil',
      // Signs in whoever sends a cookie. How signing in works is tested in scripts/sign-in.
      ports: {
        secrets: { hash: async (token: string) => token },
        store: { findSession: async () => ({ id: 'session-1', updatedAt: new Date(0) }) },
        now: () => new Date(0),
      } as unknown as ConnectPorts,
      library: {
        ...owned.ports,
        seasons: owned.seasons,
        catalogues: {
          wikidata: createInMemoryCatalogue([]),
          tvmaze: createInMemoryCatalogue([record], { id: 'tvmaze' }),
        },
      },
      settings: { ...owned.ports, jobs: owned.jobs, backups: { readTakenAt: async () => null } },
      health: {} as HealthPorts,
      copy: createInMemoryCopy().copy,
      imports: createClosedImport(),
      deletion: { deleteEverything: async () => false },
      images: createInMemoryImages(),
      oauth: { answer: async () => new Response(null) },
      loadPage: async () => '',
      allowAttempt: async () => true,
      allowMcpRequest: async () => true,
    },
    log: () => {},
    now: () => 0,
    newRequestId: () => 'request-1',
  });
  let keys = 0;
  async function send(route: string, body?: object) {
    const [method = '', path = ''] = route.split(' ');
    keys += 1;
    const response = await api.request(path, {
      method,
      headers: {
        Cookie: '__Host-session=example',
        Origin: 'https://stubs.example',
        'Content-Type': 'application/json',
        'Idempotency-Key': String(keys),
      },
      ...(body && { body: JSON.stringify(body) }),
    });
    return { status: response.status, text: await response.text() };
  }
  return { ...owned, send };
}

test('no answer of the library gives the address of an image, only whether there is one', async () => {
  const { send, suggest, addTitle } = setUp();
  const answers: Record<string, string> = {};
  const ask = async (name: string, status: number, route: string, body?: object) => {
    const answer = await send(route, body);
    expect([name, answer.status]).toEqual([name, status]);
    answers[name] = answer.text;
    return JSON.parse(answer.text);
  };
  const fromCatalogue = { kind: 'series', records: [{ provider: 'tvmaze', externalId: '900001' }] };
  const added = await ask('added', 200, 'POST /api/titles/from-catalogues', fromCatalogue);
  const titleId: string = added.records[0].record.id;
  await suggest([{ titleId, reason: 'It is set by the sea.' }]);

  await ask('suggestions', 200, 'GET /api/suggestions/open');
  await ask('held already', 409, 'POST /api/titles/from-catalogues', fromCatalogue);
  const viewing = { titleId, seasonNumber: 1 };
  await ask('watched', 200, 'POST /api/viewings', { viewings: [viewing] });
  await ask('list', 200, 'POST /api/stubs/search', {});
  await ask('page', 200, `GET /api/titles/${titleId}`);
  await ask('changes', 200, 'GET /api/changes');
  const { id: typed } = await addTitle({ kind: 'series', name: 'Paper Harbour' });
  const link = { titleId: typed, provider: 'tvmaze', externalId: '900001' };
  await ask('refused link', 409, 'POST /api/titles/link', link);
  const several = { viewings: [viewing, { titleId: typed }] };
  await ask('part of a batch', 207, 'POST /api/viewings', several);

  for (const [name, text] of Object.entries(answers)) {
    expect(text, name).not.toContain('imageRef');
    expect(text, name).not.toContain('tvmaze.com/uploads');
  }
  for (const name of ['added', 'suggestions', 'list', 'page', 'changes']) {
    expect(answers[name], name).toContain('"hasImage":true');
  }
});

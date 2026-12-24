import { describe, expect, test } from 'vitest';
import type { Title } from '#domain/title.ts';
import { createInMemoryCatalogue } from './in-memory/catalogue.ts';
import { createInMemoryStorage } from './in-memory/storage.ts';
import { type LinkRequest, linkTitle } from './link-title.ts';
import type { CatalogueTitle } from './ports/catalogue-provider.ts';

const then = new Date('2030-01-01T00:00:00Z');
const now = new Date('2030-02-01T00:00:00Z');
const { signal } = new AbortController();

const record: CatalogueTitle = {
  externalId: 'Q900001',
  kind: 'film',
  name: 'The Paper Lighthouse',
  originalName: 'Kami no Tōdai',
  alternativeNames: ['Paper Light'],
  year: 1987,
  endYear: null,
  runtimeMinutes: 91,
  originalLanguage: 'ja',
  overview: 'A keeper folds a light out of paper.',
  imageRef: null,
  seasons: [],
  genres: ['drama'],
  externalIds: [
    { provider: 'imdb', externalId: 'tt9900001' },
    { provider: 'wikidata', externalId: 'Q900001' },
  ],
  source: 'wikidata',
  sourceLicence: 'CC0-1.0',
};

async function setUp({ isDown = false, records = [record] } = {}) {
  let count = 0;
  const newId = () => `01900000-0000-7000-8000-${String(++count).padStart(12, '0')}`;
  const { library, changeLog } = createInMemoryStorage(newId);

  async function add(values: Partial<Title> = {}): Promise<Title> {
    const title: Title = {
      id: newId(),
      createdAt: then,
      updatedAt: then,
      kind: 'film',
      name: 'paper lighthouse',
      originalName: null,
      alternativeNames: [],
      year: null,
      endYear: null,
      runtimeMinutes: null,
      originalLanguage: null,
      overview: null,
      imageRef: null,
      genres: [],
      externalIds: [],
      source: 'manual',
      sourceLicence: null,
      refreshedAt: null,
      ...values,
    };
    await library.save([
      {
        changes: [
          {
            id: newId(),
            actor: 'owner',
            clientName: null,
            operation: 'add_title',
            createdAt: then,
            entity: 'title',
            before: null,
            after: title,
          },
        ],
      },
    ]);
    return title;
  }

  const deps = {
    library,
    catalogue: createInMemoryCatalogue(records, { isDown }),
    newId,
    now: () => now,
  };
  const link = (values: Pick<LinkRequest, 'titleId'> & Partial<LinkRequest>) =>
    linkTitle(
      deps,
      { externalId: record.externalId, actor: 'owner', clientName: null, ...values },
      signal,
    );
  const stored = async (id: string) => (await library.findEntries([id]))[0]?.title;
  return { library, changeLog, add, link, stored, deps };
}

describe('linking a manual title', () => {
  test('fills what was empty, and records where it came from', async () => {
    const { add, link, stored, changeLog } = await setUp();
    const title = await add();

    const result = await link({ titleId: title.id });

    const linked = {
      ...title,
      originalName: 'Kami no Tōdai',
      alternativeNames: ['The Paper Lighthouse', 'Paper Light'],
      year: 1987,
      runtimeMinutes: 91,
      originalLanguage: 'ja',
      overview: 'A keeper folds a light out of paper.',
      genres: ['drama'],
      externalIds: record.externalIds,
      source: 'wikidata',
      sourceLicence: 'CC0-1.0',
      refreshedAt: now,
      updatedAt: now,
    };
    expect(result).toEqual({ ok: true, title: linked });
    expect(await stored(title.id)).toEqual(linked);
    const changes = await changeLog.listChanges({ recordId: title.id }, { limit: 10 });
    expect(changes.items[0]).toMatchObject({
      operation: 'link_title',
      actor: 'owner',
      before: title,
      after: linked,
    });
  });

  test('never changes what the owner typed', async () => {
    const { add, link } = await setUp();
    const typed = {
      name: 'My lighthouse film',
      originalName: 'Mine',
      year: 1986,
      endYear: 1986,
      runtimeMinutes: 100,
      originalLanguage: 'ko',
      overview: 'The one with the lamp.',
      imageRef: 'mine/1',
      genres: ['rainy day'],
      externalIds: [{ provider: 'imdb', externalId: 'tt0000009' }],
    };
    const title = await add({ ...typed, alternativeNames: ['The lamp one'] });

    const result = await link({ titleId: title.id });

    expect(result).toMatchObject({
      ok: true,
      title: {
        ...typed,
        alternativeNames: ['The lamp one', 'The Paper Lighthouse', 'Kami no Tōdai', 'Paper Light'],
        externalIds: [
          { provider: 'imdb', externalId: 'tt0000009' },
          { provider: 'wikidata', externalId: 'Q900001' },
        ],
      },
    });
  });

  test('again to the same record changes nothing', async () => {
    const { add, link, changeLog } = await setUp();
    const title = await add();
    const first = await link({ titleId: title.id });

    expect(await link({ titleId: title.id })).toEqual(first);
    expect((await changeLog.listChanges({}, { limit: 10 })).items).toHaveLength(2);
  });
});

describe('linking is refused', () => {
  test('for a title or a record that is not there', async () => {
    const { add, link } = await setUp();
    const title = await add();

    expect(await link({ titleId: 'nothing' })).toEqual({ ok: false, problem: 'no_title' });
    expect(await link({ titleId: title.id, externalId: 'Q999999' })).toEqual({
      ok: false,
      problem: 'no_record',
    });
  });

  test('for a title already linked to another record', async () => {
    const { add, link, stored } = await setUp();
    const title = await add({ externalIds: [{ provider: 'wikidata', externalId: 'Q1' }] });

    expect(await link({ titleId: title.id })).toEqual({ ok: false, problem: 'already_linked' });
    expect(await stored(title.id)).toEqual(title);
  });

  test('for a film and a series', async () => {
    const { add, link } = await setUp();
    const title = await add({ kind: 'series' });

    expect(await link({ titleId: title.id })).toEqual({ ok: false, problem: 'kind_differs' });
  });

  test('for a record that another title has, which is named', async () => {
    const { add, link } = await setUp();
    const other = await add({ externalIds: [{ provider: 'imdb', externalId: 'tt9900001' }] });
    const title = await add();

    expect(await link({ titleId: title.id })).toEqual({
      ok: false,
      problem: 'held_by_another',
      titleId: other.id,
    });
  });

  test('if the title changed in the meantime', async () => {
    const { add, deps, stored } = await setUp();
    const title = await add();
    const library = {
      ...deps.library,
      save: async () => ({
        outcome: 'done' as const,
        results: [{ saved: false as const, current: [] }],
      }),
    };

    const result = await linkTitle(
      { ...deps, library },
      { titleId: title.id, externalId: record.externalId, actor: 'owner', clientName: null },
      signal,
    );

    expect(result).toEqual({ ok: false, problem: 'conflict' });
    expect(await stored(title.id)).toEqual(title);
  });
});

test.each([
  ['a year no number can hold exactly', { year: 1e20 }],
  ['a name too long', { name: 'x'.repeat(501) }],
])('a record with %s is the provider failing', async (_case, values) => {
  const { add, link, stored } = await setUp({ records: [{ ...record, ...values }] });
  const title = await add();

  expect(await link({ titleId: title.id })).toEqual({
    ok: false,
    problem: 'provider_failed',
    provider: 'wikidata',
    reason: 'bad_response',
  });
  expect(await stored(title.id)).toEqual(title);
});

test('a provider that fails is named, and the library carries on', async () => {
  const { add, link, stored, library } = await setUp({ isDown: true });
  const title = await add();

  expect(await link({ titleId: title.id })).toEqual({
    ok: false,
    problem: 'provider_failed',
    provider: 'wikidata',
    reason: 'unavailable',
  });
  expect(await stored(title.id)).toEqual(title);
  const listed = await library.matchNames(['paper lighthouse']);
  expect(listed[0]?.entries).toHaveLength(1);
});

test('a bug in a provider is not passed off as the provider failing', async () => {
  const { add, deps } = await setUp();
  const title = await add();
  const bug = new Error('A bug');
  const catalogue = { ...deps.catalogue, getTitle: () => Promise.reject(bug) };

  const result = linkTitle(
    { ...deps, catalogue },
    { titleId: title.id, externalId: record.externalId, actor: 'owner', clientName: null },
    signal,
  );

  await expect(result).rejects.toBe(bug);
});

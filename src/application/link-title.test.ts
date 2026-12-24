import { describe, expect, test } from 'vitest';
import type { Change } from '#domain/change.ts';
import type { Title } from '#domain/title.ts';
import { createInMemoryCatalogue } from './in-memory/catalogue.ts';
import { createInMemoryStorage } from './in-memory/storage.ts';
import { type LinkRequest, linkTitle } from './link-title.ts';
import type { CatalogueTitle } from './ports/catalogue-provider.ts';
import type { Library } from './ports/library.ts';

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
    const ids = [...record.externalIds, { provider: 'tvmaze', externalId: '900001' }];
    const { add, link } = await setUp({ records: [{ ...record, externalIds: ids }] });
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
      // Not IMDb's: a record that disagrees about that one is refused.
      externalIds: [{ provider: 'tvmaze', externalId: '9' }],
    };
    const title = await add({ ...typed, alternativeNames: ['The lamp one'] });

    const result = await link({ titleId: title.id });

    expect(result).toMatchObject({
      ok: true,
      title: {
        ...typed,
        alternativeNames: ['The lamp one', 'The Paper Lighthouse', 'Kami no Tōdai', 'Paper Light'],
        externalIds: [
          { provider: 'imdb', externalId: 'tt9900001' },
          { provider: 'tvmaze', externalId: '9' },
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
    const changed = { ...title, name: 'The Paper Lantern', updatedAt: now };
    const change = { actor: 'owner', clientName: null, operation: 'example', createdAt: now };
    const library: Library = {
      ...deps.library,
      async save(writes) {
        const rival = {
          ...change,
          id: deps.newId(),
          entity: 'title',
          before: title,
          after: changed,
        };
        await deps.library.save([{ changes: [rival as Change] }]);
        return deps.library.save(writes);
      },
    };

    const result = await linkTitle(
      { ...deps, library },
      { titleId: title.id, externalId: record.externalId, actor: 'owner', clientName: null },
      signal,
    );

    const current = [{ entity: 'title', record: changed }];
    expect(result).toEqual({ ok: false, problem: 'conflict', current });
    expect(await stored(title.id)).toEqual(changed);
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

const request = (titleId: string, externalId: string): LinkRequest => ({
  titleId,
  externalId,
  actor: 'owner',
  clientName: null,
});

describe('a title with facts from two catalogues', () => {
  const show: CatalogueTitle = {
    ...record,
    externalId: '900001',
    kind: 'series',
    overview: 'A street by the sea.',
    externalIds: [{ provider: 'tvmaze', externalId: '900001' }],
    source: 'tvmaze',
    sourceLicence: 'CC-BY-SA-4.0',
  };
  const fromWikidata = {
    kind: 'series' as const,
    externalIds: [
      { provider: 'tvmaze', externalId: '900001' },
      { provider: 'wikidata', externalId: 'Q900001' },
    ],
    source: 'wikidata',
    sourceLicence: 'CC0-1.0',
  };

  test('is filled from TVmaze though Wikidata already gave it that ID', async () => {
    const { add, deps, stored } = await setUp({ records: [] });
    const title = await add(fromWikidata);
    const catalogue = createInMemoryCatalogue([show], { id: 'tvmaze' });

    const result = await linkTitle({ ...deps, catalogue }, request(title.id, '900001'), signal);

    expect(result).toMatchObject({ ok: true });
    expect(await stored(title.id)).toMatchObject({
      overview: 'A street by the sea.',
      source: 'wikidata+tvmaze',
      sourceLicence: 'CC0-1.0 AND CC-BY-SA-4.0',
    });
  });

  test('is not asked for again once that catalogue is among its sources', async () => {
    const { add, deps } = await setUp({ records: [] });
    const title = await add({
      ...fromWikidata,
      source: 'wikidata+tvmaze',
      sourceLicence: 'CC0-1.0 AND CC-BY-SA-4.0',
    });
    const catalogue = createInMemoryCatalogue([], { id: 'tvmaze', isDown: true });

    const result = await linkTitle({ ...deps, catalogue }, request(title.id, '900001'), signal);

    expect(result).toEqual({ ok: true, title });
  });

  test('keeps the credit it had when another catalogue fills the rest', async () => {
    const { add, deps, stored } = await setUp({
      records: [{ ...record, kind: 'series' }],
    });
    const title = await add({
      kind: 'series',
      externalIds: [{ provider: 'tvmaze', externalId: '900001' }],
      source: 'tvmaze',
      sourceLicence: 'CC-BY-SA-4.0',
    });

    await linkTitle(deps, request(title.id, 'Q900001'), signal);

    expect(await stored(title.id)).toMatchObject({ source: 'wikidata+tvmaze' });
  });
});

describe('a title near its limits', () => {
  const many = (count: number) => Array.from({ length: count }, (_, at) => `Name ${at}`);
  const ids = (count: number) =>
    Array.from({ length: count }, (_, at) => ({ provider: `own${at}`, externalId: '1' }));

  test('is given no more names or IDs than it can hold, and loses none', async () => {
    const { add, deps, stored } = await setUp();
    const title = await add({ alternativeNames: many(99), externalIds: ids(49) });

    await linkTitle(deps, request(title.id, 'Q900001'), signal);

    const after = await stored(title.id);
    expect(after?.alternativeNames).toHaveLength(100);
    expect(after?.alternativeNames).toEqual(expect.arrayContaining(many(99)));
    expect(after?.externalIds).toHaveLength(50);
    expect(after?.externalIds).toEqual(expect.arrayContaining(ids(49)));
    // The ID at the catalogue that was asked is the one that must not be left out.
    expect(after?.externalIds).toContainEqual({ provider: 'wikidata', externalId: 'Q900001' });
  });
});

test('takes no more genres than a title can hold', async () => {
  const genres = Array.from({ length: 25 }, (_, at) => `genre ${String(at).padStart(2, '0')}`);
  const { add, link, stored } = await setUp({ records: [{ ...record, genres }] });
  const title = await add();

  await link({ titleId: title.id });

  expect((await stored(title.id))?.genres).toEqual(genres.slice(0, 20));
});

test.each([
  ['the ID was not yet there', []],
  ['the title already held the ID', [{ provider: 'wikidata', externalId: 'Q900001' }]],
])('refuses a record with another IMDb ID, when %s', async (_case, held) => {
  const { add, link, stored } = await setUp();
  const title = await add({
    externalIds: [{ provider: 'imdb', externalId: 'tt9900002' }, ...held],
  });

  expect(await link({ titleId: title.id })).toEqual({ ok: false, problem: 'imdb_differs' });
  expect(await stored(title.id)).toEqual(title);
});

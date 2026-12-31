import { describe, expect, test } from 'vitest';
import { type LinkTitle, linkTitleSchema, type ProviderId } from '#domain/catalogue.ts';
import type { Change } from '#domain/change.ts';
import type { Title } from '#domain/title.ts';
import type { Sender } from './answer-request.ts';
import { createInMemoryCatalogue } from './in-memory/catalogue.ts';
import { createInMemoryStorage } from './in-memory/storage.ts';
import { acceptedIn, codesIn, refusedIn } from './in-memory/use-cases.ts';
import { linkTitle } from './link-title.ts';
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

const owner: Sender = { actor: 'owner', clientId: null, clientName: null, begunAt: new Date(0) };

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
            clientId: null,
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
    catalogues: {
      wikidata: createInMemoryCatalogue(records, { isDown }),
      tvmaze: createInMemoryCatalogue([], { id: 'tvmaze' }),
    },
    newId,
    now: () => now,
    hash: async (text: string) => text,
  };
  const link = (
    { titleId, externalId = record.externalId }: { titleId: string; externalId?: string },
    sender = owner,
  ) => linkTitle(deps, request(titleId, externalId, 'wikidata'), sender, signal);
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
    expect(acceptedIn(result)).toMatchObject({ outcome: 'saved', title: linked });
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

    expect(acceptedIn(result)).toMatchObject({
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
    const first = acceptedIn(await link({ titleId: title.id }));

    const again = acceptedIn(await link({ titleId: title.id }));

    expect(again).toMatchObject({ outcome: 'unchanged', title: first.title, writeId: null });
    expect((await changeLog.listChanges({}, { limit: 10 })).items).toHaveLength(2);
  });
});

test('a request sent again with its key gives the write that the first one made', async () => {
  const { add, link, changeLog } = await setUp();
  const { id: titleId } = await add();
  const sender = { ...owner, key: 'one' };
  const { writeId } = acceptedIn(await link({ titleId }, sender));

  const repeat = await link({ titleId }, sender);

  expect(repeat).toMatchObject({ isRepeat: true });
  expect(acceptedIn(repeat).writeId).toBe(writeId);
  expect(await changeLog.findWrite(writeId ?? '')).toHaveLength(1);
});

describe('linking is refused', () => {
  test('for a title or a record that is not there', async () => {
    const { add, link } = await setUp();
    const title = await add();

    expect(codesIn(await link({ titleId: 'nothing' }))).toEqual(['title_not_found']);
    expect(codesIn(await link({ titleId: title.id, externalId: 'Q999999' }))).toEqual([
      'record_not_found',
    ]);
  });

  test('for a title already linked to another record', async () => {
    const { add, link, stored } = await setUp();
    const title = await add({ externalIds: [{ provider: 'wikidata', externalId: 'Q1' }] });

    expect(codesIn(await link({ titleId: title.id }))).toEqual(['already_linked']);
    expect(await stored(title.id)).toEqual(title);
  });

  test('for a film and a series', async () => {
    const { add, link } = await setUp();
    const title = await add({ kind: 'series' });

    expect(codesIn(await link({ titleId: title.id }))).toEqual(['kind_differs']);
  });

  test('for a record that another title has, which is named', async () => {
    const { add, link } = await setUp();
    const other = await add({ externalIds: [{ provider: 'imdb', externalId: 'tt9900001' }] });
    const title = await add();

    expect(refusedIn(await link({ titleId: title.id }))).toMatchObject({
      code: 'held_by_another',
      current: [{ entity: 'title', record: other }],
    });
  });

  test('if the title changed in the meantime', async () => {
    const { add, deps, stored } = await setUp();
    const title = await add();
    const changed = { ...title, name: 'The Paper Lantern', updatedAt: now };
    const change = {
      actor: 'owner',
      clientId: null,
      clientName: null,
      operation: 'example',
      createdAt: now,
    };
    const library: Library = {
      ...deps.library,
      async save(...request) {
        const rival = {
          ...change,
          id: deps.newId(),
          entity: 'title',
          before: title,
          after: changed,
        };
        await deps.library.save([{ changes: [rival as Change] }]);
        return deps.library.save(...request);
      },
    };

    const result = await linkTitle(
      { ...deps, library },
      request(title.id, record.externalId, 'wikidata'),
      owner,
      signal,
    );

    const current = [{ entity: 'title', record: changed }];
    expect(refusedIn(result)).toMatchObject({ code: 'conflict', current });
    expect(await stored(title.id)).toEqual(changed);
  });
});

test.each([
  ['a year no number can hold exactly', { year: 1e20 }],
  ['a name too long', { name: 'x'.repeat(501) }],
])('a record with %s is the provider failing', async (_case, values) => {
  const { add, link, stored } = await setUp({ records: [{ ...record, ...values }] });
  const title = await add();

  expect(codesIn(await link({ titleId: title.id }))).toEqual(['catalogue_failed']);
  expect(await stored(title.id)).toEqual(title);
});

test('a provider that fails writes nothing, and the library carries on', async () => {
  const { add, link, stored, library } = await setUp({ isDown: true });
  const title = await add();

  expect(codesIn(await link({ titleId: title.id }))).toEqual(['catalogue_failed']);
  expect(await stored(title.id)).toEqual(title);
  const listed = await library.matchNames(['paper lighthouse']);
  expect(listed[0]?.entries).toHaveLength(1);
});

test('a bug in a provider is not passed off as the provider failing', async () => {
  const { add, deps } = await setUp();
  const title = await add();
  const bug = new Error('A bug');
  const wikidata = { ...deps.catalogues.wikidata, getTitle: () => Promise.reject(bug) };
  const catalogues = { ...deps.catalogues, wikidata };

  const result = linkTitle(
    { ...deps, catalogues },
    request(title.id, record.externalId, 'wikidata'),
    owner,
    signal,
  );

  await expect(result).rejects.toBe(bug);
});

const request = (
  titleId: string,
  externalId: string,
  provider: ProviderId = 'tvmaze',
): LinkTitle => ({ titleId, records: [{ provider, externalId }] });

describe('a match with a record at both catalogues', () => {
  const imdb = { provider: 'imdb', externalId: 'tt9900001' };
  const fromWikidata: CatalogueTitle = {
    ...record,
    kind: 'series',
    externalIds: [{ provider: 'wikidata', externalId: 'Q900001' }, imdb],
    // As Wikidata gives none.
    overview: null,
  };
  const show: CatalogueTitle = {
    ...fromWikidata,
    externalId: '900001',
    name: 'Paper Lighthouse',
    overview: 'A street by the sea.',
    runtimeMinutes: 45,
    externalIds: [{ provider: 'tvmaze', externalId: '900001' }, imdb],
    source: 'tvmaze',
    sourceLicence: 'CC-BY-SA-4.0',
  };

  async function both({
    first = fromWikidata,
    second = show,
    isSecondDown = false,
    typed = {} as Partial<Title>,
  } = {}) {
    const { add, deps, stored, changeLog } = await setUp({ records: [first] });
    const tvmaze = createInMemoryCatalogue([second], { id: 'tvmaze', isDown: isSecondDown });
    const ports = { ...deps, catalogues: { ...deps.catalogues, tvmaze } };
    const title = await add({ kind: 'series', ...typed });
    // In the order that is not the one of precedence, which must not matter.
    const input: LinkTitle = {
      titleId: title.id,
      records: [
        { provider: 'tvmaze', externalId: '900001' },
        { provider: 'wikidata', externalId: 'Q900001' },
      ],
    };
    const link = () => linkTitle(ports, input, owner, signal);
    const written = async () =>
      (await changeLog.listChanges({ recordId: title.id }, { limit: 10 })).items.length - 1;
    return { add, title, link, ports, written, stored: () => stored(title.id) };
  }

  test('is filled from both in one write', async () => {
    const { link, written, stored } = await both();

    expect(codesIn(await link())).toEqual(['saved']);

    expect(await stored()).toMatchObject({
      year: 1987,
      overview: 'A street by the sea.',
      // From Wikidata, which comes first.
      runtimeMinutes: 91,
      source: 'wikidata+tvmaze',
      sourceLicence: 'CC0-1.0 AND CC-BY-SA-4.0',
      externalIds: expect.arrayContaining([
        imdb,
        { provider: 'wikidata', externalId: 'Q900001' },
        { provider: 'tvmaze', externalId: '900001' },
      ]),
    });
    expect(await written()).toBe(1);
  });

  test("takes each catalogue's own ID, though the other one names another", async () => {
    const stale = { provider: 'tvmaze', externalId: '1' };
    const first = { ...fromWikidata, externalIds: [...fromWikidata.externalIds, stale] };
    const { link, stored } = await both({ first });

    await link();

    expect((await stored())?.externalIds).toContainEqual({
      provider: 'tvmaze',
      externalId: '900001',
    });
    expect((await stored())?.externalIds).not.toContainEqual(stale);
  });

  test.for([
    ['the other title holds the second record', 'held_by_another'],
    ['the second catalogue is down', 'catalogue_failed'],
    ['the second record is of the other kind', 'kind_differs'],
    ['the two disagree about the IMDb ID', 'imdb_differs'],
    ['the title has another record of the second catalogue', 'already_linked'],
  ] as const)('writes nothing if %s', async ([reason, code]) => {
    const other = { provider: 'imdb', externalId: 'tt9900002' };
    const { add, link, written, title, stored } = await both({
      isSecondDown: code === 'catalogue_failed',
      ...(code === 'kind_differs' && { second: { ...show, kind: 'film' as const } }),
      ...(code === 'imdb_differs' && {
        second: { ...show, externalIds: [{ provider: 'tvmaze', externalId: '900001' }, other] },
      }),
      ...(code === 'already_linked' && {
        typed: { externalIds: [{ provider: 'tvmaze', externalId: '9' }] },
      }),
    });
    if (code === 'held_by_another') {
      await add({ externalIds: [{ provider: 'tvmaze', externalId: '900001' }] });
    }

    expect([reason, codesIn(await link())]).toEqual([reason, [code]]);
    expect(await stored()).toEqual(title);
    expect(await written()).toBe(0);
  });

  test('is one of each catalogue at most, and one record alone is still understood', () => {
    const titleId = '01900000-0000-7000-8000-000000000001';
    const one = { provider: 'wikidata', externalId: 'Q900001' };

    expect(linkTitleSchema.parse({ titleId, ...one })).toEqual({ titleId, ...one });
    expect(linkTitleSchema.parse({ titleId, records: [one] })).toEqual({ titleId, records: [one] });
    expect(linkTitleSchema.safeParse({ titleId, records: [one, one] }).success).toBe(false);
    expect(linkTitleSchema.safeParse({ titleId, records: [] }).success).toBe(false);
    expect(linkTitleSchema.safeParse({ titleId, records: [one], ...one }).success).toBe(false);
  });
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
    const tvmaze = createInMemoryCatalogue([show], { id: 'tvmaze' });
    const catalogues = { ...deps.catalogues, tvmaze };

    const result = await linkTitle(
      { ...deps, catalogues },
      request(title.id, '900001'),
      owner,
      signal,
    );

    expect(codesIn(result)).toEqual(['saved']);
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
    const tvmaze = createInMemoryCatalogue([], { id: 'tvmaze', isDown: true });
    const catalogues = { ...deps.catalogues, tvmaze };

    const result = await linkTitle(
      { ...deps, catalogues },
      request(title.id, '900001'),
      owner,
      signal,
    );

    expect(acceptedIn(result)).toMatchObject({ outcome: 'unchanged', title });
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

    await linkTitle(deps, request(title.id, 'Q900001', 'wikidata'), owner, signal);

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

    await linkTitle(deps, request(title.id, 'Q900001', 'wikidata'), owner, signal);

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

  expect(codesIn(await link({ titleId: title.id }))).toEqual(['imdb_differs']);
  expect(await stored(title.id)).toEqual(title);
});

test('takes one record by itself, as an app that is still open sends it', async () => {
  const { add, deps } = await setUp();
  const { id: titleId } = await add();
  const input = { titleId, provider: 'wikidata', externalId: record.externalId } as const;

  expect(codesIn(await linkTitle(deps, input, owner, signal))).toEqual(['saved']);
});

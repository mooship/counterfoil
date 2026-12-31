import { describe, expect, test } from 'vitest';
import { type AddFromCatalogues, addFromCataloguesSchema } from '#domain/catalogue.ts';
import type { Status } from '#domain/status.ts';
import { addFromCatalogues } from './add-from-catalogues.ts';
import { createInMemoryCatalogue } from './in-memory/catalogue.ts';
import { acceptedIn, codesIn, createTestLibrary, refusedIn } from './in-memory/use-cases.ts';
import type { CatalogueTitle } from './ports/catalogue-provider.ts';

const { signal } = new AbortController();
const owner = { actor: 'owner', clientId: null, clientName: null, begunAt: new Date(0) } as const;

const base: CatalogueTitle = {
  externalId: 'Q900001',
  kind: 'series',
  name: 'Lantern Bay',
  originalName: 'Baie des Lanternes',
  alternativeNames: ['The Bay'],
  year: 1987,
  endYear: null,
  runtimeMinutes: null,
  originalLanguage: 'fr',
  overview: null,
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
const show: CatalogueTitle = {
  ...base,
  externalId: '900001',
  name: 'Lantern Bay (FR)',
  originalName: null,
  alternativeNames: [],
  year: 1988,
  endYear: 1990,
  runtimeMinutes: 50,
  overview: 'A street by the sea.',
  imageRef: 'https://static.tvmaze.com/one.jpg',
  genres: ['crime'],
  externalIds: [
    { provider: 'imdb', externalId: 'tt9900001' },
    { provider: 'tvmaze', externalId: '900001' },
  ],
  source: 'tvmaze',
  sourceLicence: 'CC-BY-SA-4.0',
};
const both = [
  { provider: 'tvmaze', externalId: '900001' },
  { provider: 'wikidata', externalId: 'Q900001' },
] as const;

type Down = { wikidata?: boolean; tvmaze?: boolean };

function setUp({
  records = [base, show],
  down = {},
}: {
  records?: CatalogueTitle[];
  down?: Down;
} = {}) {
  const library = createTestLibrary();
  const from = (id: 'wikidata' | 'tvmaze') =>
    createInMemoryCatalogue(
      records.filter(({ source }) => source === id),
      { id, isDown: down[id] ?? false },
    );
  const ports = {
    ...library.ports,
    catalogues: { wikidata: from('wikidata'), tvmaze: from('tvmaze') },
  };
  const add = (
    { status, ...input }: Partial<AddFromCatalogues> & { status?: Status } = {},
    key?: string,
  ) =>
    addFromCatalogues(
      ports,
      {
        ...addFromCataloguesSchema.parse({ kind: 'series', records: both, ...input }),
        ...(status && { status }),
      },
      { ...owner, key },
      signal,
    );
  /** Both catalogues answer from now on. */
  const answerAgain = () => {
    Object.assign(ports.catalogues, {
      wikidata: createInMemoryCatalogue(records.filter(({ source }) => source === 'wikidata')),
    });
  };
  return { ...library, add, answerAgain };
}

test('adds a title with its status in one write, which one undo removes', async () => {
  const { add, changes, entry, undoWrite } = setUp();

  const { title, stub, writeId } = acceptedIn(await add({ status: 'want' }));

  expect(stub).toMatchObject({ titleId: title?.id, status: 'want' });
  expect(await changes()).toHaveLength(2);
  expect(codesIn(await undoWrite(writeId))).toEqual(['saved']);
  expect(await entry(title?.id ?? '')).toBeNull();
});

test('a match that is there keeps its status, and the refusal shows it', async () => {
  const { add, changes } = setUp();
  const { stub } = acceptedIn(await add({ status: 'paused' }));
  const count = (await changes()).length;

  const refused = refusedIn(await add({ status: 'want' }));

  expect(refused).toMatchObject({ code: 'held_by_another' });
  expect(refused.current.at(-1)).toEqual({ entity: 'stub', record: stub });
  expect(await changes()).toHaveLength(count);
});

test('a match with the name of a title that is there shows how that one stands', async () => {
  const { add, addTitle, update, entry } = setUp();
  const { id } = await addTitle({ kind: 'series', name: 'Lantern Bay' });
  acceptedIn(await update([{ titleId: id, status: 'paused' }]));
  const before = await entry(id);

  const refused = refusedIn(await add({ status: 'want' }));

  expect(refused).toMatchObject({
    code: 'title_exists',
    current: [{ record: before?.title }, { record: before?.stub }],
  });
  expect(await entry(id)).toEqual(before);
});

test.for([
  { had: 'dropped', asked: 'want', notSaved: ['status'] },
  { had: 'want', asked: 'want', notSaved: [] },
  { had: null, asked: 'want', notSaved: ['status'] },
] as const)(
  'filling in Wikidata leaves a stub that is $had, though $asked was asked',
  async ({ had, asked, notSaved }) => {
    const down: Down = { wikidata: true };
    const { add, answerAgain, entry, update } = setUp({ down });
    const { title } = acceptedIn(await add({ records: [both[0]] }));
    const id = title?.id ?? '';
    if (had) acceptedIn(await update([{ titleId: id, status: had }]));
    answerAgain();

    const filled = acceptedIn(await add({ status: asked }));

    expect(filled).toMatchObject({ outcome: 'saved', notSaved });
    expect(filled.stub?.status).toBe(had ?? undefined);
    expect((await entry(id))?.stub?.status).toBe(had ?? undefined);
  },
);

test('adds one complete title in one write, which one undo removes', async () => {
  const { add, changes, entry, undoWrite } = setUp();

  const { title, writeId, notSaved } = acceptedIn(await add());

  expect(title).toMatchObject({
    kind: 'series',
    // Wikidata is believed first, and TVmaze where that knows nothing.
    name: 'Lantern Bay',
    originalName: 'Baie des Lanternes',
    alternativeNames: ['The Bay', 'Lantern Bay (FR)'],
    year: 1987,
    endYear: 1990,
    runtimeMinutes: 50,
    overview: 'A street by the sea.',
    imageRef: 'https://static.tvmaze.com/one.jpg',
    genres: ['drama'],
    source: 'wikidata+tvmaze',
    sourceLicence: 'CC0-1.0 AND CC-BY-SA-4.0',
  });
  expect(title?.externalIds.map(({ provider }) => provider)).toEqual([
    'imdb',
    'tvmaze',
    'wikidata',
  ]);
  expect(notSaved).toEqual([]);
  expect(await changes()).toHaveLength(1);
  expect(await entry(title?.id ?? '')).toMatchObject({ title, stub: null });

  expect(codesIn(await undoWrite(writeId))).toEqual(['saved']);
  expect(await entry(title?.id ?? '')).toBeNull();
});

test('a request sent again with its key adds nothing', async () => {
  const { add, changes } = setUp();
  const first = await add({}, 'one');

  expect(await add({}, 'one')).toEqual({ ...first, isRepeat: true });
  expect(await changes()).toHaveLength(1);
});

describe('what one catalogue cannot give', () => {
  test('is left out and named if it is down', async () => {
    const { add } = setUp({ down: { tvmaze: true } });

    expect(acceptedIn(await add())).toMatchObject({
      notSaved: ['tvmaze'],
      title: { name: 'Lantern Bay', source: 'wikidata', overview: null },
    });
  });

  test.each([
    ['has no such record', { externalId: '900009' }],
    ['means another title', { externalIds: [{ provider: 'imdb', externalId: 'tt9900002' }] }],
    ['has a film there', { kind: 'film' as const }],
  ])('is left out and named if it %s', async (_case, values) => {
    const { add } = setUp({ records: [base, { ...show, ...values }] });

    expect(acceptedIn(await add())).toMatchObject({
      notSaved: ['tvmaze'],
      title: { source: 'wikidata' },
    });
  });

  test.each([
    ['none answers', { down: { wikidata: true, tvmaze: true } }, 'catalogue_failed'],
    [
      'one is down and the other has no such record',
      { records: [], down: { tvmaze: true } },
      'catalogue_failed',
    ],
    ['none has such a record', { records: [] }, 'record_not_found'],
    [
      'they give what no title can hold',
      { records: [{ ...base, year: 1e20 }] },
      'catalogue_failed',
    ],
  ])('is all there is when %s, and nothing is written', async (_case, options, code) => {
    const { add, changes } = setUp(options);

    expect(codesIn(await add())).toEqual([code]);
    expect(await changes()).toEqual([]);
  });
});

describe('a title that the library may have', () => {
  test('is refused by name, unless it is said to be different', async () => {
    const { add, addTitle } = setUp();
    const typed = await addTitle({ kind: 'series', name: 'lantern bay' });

    expect(refusedIn(await add())).toMatchObject({
      code: 'title_exists',
      current: [{ entity: 'title', record: typed }],
    });
    expect(codesIn(await add({ isDifferent: true }))).toEqual(['saved']);
  });

  test('is refused by its record, whatever is said', async () => {
    const { add } = setUp();
    const { title } = acceptedIn(await add());

    expect(refusedIn(await add({ isDifferent: true }))).toMatchObject({
      code: 'held_by_another',
      current: [{ entity: 'title', record: title }],
    });
  });
});

describe('a title saved without its Wikidata record', () => {
  /** Added while Wikidata was down, then watched. Wikidata answers from then on. */
  async function savedWithout(records: CatalogueTitle[] = [base, show]) {
    const down: Down = { wikidata: true };
    const owned = setUp({ records, down });
    const { title } = acceptedIn(await owned.add());
    if (!title) throw new Error('There is no title');
    await owned.update([{ titleId: title.id, status: 'watched', rating: 8 }]);
    owned.answerAgain();
    return { ...owned, title };
  }

  test('gets it when the same match is added again, and is not doubled', async () => {
    const { add, title, entry, changes, undoWrite } = await savedWithout();
    const before = await entry(title.id);
    const count = (await changes()).length;

    const reply = acceptedIn(await add());

    expect(reply).toMatchObject({ outcome: 'saved', notSaved: [] });
    expect(reply.title).toMatchObject({
      id: title.id,
      // What the title had stays, and only what was empty is filled.
      name: 'Lantern Bay (FR)',
      year: 1988,
      genres: ['crime'],
      originalName: 'Baie des Lanternes',
      originalLanguage: 'fr',
      source: 'wikidata+tvmaze',
      sourceLicence: 'CC0-1.0 AND CC-BY-SA-4.0',
    });
    expect(reply.title?.externalIds).toContainEqual({
      provider: 'wikidata',
      externalId: 'Q900001',
    });
    expect((await entry(title.id))?.stub).toEqual(before?.stub);
    expect(await changes()).toHaveLength(count + 1);

    expect(codesIn(await undoWrite(reply.writeId))).toEqual(['saved']);
    expect((await entry(title.id))?.title).toEqual(before?.title);
  });

  test('gets it when only the Wikidata record is sent', async () => {
    const { add, title } = await savedWithout();

    const reply = acceptedIn(await add({ records: [both[1]] }));

    expect(reply).toMatchObject({ title: { id: title.id, source: 'wikidata+tvmaze' } });
  });

  test.each([
    [
      'shares no ID with it',
      { externalIds: [{ provider: 'wikidata', externalId: 'Q900001' }], year: 1988 },
    ],
    [
      'has another IMDb ID',
      {
        externalIds: [
          { provider: 'imdb', externalId: 'tt9900002' },
          { provider: 'tvmaze', externalId: '900001' },
          { provider: 'wikidata', externalId: 'Q900001' },
        ],
      },
    ],
  ])('is left as it is if the record %s', async (_case, values) => {
    const named = { ...show, name: base.name };
    const { add, title, entry } = await savedWithout([{ ...base, ...values }, named]);
    const before = await entry(title.id);

    // Alone, a record that shares nothing would be a second title of this name.
    const [code] = codesIn(await add());

    expect(['held_by_another', 'title_exists']).toContain(code);
    expect(await entry(title.id)).toEqual(before);
  });

  test.each([
    ['is of the other kind', 'film' as const, { provider: 'imdb', externalId: 'tt9900001' }],
    [
      'holds an ID of the other record only',
      'series' as const,
      { provider: 'tvmaze', externalId: '900001' },
    ],
  ])('is left as it is if the title %s', async (_case, kind, id) => {
    const { add, addTitle, entry, changes, ports } = setUp();
    const typed = await addTitle({ kind, name: 'Typed by hand' });
    const linked = { ...typed, externalIds: [id] };
    const change = { id: ports.newId(), createdAt: typed.createdAt, operation: 'link_title' };
    const by = { ...owner, entity: 'title' as const, before: typed, after: linked };
    await ports.library.save([{ changes: [{ ...change, ...by }] }]);
    const count = (await changes()).length;

    expect(refusedIn(await add())).toMatchObject({ code: 'held_by_another' });
    expect((await entry(typed.id))?.title).toEqual(linked);
    expect(await changes()).toHaveLength(count);
  });

  test('is left as it is if two titles hold IDs of the record', async () => {
    const shared = {
      ...base,
      externalIds: [...base.externalIds, { provider: 'tvmaze', externalId: '900002' }],
    };
    const second = {
      ...show,
      externalId: '900002',
      name: 'Second Bay',
      externalIds: [{ provider: 'tvmaze', externalId: '900002' }],
    };
    const down: Down = { wikidata: true };
    const owned = setUp({ records: [shared, show, second], down });
    acceptedIn(await owned.add({ records: [both[0]] }));
    acceptedIn(await owned.add({ records: [{ provider: 'tvmaze', externalId: '900002' }] }));
    owned.answerAgain();
    const count = (await owned.changes()).length;

    expect(codesIn(await owned.add({ records: [both[1]] }))).toEqual(['held_by_another']);
    expect(await owned.changes()).toHaveLength(count);
  });
});

test.for([
  { records: [] },
  { records: [both[0], both[0]] },
  { records: [{ provider: 'tmdb', externalId: '1' }] },
  { name: 'Lantern Bay' },
])('a request is refused with %j', (fields) => {
  expect(
    addFromCataloguesSchema.safeParse({ kind: 'series', records: both, ...fields }).success,
  ).toBe(false);
});

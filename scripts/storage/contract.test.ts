import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { createInMemoryStorage } from '#application/in-memory/storage.ts';
import type { StoredResponse } from '#application/ports/library.ts';
import { MAX_PAGE_SIZE, type Page, type PageRequest } from '#application/ports/page.ts';
import { idSchema } from '#domain/record.ts';
import { createExamples, saveAll } from './examples.ts';
import {
  createD1Storage,
  createTestIds,
  openD1Storage,
  type Storage,
} from './storage-under-test.ts';

let d1: Awaited<ReturnType<typeof openD1Storage>>;

beforeAll(async () => {
  d1 = await openD1Storage();
}, 30_000);

afterAll(() => d1.close());

const implementations: [string, () => Promise<Storage>][] = [
  ['in memory', async () => createInMemoryStorage(createTestIds())],
  [
    'in D1',
    async () => {
      await d1.empty();
      return createD1Storage(d1.d1);
    },
  ],
];

/** Reads every page, to compare with one long list. */
async function readAll<Item>(
  list: (page: PageRequest) => Promise<Page<Item>>,
  limit: number,
): Promise<Item[]> {
  const items: Item[] = [];
  let page = await list({ limit });
  items.push(...page.items);
  while (page.next) {
    page = await list({ limit, after: page.next });
    items.push(...page.items);
  }
  return items;
}

describe.each(implementations)('%s', (_name, create) => {
  let storage: Storage;
  let make: ReturnType<typeof createExamples>;

  beforeEach(async () => {
    storage = await create();
    make = createExamples();
  });

  const save = (...writes: Parameters<typeof saveAll>[1]) => saveAll(storage.library, writes);
  const allChanges = async () => (await storage.changeLog.listChanges({}, { limit: 100 })).items;

  describe('entries', () => {
    test('come back as they were saved, with a result for each ID in order', async () => {
      const title = make.title({
        kind: 'series',
        name: 'Orchard Street',
        originalName: 'Kōri no Tōdai',
        alternativeNames: ['Lantern Bay', 'Say "Lantern"'],
        endYear: 2023,
        originalLanguage: 'ja',
        overview: "A keeper's light, folded out of paper.\nTwice.",
        imageRef: 'example/1',
        genres: ['Drama', 'Mystery'],
        externalIds: [
          { provider: 'example', externalId: 'a' },
          { provider: 'other', externalId: 'a' },
        ],
        source: 'example',
        sourceLicence: 'CC0',
        refreshedAt: new Date(5),
      });
      const stub = make.stub(title, {
        status: 'dropped',
        rating: 3,
        reaction: 'Slow 🐌',
        whereWatched: 'Cinema',
        colour: 3,
        tags: ['cosy', 'rainy'],
      });
      const viewings = [
        make.viewing(stub, '2024-05-06', { seasonNumber: 0, rating: 10, reaction: 'The foghorn' }),
        make.viewing(stub, null, { seasonNumber: 1, completed: false }),
      ];
      const suggestions = [
        make.suggestion(title, { outcome: 'dismissed', outcomeReason: 'Not this month' }),
      ];
      const bare = make.title();
      await save(
        make.creation({ title, stub, viewings: viewings.toReversed(), suggestions }),
        make.creation({ title: bare }),
      );

      expect(await storage.library.findEntries([bare.id, make.newId(), title.id])).toEqual([
        { title: bare, stub: null, viewings: [], suggestions: [] },
        null,
        { title, stub, viewings, suggestions },
      ]);
    });

    test('are found by a viewing and by an external ID', async () => {
      const title = make.title({ externalIds: [{ provider: 'example', externalId: '1' }] });
      const stub = make.stub(title);
      const viewing = make.viewing(stub, null);
      await save(make.creation({ title, stub, viewings: [viewing] }));
      const entry = { title, stub, viewings: [viewing], suggestions: [] };

      expect(await storage.library.findEntryOfViewing(viewing.id)).toEqual(entry);
      expect(await storage.library.findEntryOfViewing(stub.id)).toBeNull();
      expect(
        await storage.library.findEntriesByExternalId([
          { provider: 'other', externalId: '1' },
          { provider: 'example', externalId: '1' },
        ]),
      ).toEqual([null, entry]);
    });

    test('are found by any whole name, whatever its case, diacritics and punctuation', async () => {
      const dark = make.title({ name: 'Dark' });
      const other = make.title({ name: 'Night', alternativeNames: ['Le Noir', 'DARK!'] });
      const matter = make.title({ name: 'Dark Matter', originalName: 'Dārk: Matter' });
      const reaction = make.stub(matter, { reaction: 'Dark' });
      await save(
        make.creation({ title: dark }),
        make.creation({ title: other }),
        make.creation({ title: matter, stub: reaction }),
      );

      const matches = await storage.library.matchNames([
        'dark',
        'dark matter',
        'Matter',
        'Night Le',
        '?!',
        '" OR *',
      ]);

      expect(matches.map((entries) => entries.map(({ title }) => title.id).sort())).toEqual([
        [dark.id, other.id],
        [matter.id],
        [],
        [],
        [],
        [],
      ]);
    });
  });

  describe('saving', () => {
    test('changes every kind of record and records each change', async () => {
      const title = make.title({ genres: ['Drama', 'Mystery'] });
      const stub = make.stub(title, { tags: ['cosy', 'rainy'] });
      const viewing = make.viewing(stub, null);
      const suggestion = make.suggestion(title);
      const rule = make.tasteRule();
      const created = make.creation({
        title,
        stub,
        viewings: [viewing],
        suggestions: [suggestion],
        tasteRules: [rule],
      });
      await save(created);

      const newTitle = {
        ...title,
        genres: ['Comedy', 'Drama'],
        externalIds: [{ provider: 'example', externalId: '1' }],
        year: null,
        updatedAt: new Date(7),
      };
      const edited = make.edit(stub, { tags: ['rainy', 'snug'], rating: 9 });
      const newViewing = { ...viewing, reaction: 'The foghorn' };
      const newSuggestion = { ...suggestion, outcome: 'accepted' } as const;
      const newRule = { ...rule, active: false };
      const updated = {
        changes: [
          make.change('title', title, newTitle),
          edited.change,
          make.change('viewing', viewing, newViewing),
          make.change('suggestion', suggestion, newSuggestion),
          make.change('taste_rule', rule, newRule),
        ],
      };
      await save(updated);

      expect(await storage.library.findEntries([title.id])).toEqual([
        {
          title: newTitle,
          stub: edited.after,
          viewings: [newViewing],
          suggestions: [newSuggestion],
        },
      ]);
      expect(await storage.taste.findTasteRule(rule.id)).toEqual(newRule);
      expect(await allChanges()).toEqual(
        [...created.changes, ...updated.changes]
          .map((change) => ({ ...change, undoneAt: null, writeId: expect.any(String) }))
          .sort((one, other) => (one.id > other.id ? -1 : 1)),
      );
    });

    test('deletes a title and all that hangs on it, in whatever order it is asked', async () => {
      const title = make.title({
        genres: ['Drama'],
        externalIds: [{ provider: 'example', externalId: '1' }],
      });
      const stub = make.stub(title, { tags: ['cosy'] });
      const viewing = make.viewing(stub, null);
      const suggestion = make.suggestion(title);
      const rule = make.tasteRule();
      await save(
        make.creation({ title, stub, viewings: [viewing], suggestions: [suggestion] }),
        make.creation({ tasteRules: [rule] }),
      );

      await save(
        {
          changes: [
            make.change('title', title, null),
            make.change('stub', stub, null),
            make.change('viewing', viewing, null),
            make.change('suggestion', suggestion, null),
          ],
        },
        { changes: [make.change('taste_rule', rule, null)] },
      );

      expect(await storage.library.findEntries([title.id])).toEqual([null]);
      expect(await storage.taste.findSuggestions([suggestion.id])).toEqual([null]);
      expect(await storage.taste.findTasteRule(rule.id)).toBeNull();
      expect(await allChanges()).toHaveLength(10);
    });

    test('corrects the kind of a title that has viewings', async () => {
      const title = make.title();
      const stub = make.stub(title);
      const viewing = make.viewing(stub, '2024-05-06');
      await save(make.creation({ title, stub, viewings: [viewing] }));

      const series = { ...title, kind: 'series' } as const;
      const season = { ...viewing, seasonNumber: 1 };
      await save({
        changes: [
          make.change('title', title, series),
          make.edit(stub, {}).change,
          make.change('viewing', viewing, season),
        ],
      });

      const [entry] = await storage.library.findEntries([title.id]);
      expect(entry).toMatchObject({ title: series, viewings: [season] });
    });

    test('refuses a stale stub with the current one, and writes nothing of that item', async () => {
      const title = make.title();
      const other = make.title();
      const stub = make.stub(title, { tags: ['cosy'] });
      const otherStub = make.stub(other);
      await save(make.creation({ title, stub }), make.creation({ title: other, stub: otherStub }));
      const first = make.edit(stub, { rating: 8 });
      await save({ changes: [first.change] });
      const before = await allChanges();

      const late = make.edit(stub, { rating: 2, tags: ['never'] });
      const lateViewing = make.viewing(stub, null, { reaction: 'Unwritten' });
      const fine = make.edit(otherStub, { rating: 5 });
      const saved = await storage.library.save([
        { changes: [make.change('viewing', null, lateViewing), late.change] },
        { changes: [fine.change] },
      ]);

      expect(saved).toEqual({
        outcome: 'done',
        results: [
          { saved: false, current: [{ entity: 'stub', record: first.after }] },
          { saved: true },
        ],
      });
      expect(await storage.library.findEntries([title.id, other.id])).toMatchObject([
        { stub: first.after, viewings: [] },
        { stub: fine.after },
      ]);
      expect((await allChanges()).slice(1)).toEqual(before);
    });

    test('refuses a second stub for a title, and an external ID that another title has', async () => {
      const externalIds = [{ provider: 'example', externalId: '1' }];
      const title = make.title({ externalIds });
      const stub = make.stub(title);
      await save(make.creation({ title, stub }));

      const saved = await storage.library.save([
        make.creation({ stub: make.stub(title) }),
        make.creation({ title: make.title({ externalIds }) }),
      ]);

      expect(saved).toEqual({
        outcome: 'done',
        results: [
          { saved: false, current: [{ entity: 'stub', record: stub }] },
          { saved: false, current: [{ entity: 'title', record: title }] },
        ],
      });
    });

    test('refuses to delete a title that has gained a stub or suggestion', async () => {
      const [stubbed, suggested, bare] = [make.title(), make.title(), make.title()];
      const stub = make.stub(stubbed);
      const suggestions = [make.suggestion(suggested), make.suggestion(suggested)];
      const [known, gained] = suggestions;
      if (!known) throw new Error('There is no suggestion');
      await save(
        make.creation({ title: stubbed, stub }),
        make.creation({ title: suggested, suggestions }),
        make.creation({ title: bare }),
      );

      const saved = await storage.library.save([
        { changes: [make.change('title', stubbed, null)] },
        {
          changes: [make.change('title', suggested, null), make.change('suggestion', known, null)],
        },
        { changes: [make.change('title', bare, null)] },
      ]);

      expect(saved).toEqual({
        outcome: 'done',
        results: [
          {
            saved: false,
            current: [
              { entity: 'title', record: stubbed },
              { entity: 'stub', record: stub },
            ],
          },
          {
            saved: false,
            current: [
              { entity: 'title', record: suggested },
              { entity: 'suggestion', record: known },
              { entity: 'suggestion', record: gained },
            ],
          },
          { saved: true },
        ],
      });
      expect(await allChanges()).toHaveLength(7);
    });

    test('refuses to change any record that has changed or gone', async () => {
      const title = make.title();
      const stub = make.stub(title);
      const viewing = make.viewing(stub, null);
      const suggestion = make.suggestion(title);
      const [rule, goneRule] = [make.tasteRule(), make.tasteRule()];
      await save(
        make.creation({ title, stub, viewings: [viewing], suggestions: [suggestion] }),
        make.creation({ tasteRules: [rule, goneRule] }),
      );

      const wrongViewing = { ...viewing, rating: 1 };
      const wrongSuggestion = { ...suggestion, outcome: 'dismissed' } as const;
      const wrongRule = { ...rule, text: 'something else' };
      const wrongTitle = { ...title, name: 'Something Else' };
      await save({ changes: [make.change('taste_rule', goneRule, null)] });
      const saved = await storage.library.save([
        {
          changes: [make.edit(stub, {}).change, make.change('viewing', wrongViewing, null)],
        },
        { changes: [make.change('suggestion', wrongSuggestion, suggestion)] },
        { changes: [make.change('taste_rule', wrongRule, null)] },
        { changes: [make.change('taste_rule', goneRule, { ...goneRule, active: false })] },
        { changes: [make.change('title', wrongTitle, title)] },
      ]);

      expect(saved).toEqual({
        outcome: 'done',
        results: [
          {
            saved: false,
            current: expect.arrayContaining([
              { entity: 'stub', record: stub },
              { entity: 'viewing', record: viewing },
            ]),
          },
          { saved: false, current: [{ entity: 'suggestion', record: suggestion }] },
          { saved: false, current: [{ entity: 'taste_rule', record: rule }] },
          { saved: false, current: [] },
          { saved: false, current: [{ entity: 'title', record: title }] },
        ],
      });
    });

    test('marks a change as undone, once', async () => {
      const title = make.title();
      const stub = make.stub(title);
      const created = make.creation({ title, stub });
      await save(created);
      const undone = created.changes.map(({ id }) => id);
      const undo = {
        changes: [make.change('stub', stub, null), make.change('title', title, null)],
        undoes: undone,
      };
      await save(undo);

      const change = await storage.changeLog.findChange(undone[0] ?? '');
      expect(change).toEqual({
        ...created.changes[0],
        undoneAt: undo.changes[0]?.createdAt,
        writeId: expect.any(String),
      });

      const again = make.creation({ tasteRules: [make.tasteRule()] });
      expect(
        await storage.library.save([
          { ...again, undoes: undone.slice(0, 1) },
          { ...make.creation({ tasteRules: [make.tasteRule()] }), undoes: [make.newId()] },
        ]),
      ).toEqual({
        outcome: 'done',
        results: [
          { saved: false, current: [] },
          { saved: false, current: [] },
        ],
      });
      expect(await allChanges()).toHaveLength(4);
    });

    test('throws on what only a bug could ask for, and writes nothing', async () => {
      const title = make.title();
      const stub = make.stub(title);
      await save(make.creation({ title, stub }));
      const other = make.title();
      const watched = make.stub(other);
      const viewings = [make.viewing(watched, null)];
      await save(make.creation({ title: other, stub: watched, viewings }));
      const good = make.creation({ tasteRules: [make.tasteRule()] });
      const edit = make.edit(stub, {});

      const mistakes = [
        { changes: [] },
        // An orphan, a parent with children, and a film viewing with a season.
        make.creation({ stub: make.stub(make.title()) }),
        make.creation({ suggestions: [make.suggestion(make.title())] }),
        { changes: [make.change('stub', watched, null)] },
        {
          changes: [
            edit.change,
            make.change('viewing', null, make.viewing(stub, null, { seasonNumber: 1 })),
          ],
        },
        // A viewing without its stub, a version that does not move on, and nonsense.
        { changes: [make.change('viewing', null, make.viewing(stub, null))] },
        { changes: [make.change('stub', stub, { ...stub, rating: 4 })] },
        { changes: [make.change('taste_rule', null, null)] },
        { changes: [make.change('taste_rule', null, make.tasteRule({ text: ' ' }))] },
      ];
      for (const mistake of mistakes) {
        await expect(storage.library.save([good, mistake])).rejects.toThrow();
      }
      await expect(
        storage.library.save([
          { changes: [edit.change] },
          { changes: [make.edit(stub, {}).change] },
        ]),
      ).rejects.toThrow('different records');

      expect(await allChanges()).toHaveLength(5);
      expect((await storage.taste.listTasteRules({ active: true }, { limit: 1 })).items).toEqual(
        [],
      );
    });

    test('saving nothing is allowed', async () => {
      expect(await storage.library.save([])).toEqual({ outcome: 'done', results: [] });
    });
  });

  describe('stored responses', () => {
    const response = (values: Partial<StoredResponse> = {}): StoredResponse => ({
      key: 'key',
      requestHash: 'hash',
      response: { items: ['saved', null, 1] },
      createdAt: new Date(1000),
      expiresAt: new Date(2000),
      ...values,
    });

    test('are kept with the write until they expire', async () => {
      const { library } = storage;
      await library.save([make.creation({ title: make.title() })], response());

      expect(await library.findResponse('key', new Date(1999))).toEqual(response());
      expect(await library.findResponse('key', new Date(2000))).toBeNull();
      expect(await library.findResponse('other', new Date(1000))).toBeNull();
    });

    test('stop a second write with the same key', async () => {
      const { library } = storage;
      await library.save([], response());
      const title = make.title();

      const again = response({ requestHash: 'another', response: 'another' });
      const saved = await library.save([make.creation({ title })], again);

      expect(saved).toEqual({ outcome: 'answered_before', stored: response() });
      expect(await library.save([], again)).toEqual(saved);
      expect(await library.findEntries([title.id])).toEqual([null]);
      expect(await allChanges()).toEqual([]);
    });

    test('give way once expired', async () => {
      const { library } = storage;
      await library.save([], response());
      const later = response({ createdAt: new Date(2000), expiresAt: new Date(3000) });

      const saved = await library.save([make.creation({ title: make.title() })], later);

      expect(saved).toEqual({ outcome: 'done', results: [{ saved: true }] });
      expect(await library.findResponse('key', new Date(2500))).toEqual(later);
    });

    test('are not kept if any write was refused', async () => {
      const title = make.title();
      const stub = make.stub(title);
      await save(make.creation({ title, stub }));

      const saved = await storage.library.save(
        [
          make.creation({ stub: make.stub(title) }),
          make.creation({ tasteRules: [make.tasteRule()] }),
        ],
        response(),
      );

      expect(saved).toMatchObject({ results: [{ saved: false }, { saved: true }] });
      expect(await storage.library.findResponse('key', new Date(1000))).toBeNull();
    });
  });

  describe('lists', () => {
    test('stubs come by newest viewing, then those with no date, in pages that do not overlap', async () => {
      const add = async (...days: (string | null)[]) => {
        const title = make.title();
        const stub = make.stub(title);
        const viewings = days.map((day) => make.viewing(stub, day));
        await save(make.creation({ title, stub, viewings }));
        return stub.id;
      };
      const unwatched = await add();
      const old = await add('2020-01-01');
      const tied = [await add('2024-05-06'), await add('2024-05-06', '2024-05-06', '2019-01-01')];
      const undated = await add(null);
      const newest = await add('2019-01-01', null, '2025-01-01');
      const alsoTied = await add('2024-05-06');
      await save(make.creation({ title: make.title() }));
      const expected = [newest, alsoTied, ...tied.toReversed(), old, undated, unwatched];

      const list = (page: PageRequest) => storage.library.listStubs({}, page);
      for (const limit of [1, 2, 3, 5, 7]) {
        expect((await readAll(list, limit)).map(({ stub }) => stub.id)).toEqual(expected);
      }
      const { items, next } = await list({ limit: 7 });
      expect(items.map(({ lastWatchedOn }) => lastWatchedOn)).toEqual([
        '2025-01-01',
        ...['2024-05-06', '2024-05-06', '2024-05-06'],
        '2020-01-01',
        null,
        null,
      ]);
      expect(next).toBeNull();
    });

    test('a page is stable when something newer arrives', async () => {
      const add = async (day: string) => {
        const title = make.title();
        const stub = make.stub(title);
        await save(make.creation({ title, stub, viewings: [make.viewing(stub, day)] }));
        return stub.id;
      };
      const [third, second] = [await add('2024-01-01'), await add('2024-01-02')];
      await add('2024-01-03');
      const first = await storage.library.listStubs({}, { limit: 1 });
      await add('2024-01-04');

      const rest = await storage.library.listStubs(
        {},
        { limit: 5, after: first.next ?? undefined },
      );

      expect(rest.items.map(({ stub }) => stub.id)).toEqual([second, third]);
    });

    test('stubs are filtered', async () => {
      const film = make.title({ genres: ['Drama'], originalLanguage: 'ja' });
      const filmStub = make.stub(film, { rating: 8, tags: ['cosy'] });
      const series = make.title({ kind: 'series', genres: ['Comedy'] });
      const seriesStub = make.stub(series, { status: 'dropped' });
      await save(
        make.creation({
          title: film,
          stub: filmStub,
          viewings: [make.viewing(filmStub, '2024-05-06'), make.viewing(filmStub, '2020-01-01')],
        }),
        make.creation({ title: series, stub: seriesStub }),
      );
      const kindsFound = async (filter: Parameters<Storage['library']['listStubs']>[0]) =>
        (await storage.library.listStubs(filter, { limit: 10 })).items.map(
          ({ title }) => title.kind,
        );

      expect(await kindsFound({})).toEqual(['film', 'series']);
      expect(await kindsFound({ statuses: ['dropped', 'paused'] })).toEqual(['series']);
      expect(await kindsFound({ statuses: [] })).toEqual([]);
      expect(await kindsFound({ kind: 'film' })).toEqual(['film']);
      expect(await kindsFound({ minRating: 8 })).toEqual(['film']);
      expect(await kindsFound({ minRating: 9 })).toEqual([]);
      expect(await kindsFound({ maxRating: 8 })).toEqual(['film']);
      expect(await kindsFound({ maxRating: 7 })).toEqual([]);
      expect(await kindsFound({ genre: 'Comedy' })).toEqual(['series']);
      expect(await kindsFound({ tag: 'cosy' })).toEqual(['film']);
      expect(await kindsFound({ language: 'ja' })).toEqual(['film']);
      expect(await kindsFound({ watchedFrom: '2020-01-01', watchedTo: '2020-01-01' })).toEqual([
        'film',
      ]);
      expect(await kindsFound({ watchedFrom: '2024-05-07' })).toEqual([]);
      expect(await kindsFound({ watchedTo: '2019-12-31' })).toEqual([]);
      expect(await kindsFound({ kind: 'film', statuses: ['dropped'] })).toEqual([]);
    });

    test('stubs are searched by all the words given, the last of which may be unfinished', async () => {
      const title = make.title({
        name: 'Shōgun',
        originalName: 'Tōdai',
        alternativeNames: ['Le Phare'],
      });
      const stub = make.stub(title, { reaction: 'Slow, not dull', tags: ['cosy'] });
      const viewings = [make.viewing(stub, null, { reaction: 'The foghorn' })];
      await save(make.creation({ title, stub, viewings }), make.creation({ title: make.title() }));
      const isFound = async (text: string) =>
        (await storage.library.listStubs({ text }, { limit: 10 })).items.length === 1;

      for (const text of [
        ...['Shogun', 'SHŌGUN', 'sho', 'todai', 'phare', 'slow', 'cosy', 'foghorn'],
        ...['foghorn shogun co', 'slow,dull', '  shogun ', '"shogun"', '', '  '],
      ]) {
        expect([text, await isFound(text)]).toEqual([text, true]);
      }
      for (const text of [
        ...['gun', 'sho cosy', 'lighthouse', 'shogun OR lighthouse', 'shogun NOT lighthouse'],
        ...['tags:cosy', '?!', '*', '"', '""', 'NEAR(slow dull)'],
      ]) {
        expect([text, await isFound(text)]).toEqual([text, false]);
      }
    });

    test('viewings come newest first, without those that have no date', async () => {
      const title = make.title();
      const stub = make.stub(title);
      const days = ['2024-01-01', '2024-01-02', null, '2024-01-01'];
      const viewings = days.map((day) => make.viewing(stub, day));
      await save(make.creation({ title, stub, viewings }));

      const listed = await readAll((page) => storage.library.listViewings(page), 1);

      expect(listed).toEqual(
        [viewings[1], viewings[3], viewings[0]].map((viewing) => ({ title, viewing })),
      );
    });

    test('changes come newest first, for everything or one record', async () => {
      const title = make.title();
      const stub = make.stub(title);
      const created = make.creation({ title, stub });
      const edited = make.edit(stub, {});
      await save(created);
      await save({ changes: [edited.change] });
      const { changeLog } = storage;
      const read = async (recordId?: string) =>
        (await readAll((page) => changeLog.listChanges({ recordId }, page), 1)).map(({ id }) => id);
      const ids = [...created.changes, edited.change].map(({ id }) => id);

      expect(await read()).toEqual(ids.toReversed());
      expect(await read(stub.id)).toEqual([ids[2], ids[1]]);
      expect(await changeLog.findChange(make.newId())).toBeNull();
    });

    test('the changes of one write share an ID, by which they are found, oldest first', async () => {
      const title = make.title();
      const together = make.creation({ title, stub: make.stub(title) });
      const apart = make.creation({ tasteRules: [make.tasteRule()] });
      await save(together, apart);
      const { changeLog } = storage;
      const find = async (id = '') => (await changeLog.findChange(id))?.writeId ?? '';
      const [writeId, otherId] = [
        await find(together.changes[0]?.id),
        await find(apart.changes[0]?.id),
      ];

      expect(idSchema.safeParse(writeId).success).toBe(true);
      expect(otherId).not.toBe(writeId);
      expect(await changeLog.findWrite(writeId)).toEqual(
        together.changes.map((change) => ({ ...change, undoneAt: null, writeId })),
      );
      expect(await changeLog.findWrite(make.newId())).toEqual([]);
      const { items } = await changeLog.listChanges({}, { limit: 10 });
      expect(items.map((change) => change.writeId)).toEqual([otherId, writeId, writeId]);
    });

    test('suggestions come last changed first, for one outcome', async () => {
      const title = make.title();
      const updatedAt = new Date(9);
      const suggestions = [
        make.suggestion(title, { updatedAt }),
        make.suggestion(title, { updatedAt }),
        make.suggestion(title, { updatedAt: new Date(10) }),
        make.suggestion(title, { outcome: 'dismissed' }),
      ];
      await save(make.creation({ title, suggestions }));
      const { taste } = storage;

      const open = await readAll((page) => taste.listSuggestions('open', page), 1);

      expect(open).toEqual(
        [suggestions[2], suggestions[1], suggestions[0]].map((suggestion) => ({
          title,
          suggestion,
        })),
      );
      const missing = make.newId();
      const [first] = suggestions;
      expect(await taste.findSuggestions([missing, first?.id ?? ''])).toEqual([null, first]);
    });

    test('taste rules come newest first, active or not', async () => {
      const createdAt = new Date(9);
      const rules = [
        make.tasteRule({ createdAt }),
        make.tasteRule({ createdAt }),
        make.tasteRule({ active: false }),
        make.tasteRule(),
      ];
      await save(make.creation({ tasteRules: rules }));
      const read = (active: boolean) =>
        readAll((page) => storage.taste.listTasteRules({ active }, page), 1);

      expect(await read(true)).toEqual([rules[3], rules[1], rules[0]]);
      expect(await read(false)).toEqual([rules[2]]);
    });

    test('a page holds at least one item and at most the maximum', async () => {
      const tasteRules = Array.from({ length: MAX_PAGE_SIZE + 1 }, () => make.tasteRule());
      await save(make.creation({ tasteRules }));
      const sizeFor = async (limit: number) =>
        (await storage.taste.listTasteRules({ active: true }, { limit })).items.length;

      expect(await sizeFor(1_000_000)).toBe(MAX_PAGE_SIZE);
      expect(await sizeFor(0)).toBe(1);
    });
  });
});

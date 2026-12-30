import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { createInMemoryStorage } from '#application/in-memory/storage.ts';
import type { KeyedRequest, SaveResult } from '#application/ports/library.ts';
import { MAX_LABELS, MAX_NAME_MATCHES, MAX_SEARCHED_VIEWINGS } from '#application/ports/library.ts';
import type { Page, PageRequest } from '#application/ports/page.ts';
import { readTasteProfile } from '#application/read-taste-profile.ts';
import { MAX_PAGE_SIZE } from '#domain/page.ts';
import { idSchema } from '#domain/record.ts';
import { STUB_ORDERS, type StubOrder } from '#domain/stub-order.ts';
import { PROFILE_TEXT_LIMIT } from '#domain/taste-profile.ts';
import type { Title } from '#domain/title.ts';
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

const request = (values: Partial<KeyedRequest> = {}): KeyedRequest => ({
  key: 'key',
  requestHash: 'hash',
  createdAt: new Date(1000),
  expiresAt: new Date(2000),
  reply: 'What came of it',
  ...values,
});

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

      expect(matches.map(({ entries }) => entries.map(({ title }) => title.id).sort())).toEqual([
        [dark.id, other.id],
        [matter.id],
        [],
        [],
        [],
        [],
      ]);
    });

    test('are found by a name with no letters or digits only if it is exactly that', async () => {
      const plus = make.title({ name: '+' });
      const other = make.title({ name: 'Plus', alternativeNames: ['!', '+'] });
      const more = make.title({ name: '+ +', originalName: '…' });
      await save(...[plus, other, more].map((title) => make.creation({ title })));

      const matches = await storage.library.matchNames(['+', 'plus', '…', '-', '++']);

      expect(matches.map(({ entries }) => entries.map(({ title }) => title.id).sort())).toEqual([
        [plus.id, other.id],
        [other.id],
        [more.id],
        [],
        [],
      ]);
    });

    test('are found by a name of only signs, whichever of them JSON escapes', async () => {
      const signs = ['"', '\\', '\\"', '"\\', '/', '…', '%', '_', '","', "'", '”'];
      const titles = signs.flatMap((sign) => [
        make.title({ name: sign }),
        make.title({ name: 'Other', alternativeNames: ['First', sign, `${sign}a`] }),
        // It holds the sign, and is not called that.
        make.title({
          name: 'Other',
          alternativeNames: [`a${sign}b`, `a"${sign}`, `${sign}${sign}`],
        }),
      ]);
      await save(...titles.map((title) => make.creation({ title })));

      const matches = await storage.library.matchNames(signs);

      const idsCalled = (sign: string) =>
        titles
          .filter(({ name, alternativeNames }) => [name, ...alternativeNames].includes(sign))
          .map(({ id }) => id);
      expect(matches.map(({ entries }) => entries.map(({ title }) => title.id).sort())).toEqual(
        signs.map(idsCalled),
      );
    });

    test('are matched by name up to a limit, and the result says if there were more', async () => {
      const named = (name: string, count: number) =>
        Array.from({ length: count }, () => make.creation({ title: make.title({ name }) }));
      const the = make.title({ name: 'The' });
      await save(
        ...named('The Paper Lighthouse', MAX_NAME_MATCHES),
        make.creation({ title: the }),
        ...named('Dark', MAX_NAME_MATCHES),
      );

      const [short, again, dark] = await storage.library.matchNames(['the', 'THE!', 'dark']);

      expect(short?.entries.map(({ title }) => title)).toEqual([the]);
      expect(short?.isCutShort).toBe(true);
      expect(again).toEqual(short);
      expect(dark?.entries).toHaveLength(MAX_NAME_MATCHES);
      expect(dark?.isCutShort).toBe(false);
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
          {
            saved: false,
            current: [
              { entity: 'title', record: title },
              { entity: 'stub', record: first.after },
            ],
          },
          { saved: true, writeId: expect.any(String) },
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
          { saved: true, writeId: expect.any(String) },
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
      const misfit = make.title();
      const misfitStub = make.stub(misfit);
      const good = make.creation({ tasteRules: [make.tasteRule()] });
      const edit = make.edit(stub, {});

      const mistakes = [
        { changes: [] },
        // An orphan, a parent with children, and a film viewing with a season.
        { changes: [make.change('stub', watched, null)] },
        make.creation({
          title: misfit,
          stub: misfitStub,
          viewings: [make.viewing(misfitStub, null, { seasonNumber: 1 })],
        }),
        // A stub that moves to another title.
        { changes: [make.edit(stub, { titleId: other.id }).change] },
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

    test('a write sent again is refused, and does not bring back what it wrote', async () => {
      const title = make.title();
      const stub = make.stub(title);
      const rule = make.tasteRule();
      const creation = make.creation({ tasteRules: [rule] });
      await save(make.creation({ title, stub }), creation);
      const second = make.edit(stub, { reaction: 'Second', tags: ['old'] });
      const third = make.edit(second.after, { reaction: 'Third', tags: ['new'] });
      await save({ changes: [second.change] });
      await save({ changes: [third.change] });
      await save({ changes: [make.change('taste_rule', rule, null)] });
      const before = await allChanges();

      for (const key of [undefined, 'one', 'two']) {
        const saved = await storage.library.save(
          [{ changes: [second.change] }, creation],
          key === undefined ? undefined : request({ key }),
        );
        expect(saved).toEqual({
          outcome: 'done',
          results: [
            { saved: false, current: [{ entity: 'stub', record: third.after }] },
            { saved: false, current: [] },
          ],
        });
      }

      expect(await storage.library.findEntries([title.id])).toMatchObject([{ stub: third.after }]);
      expect(await storage.taste.findTasteRule(rule.id)).toBeNull();
      expect(await allChanges()).toEqual(before);
    });

    test('refuses a title whose genres or external IDs have changed', async () => {
      const title = make.title({ genres: ['Drama'] });
      await save(make.creation({ title }));
      const comedy = { ...title, genres: ['Comedy'] };
      await save({ changes: [make.change('title', title, comedy)] });

      const refused = { saved: false, current: [{ entity: 'title', record: comedy }] };
      const linked = { ...title, externalIds: [{ provider: 'example', externalId: '1' }] };
      expect(
        await storage.library.save([{ changes: [make.change('title', title, linked)] }]),
      ).toEqual({ outcome: 'done', results: [refused] });

      const known = { ...comedy, externalIds: linked.externalIds };
      await save({ changes: [make.change('title', comedy, known)] });
      expect(
        await storage.library.save([{ changes: [make.change('title', comedy, null)] }]),
      ).toEqual({
        outcome: 'done',
        results: [{ saved: false, current: [{ entity: 'title', record: known }] }],
      });
    });

    test('refuses only the item that hangs on a title that has gone', async () => {
      const [title, gone] = [make.title(), make.title()];
      await save(make.creation({ title }), make.creation({ title: gone }));
      await save({ changes: [make.change('title', gone, null)] });
      const stub = make.stub(gone);

      const saved = await storage.library.save([
        make.creation({ stub, viewings: [make.viewing(stub, null)] }),
        make.creation({ suggestions: [make.suggestion(gone)] }),
        make.creation({ stub: make.stub(title) }),
      ]);

      expect(saved).toEqual({
        outcome: 'done',
        results: [
          { saved: false, current: [] },
          { saved: false, current: [] },
          { saved: true, writeId: expect.any(String) },
        ],
      });
    });

    test('refuses a kind correction or a viewing when the other was first', async () => {
      const [title, corrected] = [make.title(), make.title()];
      const [stub, correctedStub] = [make.stub(title), make.stub(corrected)];
      const series = { ...corrected, kind: 'series' } as const;
      await save(make.creation({ title }), make.creation({ title: corrected }));
      await save(make.creation({ stub, viewings: [make.viewing(stub, null)] }), {
        changes: [make.change('title', corrected, series)],
      });

      const saved = await storage.library.save([
        { changes: [make.change('title', title, { ...title, kind: 'series' })] },
        make.creation({ stub: correctedStub, viewings: [make.viewing(correctedStub, null)] }),
      ]);

      expect(saved).toEqual({
        outcome: 'done',
        results: [
          {
            saved: false,
            current: [
              { entity: 'title', record: title },
              { entity: 'stub', record: stub },
            ],
          },
          { saved: false, current: [{ entity: 'title', record: series }] },
        ],
      });
    });

    test('refuses a write that cannot be made along with an earlier one', async () => {
      const [gone, suggested, corrected] = [make.title(), make.title(), make.title()];
      const stub = make.stub(corrected);
      await save(
        make.creation({ title: gone }),
        make.creation({ title: suggested }),
        make.creation({ title: corrected, stub }),
      );
      const series = { ...corrected, kind: 'series' } as const;
      const viewing = make.change('viewing', null, make.viewing(stub, null));

      const saved = await storage.library.save([
        { changes: [make.change('title', gone, null)] },
        make.creation({ suggestions: [make.suggestion(gone)] }),
        make.creation({ suggestions: [make.suggestion(suggested)] }),
        { changes: [make.change('title', suggested, null)] },
        { changes: [make.change('title', corrected, series)] },
        { changes: [make.edit(stub, {}).change, viewing] },
        make.creation({ tasteRules: [make.tasteRule()] }),
      ]);

      expect(saved).toMatchObject({
        results: [
          { saved: true },
          { saved: false, current: [] },
          { saved: true },
          { saved: false, current: [{ record: suggested }, { entity: 'suggestion' }] },
          { saved: true },
          { saved: false, current: [{ record: series }, { record: stub }] },
          { saved: true },
        ],
      });
    });

    test('keeps one of an external ID listed twice, and refuses it to a second title', async () => {
      const externalId = { provider: 'example', externalId: '1' };
      const first = make.title({ externalIds: [externalId, { ...externalId }] });
      const second = make.title({ externalIds: [externalId] });
      const [third, fourth] = [make.title(), make.title()].map((title) => ({
        ...title,
        externalIds: [{ provider: 'example', externalId: '2' }],
      }));
      if (!third || !fourth) throw new Error('There are too few titles');
      const kept = { ...first, externalIds: [externalId] };

      const saved = await storage.library.save([
        make.creation({ title: first }),
        make.creation({ title: second }),
        { changes: [make.change('title', null, third), make.change('title', null, fourth)] },
      ]);

      expect(saved).toEqual({
        outcome: 'done',
        results: [
          { saved: true, writeId: expect.any(String) },
          { saved: false, current: [{ entity: 'title', record: kept }] },
          { saved: false, current: [] },
        ],
      });
      expect(await storage.library.findEntries([first.id, second.id, third.id])).toMatchObject([
        { title: kept },
        null,
        null,
      ]);
    });

    test('text and dates are read back as they were written, or never written', async () => {
      const rule = make.tasteRule({ text: '\0 no \0cafe\u0301 \ud83d' });
      await save(make.creation({ tasteRules: [rule] }));
      expect(await storage.taste.findTasteRule(rule.id)).toEqual({
        ...rule,
        text: 'no caf\u00e9 \ufffd',
      });

      for (const time of [Date.UTC(10_000, 0), -1]) {
        const beyond = make.tasteRule({ createdAt: new Date(time) });
        await expect(
          storage.library.save([make.creation({ tasteRules: [beyond] })]),
        ).rejects.toThrow();
      }
      expect(await allChanges()).toHaveLength(1);
    });

    test('saving nothing is allowed', async () => {
      expect(await storage.library.save([])).toEqual({ outcome: 'done', results: [] });
    });
  });

  describe('requests with a key', () => {
    /** One write that is made and one that is refused. */
    const partlyRefused = async () => {
      const title = make.title();
      const stub = make.stub(title);
      await save(make.creation({ title, stub }));
      return () => [
        make.creation({ tasteRules: [make.tasteRule()] }),
        make.creation({ stub: make.stub(title) }),
      ];
    };
    const rules = async () =>
      (await storage.taste.listTasteRules({ active: true }, { limit: 100 })).items;

    test('sent again, get the first results for each item and write nothing', async () => {
      const writes = await partlyRefused();
      const first = await storage.library.save(writes(), request());
      expect(first).toMatchObject({
        outcome: 'done',
        results: [{ saved: true }, { saved: false, current: [{ entity: 'stub' }] }],
      });
      const before = await allChanges();

      const repeated = { ...first, outcome: 'repeated', reply: 'What came of it', undone: [] };
      expect(await storage.library.save(writes(), request())).toEqual(repeated);
      expect(await storage.library.save([], request())).toEqual(repeated);
      expect(await storage.library.findRepeat(request())).toEqual(repeated);
      expect(await allChanges()).toEqual(before);
    });

    test('are told which of their writes were undone since', async () => {
      const { library, changeLog } = storage;
      const rules = [make.tasteRule(), make.tasteRule()];
      const writes = rules.map((rule) => make.creation({ tasteRules: [rule] }));
      await library.save(writes, request());
      const [rule] = rules;
      const [creation] = writes;
      const [created] = creation?.changes ?? [];
      if (!rule || !created) throw new Error('There is no rule');
      await save({ changes: [make.change('taste_rule', rule, null)], undoes: [created.id] });

      const undone = [(await changeLog.findChange(created.id))?.writeId];
      const repeated = { outcome: 'repeated', undone, results: [{ saved: true }, { saved: true }] };
      expect(await library.findRepeat(request())).toMatchObject(repeated);
      expect(await library.save(writes, request())).toMatchObject(repeated);
    });

    test('are told when the key was used for something else', async () => {
      await storage.library.save([make.creation({ tasteRules: [make.tasteRule()] })], request());
      const other = request({ requestHash: 'another' });

      const saved = await storage.library.save(
        [make.creation({ tasteRules: [make.tasteRule()] })],
        other,
      );

      expect(saved).toEqual({ outcome: 'key_reused' });
      expect(await storage.library.findRepeat(other)).toEqual({ outcome: 'key_reused' });
      expect(await rules()).toHaveLength(1);
    });

    test('may use the key again once it has expired', async () => {
      const { library } = storage;
      await library.save([], request());
      const later = request({ createdAt: new Date(2000), expiresAt: new Date(3000) });

      expect(await library.findRepeat(request({ createdAt: new Date(1999) }))).toEqual({
        outcome: 'repeated',
        results: [],
        reply: 'What came of it',
        undone: [],
      });
      expect(await library.findRepeat(later)).toBeNull();
      expect(await library.findRepeat(request({ key: 'other' }))).toBeNull();
      expect(await library.save([], later)).toEqual({ outcome: 'done', results: [] });
    });

    test('write once when sent ten times at once', async () => {
      const writes = await partlyRefused();

      const saved = await Promise.all(
        Array.from({ length: 10 }, () => storage.library.save(writes(), request())),
      );

      const outcomes = saved.map(({ outcome }) => outcome).sort();
      expect(outcomes).toEqual(['done', ...Array.from({ length: 9 }, () => 'repeated')]);
      const resultsOf = (each: SaveResult) => 'results' in each && each.results;
      const [first] = saved.map(resultsOf);
      expect(first).toMatchObject([{ saved: true }, { saved: false }]);
      for (const each of saved) expect(resultsOf(each)).toEqual(first);
      expect(await rules()).toHaveLength(1);
    });
  });

  describe('the profile', () => {
    const one = {
      liked: 1,
      disliked: 1,
      dropped: 1,
      recentViewings: 1,
      rules: 1,
      dismissals: 1,
    };
    const all = {
      liked: 10,
      disliked: 10,
      dropped: 10,
      recentViewings: 10,
      rules: 10,
      dismissals: 10,
    };
    const none = { total: 0, items: [] };

    test('is empty for an empty library', async () => {
      expect(await storage.taste.readProfile(all)).toEqual({
        liked: none,
        disliked: none,
        dropped: none,
        recentViewings: none,
        rules: none,
        dismissals: none,
      });
    });

    test('lists a title as dismissed only if it was the last answer', async () => {
      const title = make.title();
      const [earlier, later] = [new Date(10), new Date(20)];
      await save(
        make.creation({
          title,
          suggestions: [
            make.suggestion(title, { outcome: 'dismissed', updatedAt: earlier }),
            make.suggestion(title, { outcome: 'accepted', updatedAt: later }),
          ],
        }),
      );

      expect((await storage.taste.readProfile(all)).dismissals).toEqual(none);
    });

    test('gives a drop the reaction of its latest viewing that has one', async () => {
      const title = make.title({ kind: 'series' });
      const stub = make.stub(title, { status: 'dropped' });
      const season = (seasonNumber: number, reaction: string | null) =>
        make.viewing(stub, null, { seasonNumber, reaction });
      const viewings = [season(2, 'Too slow'), season(1, 'Fine'), season(3, null)];
      await save(make.creation({ title, stub, viewings }));

      expect((await storage.taste.readProfile(all)).dropped.items).toMatchObject([
        { reaction: null, viewingReaction: 'Too slow', reactionSeason: 2 },
      ]);
    });

    test('cuts long texts, to one letter more than a profile gives', async () => {
      const title = make.title();
      const stub = make.stub(title, { rating: 9, reaction: 'x'.repeat(4000) });
      const viewings = [make.viewing(stub, '2024-05-06', { reaction: 'y'.repeat(4000) })];
      const reason = 'z'.repeat(1000);
      const suggestions = [
        make.suggestion(title, { reason, outcome: 'dismissed', outcomeReason: reason }),
      ];
      await save(make.creation({ title, stub, viewings, suggestions }));

      const found = await storage.taste.readProfile(all);

      const kept = PROFILE_TEXT_LIMIT + 1;
      expect(found.liked.items[0]?.reaction).toHaveLength(kept);
      expect(found.recentViewings.items[0]?.viewing.reaction).toHaveLength(kept);
      expect(found.dismissals.items[0]?.suggestion.reason).toHaveLength(kept);
      expect(found.dismissals.items[0]?.suggestion.outcomeReason).toHaveLength(kept);
    });

    test('says of each title what a check needs, and no more', async () => {
      const title = make.title({ kind: 'series', name: 'Salt Road', runtimeMinutes: 50 });
      const stub = make.stub(title, {
        status: 'watching',
        rating: 6,
        reaction: 'Slow',
        reasons: ['too_slow'],
      });
      const viewings = [2, 1, 2].map((seasonNumber, place) =>
        make.viewing(stub, place === 2 ? null : `2024-0${place + 1}-06`, { seasonNumber }),
      );
      const suggestion = make.suggestion(title, { outcome: 'dismissed', outcomeReason: 'No' });
      await save(make.creation({ title, stub, viewings, suggestions: [suggestion] }));

      const { id, kind, name, year, endYear, runtimeMinutes } = title;
      const { outcome, outcomeReason, updatedAt } = suggestion;
      const checked = {
        title: { id, kind, name, year, endYear, runtimeMinutes },
        stub: { status: 'watching', rating: 6, reasons: ['too_slow'] },
        watched: { times: 3, seasons: [1, 2], lastOn: '2024-02-06' },
        suggestions: [{ id: suggestion.id, outcome, outcomeReason, updatedAt }],
      };
      expect(await storage.library.findChecked([make.newId(), id])).toEqual([null, checked]);
      expect(await storage.library.matchChecked(['salt road', 'nothing'])).toEqual([
        { entries: [checked], isCutShort: false },
        { entries: [], isCutShort: false },
      ]);
    });

    test('finds stubs by a reason, and profiles the reasons of a drop', async () => {
      const title = make.title({ kind: 'series', name: 'Salt Road' });
      const stub = make.stub(title, { status: 'dropped' });
      const viewings = [1, 2, 3].map((seasonNumber) =>
        make.viewing(stub, `2024-0${seasonNumber}-06`, {
          seasonNumber,
          reasons: seasonNumber === 2 ? ['funny', 'too_slow'] : [],
        }),
      );
      const other = make.title({ name: 'Silt' });
      const loved = make.stub(other, { rating: 9, reasons: ['funny'] });
      await save(
        make.creation({ title, stub, viewings }),
        make.creation({ title: other, stub: loved }),
      );

      const found = async (reason: 'funny' | 'gripping') =>
        (await storage.library.listStubs({ reason }, { limit: 10 }, '2026-12-28')).items.map(
          (item) => item.title.name,
        );
      // Those of viewings are not searched.
      expect(await found('funny')).toEqual(['Silt']);
      expect(await found('gripping')).toEqual([]);

      const profile = await storage.taste.readProfile(all);
      expect(profile.liked.items[0]).toMatchObject({ reasons: ['funny'] });
      expect(profile.dropped.items[0]).toMatchObject({
        reasons: [],
        viewingReasons: ['funny', 'too_slow'],
        reasonsSeason: 2,
      });
      expect(profile.recentViewings.items[1]?.viewing.reasons).toEqual(['funny', 'too_slow']);
    });

    test.for([
      // A series keeps them, as the season marks what they are of.
      { kind: 'series', viewingRating: 8, reasons: ['funny'] },
      { kind: 'film', viewingRating: 3, reasons: ['funny'] },
      { kind: 'film', viewingRating: 8, reasons: undefined },
    ] as const)(
      'explains a dropped $kind by a viewing rated $viewingRating only if it can',
      async ({ kind, viewingRating, reasons }) => {
        const title = make.title({ kind });
        const stub = make.stub(title, { status: 'dropped', rating: 3 });
        const season = kind === 'series' ? 1 : null;
        const told = make.viewing(stub, '2024-01-06', {
          seasonNumber: season,
          rating: viewingRating,
          reasons: ['funny'],
        });
        // The latest rated viewing is not the one that has the reasons.
        const later = make.viewing(stub, '2024-02-06', { seasonNumber: season, rating: 3 });
        await save(make.creation({ title, stub, viewings: [told, later] }));

        const { dropped } = await readTasteProfile({ taste: storage.taste });

        expect(dropped.items[0]?.reasons).toEqual(reasons);
      },
    );

    test('finds names that hold the words, and no reaction', async () => {
      const add = async (values: Partial<Title>, reaction: string | null = null) => {
        const title = make.title(values);
        await save(make.creation({ title, stub: make.stub(title, { reaction }) }));
        return title.id;
      };
      const plural = await add({ name: 'The Red Lanterns' });
      const other = await add({ name: 'Harbour', alternativeNames: ['Lantern Harbour'] });
      await add({ name: 'Paper Boats' }, 'That lantern!');
      const series = await add({ name: 'Lantern', kind: 'series' });
      const ids = async (query: { text: string; kind?: 'series' }, limit = 10) => {
        const { entries, isCutShort } = await storage.library.searchNames(query, limit);
        return { ids: entries.map(({ title }) => title.id).sort(), isCutShort };
      };

      expect(await ids({ text: 'lantern' })).toEqual({
        ids: [plural, other, series].sort(),
        isCutShort: false,
      });
      expect(await ids({ text: 'lantern', kind: 'series' })).toEqual({
        ids: [series],
        isCutShort: false,
      });
      expect((await ids({ text: 'lantern' }, 2)).isCutShort).toBe(true);
      expect(await ids({ text: '+' })).toEqual({ ids: [], isCutShort: false });

      // The words are of one name, and not some of one and some of another.
      const two = await add({ name: 'Quay', alternativeNames: ['Red Road', 'Safe Haven'] });
      const one = await add({ name: 'Pier', alternativeNames: ['The Red Haven'] });
      expect(await ids({ text: 'red haven' })).toEqual({ ids: [one], isCutShort: false });
      expect((await ids({ text: 'haven' })).ids).toEqual([two, one].sort());
      // Those that were left out do not take the place of one that fits.
      expect(await ids({ text: 'red haven' }, 1)).toEqual({ ids: [one], isCutShort: false });
    });

    test('orders each list, caps it and counts all there are', async () => {
      const at = new Date(10);
      const titles = [10, 8, 8, 7, 5, 4, 1, 1, null].map((rating, place) => {
        const title = make.title({ name: `Title ${place}`, overview: 'Long' });
        const status = place % 2 === 0 ? 'dropped' : 'watched';
        const stub = make.stub(title, {
          rating,
          status,
          reaction: `${place}`,
          updatedAt: place < 5 ? at : new Date(place),
        });
        return { title, stub };
      });
      const writes = titles.map(({ title, stub }) =>
        make.creation({
          title,
          stub,
          viewings: [make.viewing(stub, '2024-05-06'), make.viewing(stub, null)],
          suggestions: [
            make.suggestion(title, { outcome: 'dismissed', updatedAt: new Date(5) }),
            make.suggestion(title, { outcome: 'dismissed', updatedAt: at }),
            make.suggestion(title),
          ],
        }),
      );
      const rules = [make.tasteRule(), make.tasteRule(), make.tasteRule({ active: false })];
      await save(...writes, make.creation({ tasteRules: rules }));
      const names = (items: { title: { name: string } }[]) =>
        items.map(({ title }) => Number(title.name.slice(6)));

      const found = await storage.taste.readProfile(all);

      expect(names(found.liked.items)).toEqual([0, 2, 1]);
      expect(names(found.disliked.items)).toEqual([7, 6, 5]);
      expect(names(found.dropped.items)).toEqual([4, 2, 0, 8, 6]);
      expect(found.liked.items[0]).toEqual({
        title: { titleId: titles[0]?.title.id, kind: 'film', name: 'Title 0', year: 2019 },
        status: 'dropped',
        rating: 10,
        reaction: '0',
        reasons: [],
        viewingRating: null,
        ratedSeason: null,
        ratedAfterSeason: null,
      });
      expect(found.dropped.items[0]).toMatchObject({ viewingReaction: null, reactionSeason: null });
      expect(found.dropped.items[0]).toMatchObject({ viewingReasons: [], reasonsSeason: null });
      expect(found.recentViewings.total).toBe(9);
      expect(names(found.recentViewings.items)).toEqual([8, 7, 6, 5, 4, 3, 2, 1, 0]);
      const lastWrittenBy = { actor: 'assistant', clientName: 'Example' };
      expect(found.rules).toEqual({
        total: 2,
        items: [rules[1], rules[0]].map((rule) => ({
          rule: { id: rule?.id, kind: rule?.kind, text: rule?.text },
          lastWrittenBy,
        })),
      });
      expect(found.dismissals.total).toBe(9);
      expect(names(found.dismissals.items)).toEqual([8, 7, 6, 5, 4, 3, 2, 1, 0]);

      const capped = await storage.taste.readProfile(one);
      for (const [list, { total, items }] of Object.entries(capped)) {
        const whole = found[list as keyof typeof found];
        expect({ total, items }).toEqual({ total: whole.total, items: whole.items.slice(0, 1) });
      }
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

      const list = (page: PageRequest) => storage.library.listStubs({}, page, '2026-12-27');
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

    test('are sorted as asked, by the whole library, across page ends', async () => {
      const add = async (name: string, rating: number | null, ...days: (string | null)[]) => {
        const title = make.title({ name });
        const stub = make.stub(title, { rating });
        const viewings = days.map((day) => make.viewing(stub, day));
        await save(make.creation({ title, stub, viewings }));
        return name;
      };
      await add('écho', 7, '2024-05-06');
      await add('Echo 2', null, '2024-05-06', '2019-01-01');
      await add('Delta', 9, '2024-05-06');
      await add('Old', 10, '2020-01-01');
      await add('Zulu', 8);
      await add('Ångström', 8, null);
      await add('1917', 8);
      await add('"Quoted"', null);
      await add('Мир', 2);
      await add('amber', null);
      await add('Øst', 2, '2025-01-01');
      // Two of one name, which only the ID can tell apart.
      await add('Twin', 5);
      await add('Twin', 5);

      const names = async (order: StubOrder, limit: number) =>
        (
          await readAll(
            (page) => storage.library.listStubs({}, { ...page, order }, '2026-12-27'),
            limit,
          )
        ).map(({ title }) => title.name);
      const expected: Record<StubOrder, string[]> = {
        latest: [
          ...['Øst', 'Delta', 'écho', 'Echo 2', 'Old'],
          ...['Ångström', 'Zulu', '1917', 'Twin', 'Twin', 'Мир', 'amber', '"Quoted"'],
        ],
        rating: [
          ...['Old', 'Delta', 'Ångström', 'Zulu', '1917', 'écho', 'Twin', 'Twin'],
          ...['Øst', 'Мир', 'amber', 'Echo 2', '"Quoted"'],
        ],
        name: [
          ...['amber', 'Ångström', 'Delta', 'écho', 'Echo 2', 'Old', 'Øst', 'Twin', 'Twin'],
          ...['Zulu', '"Quoted"', '1917', 'Мир'],
        ],
      };

      for (const order of STUB_ORDERS) {
        for (const limit of [1, 2, 3, 5, 50]) {
          expect([order, limit, await names(order, limit)]).toEqual([
            order,
            limit,
            expected[order],
          ]);
        }
      }
    });

    test.for(STUB_ORDERS)(
      'names that tie in %s go without their article, across the end of a page',
      async (order) => {
        for (const [name, originalLanguage] of [
          ['The Glass Orchard', null],
          ['A Harbour', 'en'],
          ['A Casa', 'pt'],
          ['A Zither', null],
          ['The', null],
          ['An ...', 'en'],
          ['Theory of Tides', 'en'],
          ['Hollow', 'en'],
          ['The 3 Rooms', 'en'],
          ['THE  Écho', 'fr'],
        ] as const) {
          const title = make.title({ name, originalLanguage });
          await save(make.creation({ title, stub: make.stub(title, { rating: 6 }) }));
        }

        for (const limit of [1, 2, 4, 50]) {
          const all = await readAll(
            (page) => storage.library.listStubs({}, { ...page, order }, '2026-12-27'),
            limit,
          );
          expect([limit, all.map(({ title }) => title.name)]).toEqual([
            limit,
            [
              ...[
                'A Casa',
                'A Zither',
                'An ...',
                'THE  Écho',
                'The Glass Orchard',
                'A Harbour',
                'Hollow',
              ],
              ...['The', 'Theory of Tides', 'The 3 Rooms'],
            ],
          ]);
        }
      },
    );

    test('a sorted page goes on from the start of its group if its last stub has gone', async () => {
      for (const name of ['Alpha', 'Bravo', 'Charlie']) {
        const title = make.title({ name });
        await save(make.creation({ title, stub: make.stub(title, { rating: 6 }) }));
      }
      const gone = { sortedBy: 6, id: make.title().id };

      const { items } = await storage.library.listStubs(
        {},
        { limit: 5, after: gone, order: 'rating' },
        '2026-12-27',
      );

      expect(items.map(({ title }) => title.name)).toEqual(['Alpha', 'Bravo', 'Charlie']);
    });

    test('a sorted list is filtered like any other', async () => {
      const film = make.title({ name: 'Beacon' });
      const series = make.title({ name: 'Anchor', kind: 'series' });
      await save(
        make.creation({ title: film, stub: make.stub(film) }),
        make.creation({ title: series, stub: make.stub(series, { status: 'paused' }) }),
      );

      const { items } = await storage.library.listStubs(
        { statuses: ['watched'], kind: 'film' },
        { limit: 5, order: 'name' },
        '2026-12-27',
      );

      expect(items.map(({ title }) => title.name)).toEqual(['Beacon']);
    });

    test('a stub says how exact the date of its newest viewing is', async () => {
      const title = make.title();
      const stub = make.stub(title);
      const viewings = [
        make.viewing(stub, '2023-05-06'),
        make.viewing(stub, '2024-01-01'),
        make.viewing(stub, '2024-01-01', { datePrecision: 'year' }),
      ];
      const unwatched = make.title();
      await save(
        make.creation({ title, stub, viewings }),
        make.creation({ title: unwatched, stub: make.stub(unwatched) }),
      );

      expect((await storage.library.listStubs({}, { limit: 5 }, '2026-12-27')).items).toMatchObject(
        [
          { lastWatchedOn: '2024-01-01', lastWatchedPrecision: 'year' },
          { lastWatchedOn: null, lastWatchedPrecision: 'unknown' },
        ],
      );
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
      const first = await storage.library.listStubs({}, { limit: 1 }, '2026-12-27');
      await add('2024-01-04');

      const rest = await storage.library.listStubs(
        {},
        { limit: 5, after: first.next ?? undefined },
        '2026-12-27',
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
        (await storage.library.listStubs(filter, { limit: 10 }, '2026-12-27')).items.map(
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
        (await storage.library.listStubs({ text }, { limit: 10 }, '2026-12-27')).items.length === 1;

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

    test('stubs are searched by the reactions of the viewings logged last, and older ones return', async () => {
      const title = make.title();
      const stub = make.stub(title);
      const viewings = Array.from({ length: MAX_SEARCHED_VIEWINGS + 1 }, (_, place) =>
        // The dates run the other way, as what counts is when each was logged.
        make.viewing(stub, `${2020 - (place % 100)}-01-01`, { reaction: `word${place}` }),
      );
      const silent = make.viewing(stub, null);
      await save(make.creation({ title, stub, viewings: [...viewings, silent] }));
      const isFound = async (text: string) =>
        (await storage.library.listStubs({ text }, { limit: 1 }, '2026-12-27')).items.length === 1;

      expect([await isFound('word0'), await isFound('word1')]).toEqual([false, true]);
      expect(await isFound(`word${MAX_SEARCHED_VIEWINGS}`)).toBe(true);

      const last = viewings.at(-1) ?? null;
      const { change } = make.edit(stub, {});
      await save({ changes: [change, make.change('viewing', last, null)] });
      expect(await isFound('word0')).toBe(true);
    });

    test('marks are part of a word, and only the ones on Latin letters are ignored', async () => {
      const names = ['Мой', 'かば', 'किताब', 'ร้าน', 'Οδός', 'Shōgun', 'Sho\u0304gun'];
      for (const name of names) {
        const title = make.title({ name });
        await save(make.creation({ title, stub: make.stub(title) }));
      }
      const find = async (text: string) =>
        (await storage.library.listStubs({ text }, { limit: 10 }, '2026-12-27')).items.map(
          ({ title }) => title.name,
        );

      expect(await find('мои')).toEqual([]);
      expect(await find('мой')).toEqual(['Мой']);
      expect(await find('か')).toEqual(['かば']);
      expect(await find('が')).toEqual([]);
      expect(await find('ताब')).toEqual([]);
      expect(await find('किता')).toEqual(['किताब']);
      expect(await find('าน')).toEqual([]);
      expect(await find('ΟΔΌΣ')).toEqual(['Οδός']);
      expect(await find('shogun')).toEqual(['Shōgun', 'Shōgun']);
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

    test('what titles with a stub have is counted, the most used first', async () => {
      const [one, two, listedOnce, notListed] = [
        make.title({ genres: ['Drama', 'Crime'], originalLanguage: 'ja' }),
        make.title({ genres: ['Drama'], originalLanguage: 'ja' }),
        make.title({ genres: ['Comedy'], originalLanguage: 'fr' }),
        make.title({ genres: ['Horror'], originalLanguage: 'de' }),
      ];
      await save(
        make.creation({ title: one, stub: make.stub(one, { tags: ['cosy', 'rainy'] }) }),
        make.creation({ title: two, stub: make.stub(two, { tags: ['rainy'] }) }),
        make.creation({ title: listedOnce, stub: make.stub(listedOnce) }),
        make.creation({ title: notListed }),
      );

      expect(await storage.library.countLabels()).toEqual({
        genres: [
          { name: 'Drama', titles: 2 },
          { name: 'Comedy', titles: 1 },
          { name: 'Crime', titles: 1 },
        ],
        tags: [
          { name: 'rainy', titles: 2 },
          { name: 'cosy', titles: 1 },
        ],
        languages: [
          { name: 'ja', titles: 2 },
          { name: 'fr', titles: 1 },
        ],
      });
    });

    test('no more labels are counted than the limit', async () => {
      const tagged = Array.from({ length: 11 }, (_, place) => {
        const title = make.title();
        const tags = Array.from({ length: 20 }, (_each, at) => `tag ${place} ${at}`);
        return make.creation({ title, stub: make.stub(title, { tags }) });
      });
      await save(...tagged);

      expect((await storage.library.countLabels()).tags).toHaveLength(MAX_LABELS);
    });

    test('the title of a record is known by what was last said of it, even once it has gone', async () => {
      const title = make.title({ year: 1987 });
      const stub = make.stub(title);
      const suggestion = make.suggestion(title);
      const rule = make.tasteRule();
      await save(make.creation({ title, stub, suggestions: [suggestion] }));
      await save(make.creation({ tasteRules: [rule] }));
      const { changeLog } = storage;
      const ids = [rule.id, suggestion.id, make.newId(), stub.id, title.id, stub.id];
      const ref = { titleId: title.id, kind: 'film', name: title.name, year: 1987 };

      expect(await changeLog.findTitlesOf(ids)).toEqual([null, ref, null, ref, ref, ref]);

      const renamed = { ...title, name: 'Silt', year: null };
      await save({ changes: [make.change('title', title, renamed)] });
      const renamedRef = { ...ref, name: 'Silt', year: null };
      expect(await changeLog.findTitlesOf([stub.id])).toEqual([renamedRef]);

      await save({
        changes: [
          make.change('suggestion', suggestion, null),
          make.change('stub', stub, null),
          make.change('title', renamed, null),
        ],
      });
      expect(await changeLog.findTitlesOf([stub.id, title.id])).toEqual([renamedRef, renamedRef]);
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

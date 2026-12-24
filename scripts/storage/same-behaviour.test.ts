import * as fc from 'fast-check';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createInMemoryStorage } from '#application/in-memory/storage.ts';
import type { KeyedRequest, SaveResult, Write } from '#application/ports/library.ts';
import type { Change } from '#domain/change.ts';
import type { Stub } from '#domain/stub.ts';
import type { Suggestion } from '#domain/suggestion.ts';
import type { TasteRule } from '#domain/taste-rule.ts';
import { type Title, titleSchema } from '#domain/title.ts';
import type { Viewing } from '#domain/viewing.ts';
import { createExamples, saveAll } from './examples.ts';
import {
  createD1Storage,
  createTestIds,
  openD1Storage,
  type Storage,
} from './storage-under-test.ts';

let local: Awaited<ReturnType<typeof openD1Storage>>;

beforeAll(async () => {
  local = await openD1Storage();
}, 30_000);

afterAll(() => local.close());

const createId = createTestIds();

const small = fc.nat({ max: 7 });
const flag = fc.boolean();
const names = fc.subarray(['cosy', 'rainy', 'snug']);
const externalIds = fc
  .array(fc.constantFrom('1', '2', '3'), { maxLength: 2 })
  .map((ids) => ids.map((externalId) => ({ provider: 'example', externalId })));

/** Numbers pick from whatever there is by then, among it records long since changed or deleted. */
const item = fc.oneof(
  fc.record({ do: fc.constant('add title'), externalIds, genres: names, withStub: flag }),
  fc.record({ do: fc.constant('edit title'), which: small, externalIds, genres: names }),
  fc.record({ do: fc.constant('correct kind'), which: small, takesViewings: flag }),
  fc.record({ do: fc.constant('delete title'), which: small, takesAll: flag }),
  fc.record({ do: fc.constant('add stub'), which: small, isFilm: flag }),
  fc.record({
    do: fc.constant('edit stub'),
    which: small,
    tags: names,
    addsViewing: flag,
    isFilm: flag,
  }),
  fc.record({ do: fc.constant('delete viewing'), which: small }),
  fc.record({ do: fc.constant('suggest'), which: small }),
  fc.record({ do: fc.constant('add rule') }),
  fc.record({ do: fc.constant('edit rule'), which: small, isDeleted: flag }),
);
type Item = typeof item extends fc.Arbitrary<infer Value> ? Value : never;

const step = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.record({
      do: fc.constant('save'),
      items: fc.array(item, { minLength: 1, maxLength: 4 }),
      key: fc.option(small, { nil: undefined }),
    }),
  },
  // The same changes again, with the key they had, another or none.
  {
    weight: 2,
    arbitrary: fc.record({
      do: fc.constant('replay'),
      which: small,
      key: fc.option(small, { nil: undefined }),
      isSameHash: flag,
    }),
  },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('undo'), which: small }) },
);

/** Turns steps into writes. It remembers every version of every record, so many writes are stale. */
function createActor() {
  const make = createExamples();
  const titles: Title[] = [];
  const stubs: Stub[] = [];
  const viewings: Viewing[] = [];
  const suggestions: Suggestion[] = [];
  const rules: TasteRule[] = [];
  const saves: Write[][] = [];
  const pick = <Value>(from: readonly Value[], which: number) =>
    from.length > 0 ? from[from.length - 1 - (which % from.length)] : undefined;
  const lastOf = <Value extends { id: string }>(from: readonly Value[], id: string) =>
    from.findLast((each) => each.id === id);
  const keep = <Value>(list: Value[], value: Value) => {
    list.push(value);
    return value;
  };
  const season = (isFilm: boolean) => ({ seasonNumber: isFilm ? null : 1 });
  const editStub = (stub: Stub, tags = stub.tags) => {
    const { after, change } = make.edit(stub, { tags });
    keep(stubs, after);
    return change;
  };

  function changesFor(wanted: Item): Change[] {
    const which = 'which' in wanted ? wanted.which : 0;
    const title = pick(titles, which);
    const stub = pick(stubs, which);
    switch (wanted.do) {
      case 'add title': {
        if (!('withStub' in wanted)) return [];
        const added = keep(
          titles,
          make.title({ externalIds: wanted.externalIds, genres: wanted.genres }),
        );
        const change = make.change('title', null, added);
        if (!wanted.withStub) return [change];
        return [change, make.change('stub', null, keep(stubs, make.stub(added)))];
      }
      case 'edit title': {
        if (!title || !('genres' in wanted)) return [];
        // The time stands still on purpose, so that only the links may tell versions apart.
        const { externalIds: ids, genres } = wanted;
        return [make.change('title', title, keep(titles, { ...title, externalIds: ids, genres }))];
      }
      case 'correct kind': {
        if (!title || !('takesViewings' in wanted)) return [];
        const kind = title.kind === 'film' ? 'series' : 'film';
        const change = make.change('title', title, keep(titles, { ...title, kind }));
        const own = stubs.findLast(({ titleId }) => titleId === title.id);
        if (!own || !wanted.takesViewings) return [change];
        const ids = new Set(viewings.filter(({ stubId }) => stubId === own.id).map(({ id }) => id));
        return [
          change,
          editStub(own),
          ...[...ids].flatMap((id) => {
            const viewing = lastOf(viewings, id);
            if (!viewing) return [];
            const after = keep(viewings, { ...viewing, ...season(kind === 'film') });
            return [make.change('viewing', viewing, after)];
          }),
        ];
      }
      case 'delete title': {
        if (!title || !('takesAll' in wanted)) return [];
        const own = stubs.findLast(({ titleId }) => titleId === title.id);
        const deletion = make.change('title', title, null);
        if (!own || !wanted.takesAll) return [deletion];
        return [deletion, make.change('stub', own, null)];
      }
      case 'add stub': {
        if (!title || !('isFilm' in wanted)) return [];
        const added = keep(stubs, make.stub(title));
        const viewing = keep(viewings, make.viewing(added, null, season(wanted.isFilm)));
        return [make.change('stub', null, added), make.change('viewing', null, viewing)];
      }
      case 'edit stub': {
        if (!stub || !('addsViewing' in wanted)) return [];
        const change = editStub(stub, wanted.tags);
        if (!wanted.addsViewing) return [change];
        const viewing = keep(viewings, make.viewing(stub, '2024-05-06', season(wanted.isFilm)));
        return [change, make.change('viewing', null, viewing)];
      }
      case 'delete viewing': {
        const viewing = pick(viewings, which);
        const own = viewing && lastOf(stubs, viewing.stubId);
        return own ? [editStub(own), make.change('viewing', viewing, null)] : [];
      }
      case 'suggest':
        return title
          ? [make.change('suggestion', null, keep(suggestions, make.suggestion(title)))]
          : [];
      case 'add rule':
        return [make.change('taste_rule', null, keep(rules, make.tasteRule()))];
      default: {
        const rule = pick(rules, which);
        if (!rule || !('isDeleted' in wanted)) return [];
        const after = wanted.isDeleted ? null : keep(rules, { ...rule, active: !rule.active });
        return [make.change('taste_rule', rule, after)];
      }
    }
  }

  function undoOf(write: Write): Write {
    const changes = write.changes.map((change): Change => {
      if (change.entity !== 'stub' || !change.before || !change.after) {
        return {
          ...change,
          id: make.newId(),
          before: change.after,
          after: change.before,
        } as Change;
      }
      const after = { ...change.before, version: change.after.version + 1 };
      return { ...change, id: make.newId(), before: change.after, after };
    });
    return { changes, undoes: write.changes.map(({ id }) => id) };
  }

  return {
    writesFor(wanted: readonly Item[]): Write[] {
      const writes = wanted
        .map((each) => ({ changes: changesFor(each) }))
        .filter(({ changes }) => changes.length > 0);
      saves.push(writes);
      return writes;
    },
    replay: (which: number) => pick(saves, which) ?? [],
    undo(which: number): Write[] {
      const write = pick(saves.flat(), which);
      const writes = write ? [undoOf(write)] : [];
      saves.push(writes);
      return writes;
    },
    ids: () => ({
      titles: [...new Set(titles.map(({ id }) => id))],
      suggestions: [...new Set(suggestions.map(({ id }) => id))],
    }),
  };
}

/** Write IDs differ between any two saves, so each is replaced by the order it was first seen in. */
function createNumbering() {
  const seen = new Map<string, number>();
  return (writeId: string | null) => {
    if (writeId === null) return null;
    const number = seen.get(writeId) ?? seen.size;
    seen.set(writeId, number);
    return number;
  };
}

async function outcomeOf(
  storage: Storage,
  numbered: ReturnType<typeof createNumbering>,
  writes: readonly Write[],
  request: KeyedRequest | undefined,
) {
  const saved: SaveResult | 'threw' = await storage.library
    .save(writes, request)
    .catch(() => 'threw' as const);
  if (saved === 'threw') return { outcome: saved };
  if (!('results' in saved)) return saved;
  const results = saved.results.map((result) =>
    result.saved ? { saved: true, write: numbered(result.writeId) } : result,
  );
  if (saved.outcome === 'done') return { ...saved, results };
  return { ...saved, results, undone: saved.undone.map(numbered).sort() };
}

async function everythingIn(
  { library, changeLog, taste }: Storage,
  numbered: ReturnType<typeof createNumbering>,
  ids: { titles: string[]; suggestions: string[] },
) {
  const page = { limit: 100 };
  const { items: changes } = await changeLog.listChanges({}, page);
  return {
    entries: await library.findEntries(ids.titles),
    stubs: await library.listStubs({}, page),
    found: await library.listStubs({ text: 'cosy' }, page),
    suggestions: await taste.findSuggestions(ids.suggestions),
    rules: [
      await taste.listTasteRules({ active: true }, page),
      await taste.listTasteRules({ active: false }, page),
    ],
    changes: changes.toReversed().map(({ writeId, ...change }) => [numbered(writeId), change]),
  };
}

test('both versions do the same with any run of saves, replays and undos', async () => {
  const outcomes = new Set<string>();
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 12 }), async (steps) => {
      await local.empty();
      const actor = createActor();
      const versions = [createInMemoryStorage(createTestIds()), createD1Storage(local.d1)].map(
        (storage) => ({ storage, numbered: createNumbering() }),
      );
      for (const [place, wanted] of steps.entries()) {
        const writes =
          'items' in wanted
            ? actor.writesFor(wanted.items)
            : wanted.do === 'undo'
              ? actor.undo(wanted.which)
              : actor.replay(wanted.which);
        const key = 'key' in wanted ? wanted.key : undefined;
        const request =
          key === undefined
            ? undefined
            : {
                key: `key ${key}`,
                requestHash: 'isSameHash' in wanted && !wanted.isSameHash ? 'other' : 'hash',
                createdAt: new Date(1000 + place),
                expiresAt: new Date(1005 + place),
                reply: `reply ${place}`,
              };
        const results = [];
        for (const { storage, numbered } of versions) {
          results.push(await outcomeOf(storage, numbered, writes, request));
        }
        const [inMemory, inD1] = results;
        expect(inD1).toEqual(inMemory);
        if (inMemory) outcomes.add(inMemory.outcome);
        if (inMemory && 'results' in inMemory) {
          for (const { saved } of inMemory.results) outcomes.add(saved ? 'saved' : 'refused');
        }
      }
      const states = [];
      for (const { storage, numbered } of versions) {
        states.push(await everythingIn(storage, numbered, actor.ids()));
      }
      expect(states[1]).toEqual(states[0]);
    }),
    { numRuns: 150 },
  );
  // Nothing is shown by runs in which nothing much happens.
  expect([...outcomes].sort()).toEqual(
    expect.arrayContaining(['done', 'key_reused', 'refused', 'repeated', 'saved']),
  );
}, 120_000);

test('whatever can be saved is read back as it was saved', async () => {
  const text = fc.string({ unit: 'binary', minLength: 1, maxLength: 20 });
  const number = fc.option(fc.maxSafeInteger());
  await local.empty();
  const versions = [createInMemoryStorage(createTestIds()), createD1Storage(local.d1)];
  let readBack = 0;
  await fc.assert(
    fc.asyncProperty(
      fc.record({
        name: text,
        originalName: text,
        alternativeNames: fc.array(text),
        genres: fc.array(text),
        externalIds: fc.array(fc.record({ provider: text, externalId: text })),
        year: number,
        refreshedAt: fc.date({ noInvalidDate: true }),
      }),
      fc.date({ min: new Date(-1e14), max: new Date(4e14), noInvalidDate: true }),
      async (values, createdAt) => {
        const make = createExamples();
        const title = make.title({ ...values, id: createId(), createdAt });
        const parsed = titleSchema.safeParse(title);
        fc.pre(parsed.success);
        const change = { ...make.change('title', null, title), id: createId() };
        for (const { library, changeLog } of versions) {
          const saved = await library.save([{ changes: [change] }]);
          // Refused if an earlier run used one of the external IDs.
          if (saved.outcome !== 'done' || !saved.results[0]?.saved) continue;
          readBack += 1;
          const [entry] = await library.findEntries([title.id]);
          expect(entry?.title).toEqual(parsed.data);
          expect((await changeLog.findChange(change.id))?.after).toEqual(parsed.data);
        }
      },
    ),
  );
  expect(readBack).toBeGreaterThan(100);
}, 60_000);

test('both versions find the same words in any script', async () => {
  const letters = fc.constantFrom(
    ...['a', 'A', 'e', 'é', 'E\u0301', 'ō', 'o\u0304', 'ß', 'İ', 'ı', 'ñ', '7'],
    ...['и', 'й', 'И\u0306', 'ё', 'ς', 'Σ', 'ό', 'ι', 'か', 'が', 'か\u3099', '東'],
    ...['कि', 'ता', 'ब', 'ร้', 'า', 'น', 'שָ', 'ל', 'عَ', 'ب', '한', ' ', '-', "'"],
  );
  const text = fc.array(letters, { minLength: 1, maxLength: 5 }).map((parts) => parts.join(''));

  await fc.assert(
    fc.asyncProperty(
      fc.array(text, { minLength: 2, maxLength: 8 }),
      fc.array(text, { minLength: 1, maxLength: 5 }),
      async (written, wanted) => {
        await local.empty();
        const make = createExamples();
        const writes = written
          .filter((name) => name.trim() !== '')
          .map((name) => {
            const title = make.title({ name });
            return make.creation({ title, stub: make.stub(title) });
          });
        const versions = [createInMemoryStorage(createTestIds()), createD1Storage(local.d1)];
        const found = [];
        for (const { library } of versions) {
          await saveAll(library, writes);
          const lists = [];
          // What was written is searched for too, or little would ever be found.
          for (const search of [...wanted, ...written]) {
            lists.push([search, (await library.listStubs({ text: search }, { limit: 10 })).items]);
          }
          const matches = (await library.matchNames([...wanted, ...written])).map((match) => ({
            ...match,
            entries: match.entries.map(({ title }) => title.id).sort(),
          }));
          found.push({ lists, matches });
        }
        expect(found[1]).toEqual(found[0]);
      },
    ),
    { numRuns: 100 },
  );
}, 120_000);

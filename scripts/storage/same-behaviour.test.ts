import * as fc from 'fast-check';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { createInMemoryStorage } from '#application/in-memory/storage.ts';
import type { JobState } from '#application/ports/jobs.ts';
import type { KeyedRequest, SaveResult, Write } from '#application/ports/library.ts';
import type { RefreshedSeries } from '#application/ports/seasons.ts';
import type { Change } from '#domain/change.ts';
import type { Cursor } from '#domain/page.ts';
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
  .map((ids) => ids.map((externalId) => ({ provider: 'tvmaze', externalId })));

/** Numbers pick from whatever there is by then, among it records long since changed or deleted. */
const item = fc.oneof(
  fc.record({
    do: fc.constant('add title'),
    externalIds,
    genres: names,
    withStub: flag,
    isSeries: flag,
  }),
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
  // What a catalogue said of some titles, which another step may have been first to save.
  {
    weight: 4,
    arbitrary: fc.record({
      do: fc.constant('refresh'),
      titles: fc.uniqueArray(small, { maxLength: 3 }),
      externalId: fc.constantFrom('1', '2', '3'),
      endYear: fc.constantFrom(null, null, 2026),
      seasons: fc.uniqueArray(
        fc.record({
          number: fc.integer({ min: 1, max: 3 }),
          name: fc.constantFrom(null, 'Winter'),
          episodeCount: fc.constantFrom(null, 6),
          premieredOn: fc.constantFrom(null, '2024-05-01', '2027-01-01'),
        }),
        { selector: ({ number }) => number, maxLength: 3 },
      ),
      isLate: flag,
    }),
  },
);
type Refresh = Extract<
  typeof step extends fc.Arbitrary<infer Value> ? Value : never,
  { do: 'refresh' }
>;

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
          make.title({
            kind: wanted.isSeries ? 'series' : 'film',
            externalIds: wanted.externalIds,
            genres: wanted.genres,
          }),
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
    refreshed: ({ titles: wanted, externalId, endYear, seasons }: Refresh) =>
      [...new Set(wanted.flatMap((which) => pick(titles, which)?.id ?? []))].map((titleId) => ({
        titleId,
        externalId,
        endYear,
        seasons,
      })),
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

/** Saves the step as a job would, days after the one before, and says what is left to ask about. */
async function refresh(
  { seasons, jobs }: Storage,
  place: number,
  refreshed: readonly RefreshedSeries[],
  isLate: boolean,
) {
  const provider = 'tvmaze';
  const now = new Date(Date.UTC(2026, 11, 25 + place));
  const before = await jobs.find('season_refresh');
  const first: JobState = {
    name: 'season_refresh',
    stepId: 'first',
    startedAt: now,
    finishedAt: null,
    position: null,
    stepsBegun: 0,
    done: 0,
    failed: 0,
    errorCode: null,
  };
  if (!before) await jobs.save(first, null, now);
  const { stepId, done, ...job } = before ?? first;
  const next = { ...job, stepId: `step ${place}`, done: done + refreshed.length };
  const seen = isLate ? 'another' : stepId;
  return {
    isSaved: await seasons.saveStep({ provider, refreshed, job: next, seen, now }),
    ongoing: await seasons.listOngoing({
      provider,
      after: null,
      year: 2026,
      askedBefore: new Date(Date.UTC(2026, 11, 24 + place)),
      limit: 5,
    }),
  };
}

async function everythingIn(
  { library, changeLog, taste, seasons, jobs }: Storage,
  numbered: ReturnType<typeof createNumbering>,
  ids: { titles: string[]; suggestions: string[] },
) {
  const page = { limit: 100 };
  const { items: changes } = await changeLog.listChanges({}, page);
  return {
    entries: await library.findEntries(ids.titles),
    stubs: await library.listStubs({}, page, '2026-12-27'),
    found: await library.listStubs({ text: 'cosy' }, page, '2026-12-27'),
    suggestions: await taste.findSuggestions(ids.suggestions),
    rules: [
      await taste.listTasteRules({ active: true }, page),
      await taste.listTasteRules({ active: false }, page),
    ],
    newSeasons: [
      await seasons.listNew({ includeDropped: false, today: '2026-12-28' }, page),
      await seasons.listNew({ includeDropped: true, today: '2026-12-28' }, { limit: 1 }),
    ].map(({ items, next }) => ({ items, end: next?.sortedBy })),
    ongoing: await seasons.listOngoing({
      provider: 'tvmaze',
      after: null,
      year: 2026,
      askedBefore: new Date(Date.UTC(2026, 11, 27)),
      limit: 100,
    }),
    jobs: await jobs.listRuns(),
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
        if ('seasons' in wanted) {
          const refreshed = actor.refreshed(wanted);
          const [inMemory, inD1] = await Promise.all(
            versions.map(({ storage }) => refresh(storage, place, refreshed, wanted.isLate)),
          );
          expect(inD1).toEqual(inMemory);
          continue;
        }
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
            lists.push([
              search,
              (await library.listStubs({ text: search }, { limit: 10 }, '2026-12-27')).items,
            ]);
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

test('both versions sort names in any script the same way', async () => {
  const letters = fc.constantFrom(
    ...['a', 'B', 'z', 'é', 'É', 'Å', 'ø', 'Œ', 'ß', 'İ', 'ı', 'ǅ', 'ẞ', 'ệ'],
    ...[
      'и',
      'Й',
      'Ё',
      'Σ',
      'ς',
      'Ά',
      'か',
      '東',
      '𝔸',
      '😀',
      '\uff21',
      '7',
      ' ',
      '"',
      "'",
      '$',
      '.',
      '…',
      'The ',
      'a ',
      'An ',
    ],
  );
  const name = fc.array(letters, { minLength: 1, maxLength: 4 }).map((parts) => parts.join(''));

  const titled = fc.record({ name, originalLanguage: fc.constantFrom(null, 'en', 'en-GB', 'fr') });

  await fc.assert(
    fc.asyncProperty(fc.array(titled, { minLength: 2, maxLength: 12 }), async (written) => {
      await local.empty();
      const make = createExamples();
      const writes = written
        .filter((each) => each.name.trim() !== '')
        .map((each) => {
          const title = make.title(each);
          return make.creation({ title, stub: make.stub(title) });
        });
      const found = [];
      for (const { library } of [
        createInMemoryStorage(createTestIds()),
        createD1Storage(local.d1),
      ]) {
        await saveAll(library, writes);
        const names = [];
        let after: Cursor | undefined;
        do {
          const page = await library.listStubs(
            {},
            { limit: 3, after, order: 'name' },
            '2026-12-27',
          );
          names.push(...page.items.map(({ title }) => title.name));
          after = page.next ?? undefined;
        } while (after);
        expect(names).toHaveLength(writes.length);
        found.push(names);
      }
      expect(found[1]).toEqual(found[0]);
    }),
    { numRuns: 100 },
  );
}, 120_000);

test('both versions know the same seasons after any run of refreshes, viewings and new links', async () => {
  const day = fc.constantFrom('2025-02-10', '2025-06-30', '2026-01-04', '2026-12-31');
  const which = fc.nat({ max: 2 });
  const change = fc.oneof(
    {
      weight: 3,
      arbitrary: fc.record({
        do: fc.constant('refresh'),
        endYear: fc.constantFrom(null, null, null, 2026),
        seasons: fc.array(
          fc.record({
            number: fc.integer({ min: 1, max: 4 }),
            name: fc.constantFrom(null, 'Winter', 'Summer'),
            episodeCount: fc.constantFrom(null, 6, 8),
            premieredOn: fc.option(day),
          }),
          { maxLength: 4 },
        ),
      }),
    },
    fc.record({
      do: fc.constant('watch'),
      which,
      seasonNumber: fc.integer({ min: 0, max: 4 }),
      watchedOn: day,
      datePrecision: fc.constantFrom('day', 'month', 'year', 'unknown'),
      createdAt: day,
      status: fc.constantFrom('watching', 'watching', 'dropped'),
    }),
    fc.record({ do: fc.constant('link'), which }),
    fc.record({ do: fc.constant('return'), which }),
  );
  let found = 0;
  await fc.assert(
    fc.asyncProperty(fc.array(change, { minLength: 2, maxLength: 12 }), async (changes) => {
      await local.empty();
      const make = createExamples();
      const versions = [createInMemoryStorage(createTestIds()), createD1Storage(local.d1)];
      const save = async (...writes: Write[]) => {
        for (const { library } of versions) await saveAll(library, writes);
      };
      const all = [0, 1, 2].map((place) => {
        const title = make.title({
          kind: 'series',
          externalIds: [{ provider: 'tvmaze', externalId: `${place}` }],
        });
        return { title, stub: make.stub(title, { status: 'watching' }), viewings: [] as Viewing[] };
      });
      await save(...all.map((series) => make.creation(series)));

      for (const [place, wanted] of changes.entries()) {
        if ('seasons' in wanted) {
          const { endYear, seasons } = wanted;
          // Each series gets another part of the answer, and one of them an outdated link.
          const refreshed = all.map(({ title }, nth) => ({
            titleId: title.id,
            externalId: `${nth}`,
            endYear,
            seasons: seasons.filter(
              ({ number }, own) =>
                number % 3 !== nth && seasons.findIndex((each) => each.number === number) === own,
            ),
          }));
          const [one, other] = await Promise.all(
            versions.map((storage) => refresh(storage, place, refreshed, false)),
          );
          expect(other).toEqual(one);
        } else {
          const series = all[wanted.which];
          if (!series) throw new Error('There is no such series');
          const { title, stub, viewings } = series;
          if ('watchedOn' in wanted) {
            const { seasonNumber, status, datePrecision } = wanted;
            const viewing = make.viewing(stub, null, {
              seasonNumber,
              datePrecision,
              watchedOn: datePrecision === 'unknown' ? null : wanted.watchedOn,
              createdAt: new Date(`${wanted.createdAt}T23:59:59Z`),
            });
            const edit = make.edit(stub, { status });
            await save({ changes: [edit.change, make.change('viewing', null, viewing)] });
            series.stub = edit.after;
            viewings.push(viewing);
          } else if (wanted.do === 'link') {
            const isOwn = title.externalIds[0]?.externalId === `${wanted.which}`;
            const externalId = isOwn ? `other ${wanted.which}` : `${wanted.which}`;
            series.title = { ...title, externalIds: [{ provider: 'tvmaze', externalId }] };
            await save({ changes: [make.change('title', title, series.title)] });
          } else {
            const parts = [
              make.change('title', title, null),
              make.change('stub', stub, null),
              ...viewings.map((viewing) => make.change('viewing', viewing, null)),
            ];
            await save({ changes: parts });
            await save(make.creation(series));
          }
        }
        const lists = [];
        for (const { seasons } of versions) {
          const whole = await seasons.listNew(
            { includeDropped: true, today: '2026-12-28' },
            { limit: 100 },
          );
          const page = await seasons.listNew(
            { includeDropped: false, today: '2026-12-28' },
            { limit: 1 },
          );
          lists.push({ whole: whole.items, page: page.items, end: page.next?.sortedBy });
        }
        expect(lists[1]).toEqual(lists[0]);
        found += lists[0]?.whole.length ?? 0;
      }
    }),
    { numRuns: 100 },
  );
  // Nothing is shown by runs in which nothing is ever new.
  expect(found).toBeGreaterThan(10);
}, 120_000);

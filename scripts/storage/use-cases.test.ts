import type { D1Database } from '@cloudflare/workers-types';
import * as fc from 'fast-check';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { RequestResult, Sender } from '#application/answer-request.ts';
import { createInMemoryStorage } from '#application/in-memory/storage.ts';
import { acceptedIn, codesIn, createUseCases, owner } from '#application/in-memory/use-cases.ts';
import type { RecordedChange } from '#application/ports/change-log.ts';
import { type Change, recordIdOf } from '#domain/change.ts';
import type { Cursor } from '#domain/page.ts';
import type { Stub } from '#domain/stub.ts';
import { sha256 } from '#infrastructure/sha-256.ts';
import { createUuidV7 } from '#infrastructure/uuid-v7.ts';
import { createExamples, saveAll } from './examples.ts';
import {
  createD1Storage,
  createTestIds,
  openD1Storage,
  type Storage,
} from './storage-under-test.ts';
import { watch } from './watched-d1.ts';

const QUERY_LIMIT = 50;

let local: Awaited<ReturnType<typeof openD1Storage>>;

beforeAll(async () => {
  local = await openD1Storage();
}, 30_000);

afterAll(() => local.close());

beforeEach(() => local.empty());

/** The use cases with a clock of their own. Two that are asked the same make the same IDs. */
function createActor(storage: Storage) {
  let time = Date.UTC(2026, 11, 24, 10);
  const newId = createUuidV7({
    now: () => time,
    randomBytes: (length) => new Uint8Array(length).fill(255),
  });
  const ports = {
    ...storage,
    newId,
    now: () => new Date(time),
    hash: sha256,
    configuredTimeZone: 'UTC',
  };
  return {
    ...createUseCases(ports),
    ports,
    wait: (minutes: number) => {
      time += minutes * 60_000;
    },
  };
}
type Actor = ReturnType<typeof createActor>;

const inMemory = () => createActor(createInMemoryStorage(createTestIds()));
const inD1 = (d1: D1Database) => createActor(createD1Storage(d1));

test('no request of 25 items needs more than half of the queries allowed', async () => {
  const watched = watch(local.d1);
  const actor = inD1(watched.d1);
  const { library, changeLog } = actor.ports;
  const titleIds = (await seedTitles(actor, 'series')).map(({ id }) => id);
  const [firstId] = titleIds;
  const viewings = titleIds.map((titleId) => ({ titleId, seasonNumber: 1, rating: 8 }));
  const counts: Record<string, number> = {};
  /** Counts everything the request asks of the database, and checks what became of its items. */
  const count = async (
    name: string,
    request: (sender: Sender) => Promise<RequestResult>,
    code = 'saved',
  ) => {
    actor.wait(1);
    watched.ran.length = 0;
    const result = await request({
      actor: 'assistant',
      clientId: 'one',
      clientName: 'Example',
      begunAt: new Date(0),
      key: name,
    });
    counts[name] = watched.ran.length;
    expect(new Set(codesIn(result))).toEqual(new Set([code]));
    return result;
  };

  const logged = await count('log', (sender) => actor.log(viewings, sender));
  await count('log for one title', (sender) =>
    actor.log(
      titleIds.map((_, place) => ({ titleId: firstId, seasonNumber: place + 2 })),
      sender,
    ),
  );
  const [change] = (await changeLog.listChanges({}, { limit: 1 })).items;
  await count('undo', (sender) => actor.undo(change?.id ?? '', sender));
  const { viewing } = acceptedIn(logged, 1);
  await count('delete', (sender) => actor.remove({ viewingId: viewing?.id }, sender));
  await count('add', (sender) =>
    actor.add({ kind: 'film', name: 'Lantern Bay', genres: ['Drama'] }, sender),
  );
  const tagged = titleIds.map((titleId) => ({ titleId, tags: ['cosy', 'rainy'] }));
  await count('update', (sender) => actor.update(tagged, sender));
  await count('repeat', () =>
    actor.update(tagged, {
      actor: 'assistant',
      clientId: 'one',
      clientName: 'Example',
      begunAt: new Date(0),
      key: 'update',
    }),
  );

  // The most that a batch can cost: every write loses a race, and its records are read again.
  const { save } = library;
  actor.ports.library.save = async (...writes) => {
    const rival = inD1(local.d1);
    rival.wait(1000);
    await rival.update(
      titleIds.map((titleId) => ({ titleId, rating: 1 })),
      owner,
    );
    return save(...writes);
  };
  const untagged = (await library.findEntries(titleIds)).map((entry) => ({
    titleId: entry?.title.id,
    seen: { id: entry?.stub?.id, version: entry?.stub?.version },
    tags: null,
  }));
  await count('lost race', (sender) => actor.update(untagged, sender), 'conflict');

  expect(counts).toEqual({
    log: 14,
    'log for one title': 14,
    undo: 16,
    delete: 13,
    add: 11,
    update: 13,
    repeat: 1,
    'lost race': 16,
  });
  for (const each of Object.values(counts)) expect(each).toBeLessThanOrEqual(QUERY_LIMIT / 2);
});

/** 25 titles, saved at once. */
async function seedTitles(actor: Actor, kind: 'film' | 'series') {
  const make = createExamples();
  const titles = Array.from({ length: 25 }, (_, place) =>
    make.title({ kind, name: `Title ${place}` }),
  );
  await saveAll(
    actor.ports.library,
    titles.map((title) => make.creation({ title })),
  );
  return titles;
}

test.each(['in memory', 'in D1'])(
  'of two answers in one request the later item is the later answer, %s and after an undo',
  async (where) => {
    const actor = where === 'in D1' ? inD1(local.d1) : inMemory();
    const make = createExamples();
    const title = make.title();
    const [lower, higher] = [make.suggestion(title), make.suggestion(title)];
    await saveAll(actor.ports.library, [make.creation({ title, suggestions: [lower, higher] })]);
    const isDismissed = async () => {
      const [checked] = await actor.check([{ titleId: title.id }]);
      return checked?.outcome === 'found' && checked.title.isDismissed;
    };
    const listed = async () => (await actor.profile()).dismissals.total;

    // The clock stands still, and the later item has the lower ID.
    await actor.resolve([
      { suggestionId: higher.id, outcome: 'accepted' },
      { suggestionId: lower.id, outcome: 'dismissed' },
    ]);
    expect([await isDismissed(), await listed()]).toEqual([true, 1]);

    await actor.resolve([{ suggestionId: higher.id, outcome: 'already_seen', replace: true }]);
    expect([await isDismissed(), await listed()]).toEqual([false, 0]);
    const [change] = (await actor.ports.changeLog.listChanges({}, { limit: 1 })).items;
    await actor.undo(change?.id ?? '');
    expect([await isDismissed(), await listed()]).toEqual([true, 1]);
  },
);

test('suggestions, rules, the profile and a check of 25 titles stay well within the queries', async () => {
  const watched = watch(local.d1);
  const actor = inD1(watched.d1);
  const titles = await seedTitles(actor, 'film');
  const titleIds = titles.map(({ id }) => id);
  const counts: Record<string, number> = {};
  const count = async <Result>(name: string, request: () => Promise<Result>) => {
    actor.wait(1);
    watched.ran.length = 0;
    const result = await request();
    counts[name] = watched.ran.length;
    return result;
  };
  const sender = (key: string): Sender => ({
    actor: 'assistant',
    clientId: 'one',
    clientName: 'Example',
    begunAt: new Date(0),
    key,
  });
  const codes = (result: RequestResult) => [...new Set(codesIn(result))];

  const suggestions = titleIds.map((titleId) => ({ titleId, reason: 'Slow' }));
  const suggested = await count('suggest', () => actor.suggest(suggestions, sender('one')));
  expect(codes(suggested)).toEqual(['saved']);
  const ids = titleIds.map((_, place) => acceptedIn(suggested, place).suggestion?.id ?? '');
  const answer = (outcome: string, replace = false, reason?: string) =>
    ids.map((suggestionId) => ({ suggestionId, outcome, replace, reason }));

  const accepted = await count('accept', () => actor.resolve(answer('accepted'), sender('two')));
  expect(codes(accepted)).toEqual(['saved']);
  await actor.resolve(answer('dismissed', true));
  const refused = await count('refused', () => actor.suggest(suggestions, sender('three')));
  expect(codes(refused)).toEqual(['dismissed_before']);
  const [change] = (await actor.ports.changeLog.listChanges({}, { limit: 1 })).items;
  const undone = await count('undo', () => actor.undo(change?.id ?? '', sender('four')));
  expect(codes(undone)).toEqual(['saved']);

  const { save } = actor.ports.library;
  actor.ports.library.save = async (...writes) => {
    actor.ports.library.save = save;
    const rival = inD1(local.d1);
    rival.wait(1000);
    await rival.resolve(answer('already_seen', true));
    return save(...writes);
  };
  const lost = await count('lost race', () =>
    actor.resolve(answer('dismissed', true, 'Too long'), sender('five')),
  );
  expect(codes(lost)).toEqual(['conflict']);

  const added = await count('rule', () =>
    actor.rule({ kind: 'avoid', text: 'nothing loud' }, sender('six')),
  );
  const { rule } = acceptedIn(added);
  await count('rule edit', () => actor.rule({ id: rule?.id, active: false }, sender('seven')));
  await count('profile', () => actor.profile());
  // IDs, names that the index holds, and one that it cannot.
  const asked = titles.map(({ id, name }, place) =>
    place % 2 === 0 ? { titleId: id } : { name: place === 1 ? '+' : name, year: 2019 },
  );
  const checked = await count('check', () => actor.check(asked));
  expect(checked).toHaveLength(25);

  expect(counts).toEqual({
    suggest: 10,
    accept: 14,
    refused: 7,
    undo: 13,
    'lost race': 16,
    rule: 7,
    'rule edit': 7,
    profile: 12,
    check: 10,
  });
  for (const each of Object.values(counts)) expect(each).toBeLessThanOrEqual(QUERY_LIMIT / 2);
});

describe.each(['東', '"'])('with the longest text everywhere, all %s', (letter) => {
  const long = (length: number) => letter.repeat(length);
  let titleIds: string[];

  // Most of the work is to fill the library, and none of it is under test.
  beforeEach(async () => {
    const make = createExamples();
    const several = (count: number, length: number) =>
      Array.from({ length: count }, (_, place) => `${place}`.padEnd(length, letter));
    /** Every list of the profile is full, and every title can be asked for by one name. */
    const seeded = Array.from({ length: 50 }, (_, place) => {
      const title = make.title({ name: long(500), originalLanguage: long(100) });
      const stub = make.stub(title, {
        status: 'dropped',
        rating: place < 25 ? 10 : 1,
        reaction: long(4000),
        whereWatched: long(200),
        tags: several(20, 100),
      });
      const viewings = [make.viewing(stub, '2024-05-06', { reaction: long(4000) })];
      // A dismissal and having seen it both stand, so a reply shows the two.
      const said = { outcomeReason: long(1000), reason: long(1000) };
      const suggestions = (['already_seen', 'dismissed'] as const).map((outcome) =>
        make.suggestion(title, { ...said, outcome }),
      );
      return { title, stub, viewings, suggestions };
    });
    // In parts, as one value of a save holds less than all of them.
    for (let from = 0; from < seeded.length; from += 10) {
      await saveAll(inD1(local.d1).ports.library, seeded.slice(from, from + 10).map(make.creation));
    }
    await saveAll(inD1(local.d1).ports.library, [
      make.creation({
        tasteRules: Array.from({ length: 101 }, () => make.tasteRule({ text: long(300) })),
      }),
    ]);
    titleIds = seeded.slice(0, 25).map(({ title }) => title.id);
  });

  test('suggestions, the profile and a check stay below 1 MB', async () => {
    const watched = watch(local.d1);
    const actor = inD1(watched.d1);
    const sizes: Record<string, number> = {};
    const measure = <Result>(name: string, result: Result) => {
      sizes[name] = Math.max(sizes[name] ?? 0, bytesIn(JSON.stringify(result)));
      return result;
    };
    const sender = (key: string): Sender => ({
      actor: 'owner',
      clientId: null,
      clientName: null,
      begunAt: new Date(0),
      key,
    });
    const items = (fields: object) => titleIds.map((titleId) => ({ titleId, ...fields }));
    const reason = long(1000);

    measure('profile', await actor.profile());
    measure('check', await actor.check(Array(25).fill({ name: long(500), year: 2019 })));
    measure('refused', await actor.suggest(items({ reason }), sender('one')));
    const suggested = measure(
      'suggest',
      await actor.suggest(items({ reason, despiteHistory: true }), sender('two')),
    );
    const answers = titleIds.map((_, place) => ({
      suggestionId: acceptedIn(suggested, place).suggestion?.id,
      outcome: 'accepted',
      reason,
    }));
    measure('resolve', await actor.resolve(answers, sender('three')));
    measure(
      'already resolved',
      await actor.resolve(
        answers.map((answer) => ({ ...answer, outcome: 'dismissed' })),
        sender('four'),
      ),
    );
    const [change] = (await actor.ports.changeLog.listChanges({}, { limit: 1 })).items;
    actor.wait(1);
    measure('undo', await actor.undo(change?.id ?? '', sender('five')));

    const values = watched.ran.flatMap(({ values: bound }) => bound.map(bytesIn));
    expect(Math.max(...values)).toBeLessThanOrEqual(LARGEST_VALUE);
    expect(Object.keys(sizes)).toHaveLength(7);
    for (const size of Object.values(sizes)) expect(size).toBeLessThanOrEqual(1_000_000);
  });
});

/**
 * https://developers.cloudflare.com/d1/platform/limits/, read when it was last updated on
 * 23 December 2026. The local database allows more, so sizes are measured here.
 */
const LARGEST_VALUE = 2_000_000;

const bytesIn = (value: unknown) => new TextEncoder().encode(String(value)).length;

// Three bytes each in UTF-8, and one that is escaped, and escaped again in a stored reply.
test.each(['東', '"'])(
  'the longest text in a full batch, all %s, fits in one value',
  async (letter) => {
    const watched = watch(local.d1);
    const actor = inD1(watched.d1);
    const sender = (key: string): Sender => ({
      actor: 'owner',
      clientId: null,
      clientName: null,
      begunAt: new Date(0),
      key,
    });
    const make = createExamples();
    const titles = Array.from({ length: 25 }, (_, place) => make.title({ name: `Title ${place}` }));
    await saveAll(
      actor.ports.library,
      titles.map((title) => make.creation({ title })),
    );
    const titleIds = titles.map(({ id }) => id);

    const long = (length: number) => letter.repeat(length);
    const tags = Array.from({ length: 20 }, (_, place) => `${place}`.padEnd(100, letter));
    const texts = { reaction: long(4000), whereWatched: long(200), tags };
    const day = { watchedOn: `20${letter === '"' ? 10 : 11}-01-01`, datePrecision: 'day' };
    const viewings = titleIds.map((titleId) => ({
      titleId,
      ...day,
      completed: true,
      reaction: long(4000),
    }));
    const begun = viewings.map((viewing) => ({ ...viewing, completed: false }));
    watched.ran.length = 0;
    for (const result of [
      await actor.update(
        titleIds.map((titleId) => ({ titleId, status: 'want', ...texts })),
        sender(`${letter} one`),
      ),
      await actor.log(begun, sender(`${letter} two`)),
      // The most of all: the stub and the viewing, each before and after.
      await actor.log(viewings, sender(`${letter} three`)),
    ]) {
      expect(codesIn(result)).toEqual(titleIds.map(() => 'saved'));
    }
    const values = watched.ran.flatMap(({ values: bound }) => bound);
    const largest = Math.max(...values.map(bytesIn));

    expect(largest).toBeLessThanOrEqual(LARGEST_VALUE);
    // Close enough to the limit to show that this is the most there can be.
    expect(largest).toBeGreaterThan(LARGEST_VALUE / 2);
  },
  // As the other tests here that write megabytes have.
  30_000,
);

test('the largest reply of every operation stays below 1 MB, and fits in the database', async () => {
  const largestReply = 1_000_000;
  const sizes: Record<string, number> = {};

  for (const letter of ['東', '"']) {
    await local.empty();
    const make = createExamples();
    const watched = watch(local.d1);
    const actor = inD1(watched.d1);
    const { library, changeLog } = actor.ports;
    const long = (length: number) => letter.repeat(length);
    const several = (count: number, length: number) =>
      Array.from({ length: count }, (_, place) => `${place}`.padEnd(length, letter));
    /** Names are indexed for search, which is slow for many of them. */
    const longest = (name: string, names: number) =>
      make.title({
        name,
        originalName: long(500),
        alternativeNames: several(names, 500),
        originalLanguage: long(100),
        overview: long(10_000),
        imageRef: long(2000),
        genres: several(20, 100),
        sourceLicence: long(500),
      });
    const measure = (operation: string, result: RequestResult, codes: string[]) => {
      expect(new Set(codesIn(result))).toEqual(new Set(codes));
      const size = bytesIn(JSON.stringify(result));
      sizes[operation] = Math.max(sizes[operation] ?? 0, size);
      return result;
    };
    const lose = async (request: () => Promise<RequestResult>, rival: () => Promise<unknown>) => {
      const { save } = library;
      library.save = async (...writes) => {
        library.save = save;
        await rival();
        return save(...writes);
      };
      return request();
    };
    const lastChange = async () => {
      actor.wait(1);
      return (await changeLog.listChanges({}, { limit: 1 })).items[0]?.id ?? '';
    };

    const same = Array.from({ length: 6 }, () => longest(long(500), 100));
    const others = Array.from({ length: 25 }, (_, place) => longest(`Title ${place}`, 0));
    await saveAll(
      createD1Storage(local.d1).library,
      [...same, ...others].map((title) => make.creation({ title })),
    );
    const titleIds = others.map(({ id }) => id);
    const [oneId] = titleIds;
    const texts = { reaction: long(4000), whereWatched: long(200), tags: several(20, 100) };
    const reaction = long(4000);
    const each = (fields: object) => titleIds.map((titleId) => ({ titleId, ...fields }));
    // More than an undo shows. Each one more makes the search index much slower.
    const days = Array.from({ length: 12 }, (_, place) => ({
      titleId: oneId,
      watchedOn: `20${place + 1 < 10 ? '0' : ''}${place + 1}-01-01`,
      datePrecision: 'day',
      completed: false,
      reaction,
    }));

    const kind = { kind: 'film', name: long(500) };
    // Kept with a key, the reply is escaped twice.
    const sender: Sender = {
      actor: 'owner',
      clientId: null,
      clientName: null,
      begunAt: new Date(0),
      key: 'one',
    };
    measure('add_title', await actor.add(kind, sender), ['title_exists']);
    const seen = { id: actor.ports.newId(), version: 1 };
    measure('update_stubs', await actor.update(each({ seen, rating: 1 })), ['conflict']);
    measure('update_stubs', await actor.update(each({ status: 'want', ...texts })), ['saved']);
    measure('update_stubs', await actor.update(each({ seen, rating: 1 })), ['conflict']);
    const one = await lastChange();
    measure('log_viewings', await actor.log(each({ reaction })), ['saved']);
    measure(
      'log_viewings',
      await lose(
        () => actor.log(each({ reaction, isRewatch: true })),
        () => actor.update(each({ rating: 1 }), owner),
      ),
      ['conflict'],
    );
    measure('log_viewings', await actor.log(days), ['saved']);
    const logged = await lastChange();
    measure('undo_change', await actor.undo(one), ['newer_change']);
    measure(
      'log_viewings',
      await lose(
        () => actor.log(days.map((day) => ({ ...day, completed: true }))),
        () => actor.update([{ titleId: oneId, rating: 2 }], owner),
      ),
      ['conflict'],
    );
    await actor.undo(await lastChange());
    actor.wait(1);
    measure('undo_change', await actor.undo(logged), ['saved']);
    measure('undo_change', await actor.undo(await lastChange()), ['saved']);
    const [entry] = await library.findEntries([oneId ?? '']);
    const viewingId = entry?.viewings[0]?.id;
    measure('delete_viewing', await actor.remove({ viewingId, seen }), ['conflict']);
    measure('delete_viewing', await actor.remove({ viewingId }), ['saved']);
    const values = watched.ran.flatMap(({ values: bound }) => bound.map(bytesIn));
    expect(Math.max(...values)).toBeLessThanOrEqual(LARGEST_VALUE);
  }

  expect(Object.keys(sizes)).toHaveLength(5);
  expect(Object.entries(sizes).filter(([, size]) => size > largestReply)).toEqual([]);
}, 60_000);

const small = fc.nat({ max: 7 });
const flag = fc.boolean();
const rating = fc.option(fc.integer({ min: 1, max: 10 }));
const maybe = <Value>(value: fc.Arbitrary<Value>) => fc.option(value, { nil: undefined });
const rarely = <Value>(value: fc.Arbitrary<Value>) =>
  fc.oneof({ weight: 5, arbitrary: fc.constant(undefined) }, value);

const viewingItem = fc.record({
  title: small,
  season: fc.nat({ max: 2 }),
  completed: flag,
  rating,
  date: fc.constantFrom('2020-01-01', '2024-05-06', null),
  isRewatch: flag,
  resultingStatus: maybe(fc.constantFrom('watched', 'dropped')),
});
const stubItem = fc.record({
  title: small,
  status: maybe(fc.constantFrom('want', 'watching', 'paused')),
  rating: maybe(rating),
  reaction: maybe(fc.constantFrom('Slow', null)),
  tags: maybe(fc.option(fc.subarray(['cosy', 'rainy', 'snug']))),
  seen: rarely(fc.integer({ min: 1, max: 4 })),
});
const suggestionItem = fc.record({
  title: small,
  reason: fc.constantFrom('Slow', 'Quiet'),
  despiteHistory: flag,
});
const answerItem = fc.record({
  which: small,
  outcome: fc.constantFrom('accepted', 'dismissed', 'already_seen'),
  reason: maybe(fc.constantFrom('Too long', 'Too loud')),
  replace: flag,
});
const ruleChange = fc.record({
  /** Left out, a rule is added. */
  which: maybe(small),
  kind: fc.constantFrom('avoid', 'prefer'),
  text: fc.constantFrom('no talking animals', 'nothing loud'),
  active: flag,
});
const step = fc.record({
  /** A clock that stands still between two requests must not matter. */
  waits: flag,
  key: rarely(fc.constantFrom('one', 'two')),
  does: fc.oneof(
    fc.record({ kind: fc.constantFrom('film', 'series'), genres: fc.subarray(['Drama', 'Noir']) }),
    {
      weight: 3,
      arbitrary: fc.record({ log: fc.array(viewingItem, { minLength: 1, maxLength: 4 }) }),
    },
    {
      weight: 3,
      arbitrary: fc.record({ update: fc.array(stubItem, { minLength: 1, maxLength: 4 }) }),
    },
    fc.record({ removeViewing: small }),
    fc.record({ correctKind: small }),
    {
      weight: 2,
      arbitrary: fc.record({ suggest: fc.array(suggestionItem, { minLength: 1, maxLength: 4 }) }),
    },
    {
      weight: 2,
      arbitrary: fc.record({ resolve: fc.array(answerItem, { minLength: 1, maxLength: 4 }) }),
    },
    fc.record({ rule: ruleChange }),
    { weight: 3, arbitrary: fc.record({ undo: small }) },
  ),
});
type Step = typeof step extends fc.Arbitrary<infer Value> ? Value : never;

const pick = <Value>(from: readonly Value[], which: number) => from[which % from.length];

async function allChanges({ ports }: Actor): Promise<RecordedChange[]> {
  const items: RecordedChange[] = [];
  let next: Cursor | null | undefined;
  do {
    const page = await ports.changeLog.listChanges({}, { limit: 100, after: next ?? undefined });
    items.push(...page.items);
    next = page.next;
  } while (next);
  return items;
}

/** Everything there is about every title there ever was. A version only counts writes. */
async function stateOf(actor: Actor, changes: readonly RecordedChange[]) {
  const idsOf = (entity: Change['entity']) => [
    ...new Set(changes.filter((change) => change.entity === entity).map(recordIdOf)),
  ];
  const entries = await actor.ports.library.findEntries(idsOf('title').sort());
  const rules = await Promise.all(
    idsOf('taste_rule')
      .sort()
      .map((id) => actor.ports.taste.findTasteRule(id)),
  );
  return {
    rules: rules.filter((rule) => rule !== null),
    entries: entries.flatMap((entry) =>
      entry ? [{ ...entry, stub: entry.stub && { ...entry.stub, version: 0 } }] : [],
    ),
  };
}

/** Writes what only later use cases will, as one write of its own. */
async function writeOther(
  { ports }: Actor,
  pairs: readonly { entity: Change['entity']; before: object | null; after: object }[],
) {
  const details = { actor: 'owner', clientId: null, clientName: null, operation: 'example' };
  const createdAt = ports.now();
  const changes = pairs.map((pair) => ({ id: ports.newId(), ...details, createdAt, ...pair }));
  const saved = await ports.library.save([{ changes: changes as unknown as Change[] }]);
  return saved.outcome === 'done' ? saved.results.map(({ saved: isSaved }) => isSaved) : null;
}

const seenStub = (stub: Stub | null | undefined, version: number | undefined) => ({
  seen: stub && version ? { id: stub.id, version } : undefined,
});

/** Turns a step into a request, with the numbers picking from whatever there is by then. */
async function requestFor(actor: Actor, { does, key }: Step, changes: readonly RecordedChange[]) {
  const sender: Sender = {
    actor: 'assistant',
    clientId: 'one',
    clientName: 'Example',
    begunAt: new Date(0),
    key,
  };
  const found = await actor.ports.library.findEntries([
    ...new Set(changes.filter(({ entity }) => entity === 'title').map(recordIdOf)),
  ]);
  const entries = found.flatMap((entry) => entry ?? []);
  if ('kind' in does)
    return () => actor.add({ ...does, name: 'Lantern Bay', isDifferent: true }, sender);
  if ('undo' in does) {
    const change = pick(changes, does.undo);
    return change && (() => actor.undo(change.id, sender));
  }
  if ('rule' in does) {
    const { which, ...fields } = does.rule;
    const rules = [
      ...new Set(changes.filter(({ entity }) => entity === 'taste_rule').map(recordIdOf)),
    ];
    const id = which === undefined ? undefined : pick(rules, which);
    return () => actor.rule({ ...fields, ...(id && { id }) }, sender);
  }
  if (entries.length === 0) return;
  if ('log' in does) {
    const viewings = does.log.map(({ title, season, date, ...item }) => {
      const entry = pick(entries, title);
      return {
        ...item,
        titleId: entry?.title.id,
        // Now and then a season is wrong, and refused.
        seasonNumber: entry?.title.kind === 'film' && season > 0 ? null : season,
        watchedOn: date,
        datePrecision: date === null ? 'unknown' : 'day',
      };
    });
    return () => actor.log(viewings, sender);
  }
  if ('update' in does) {
    const stubs = does.update.map(({ title, seen, ...item }) => ({
      ...item,
      ...seenStub(pick(entries, title)?.stub, seen),
      titleId: pick(entries, title)?.title.id,
      status: Object.values(item).every((value) => value === undefined) ? 'want' : item.status,
    }));
    const useful = stubs.filter(({ titleId: _title, seen: _seen, ...fields }) =>
      Object.values(fields).some((value) => value !== undefined),
    );
    return useful.length > 0 ? () => actor.update(useful, sender) : undefined;
  }
  if ('removeViewing' in does) {
    const viewing = pick(
      entries.flatMap(({ viewings }) => viewings),
      does.removeViewing,
    );
    return viewing && (() => actor.remove({ viewingId: viewing.id }, sender));
  }
  if ('suggest' in does) {
    const suggestions = does.suggest.map(({ title, ...item }) => ({
      ...item,
      titleId: pick(entries, title)?.title.id,
    }));
    return () => actor.suggest(suggestions, sender);
  }
  if ('resolve' in does) {
    const made = entries.flatMap(({ suggestions }) => suggestions);
    const answers = does.resolve.flatMap(({ which, ...answer }) => {
      const suggestion = pick(made, which);
      return suggestion ? [{ ...answer, suggestionId: suggestion.id }] : [];
    });
    return answers.length > 0 ? () => actor.resolve(answers, sender) : undefined;
  }
  const entry = pick(entries, does.correctKind);
  if (!entry) return;
  const { title, stub, viewings } = entry;
  const isFilm = title.kind === 'film';
  return () =>
    writeOther(actor, [
      { entity: 'title', before: title, after: { ...title, kind: isFilm ? 'series' : 'film' } },
      ...(stub
        ? [{ entity: 'stub', before: stub, after: { ...stub, version: stub.version + 1 } } as const]
        : []),
      ...viewings.map((viewing) => {
        const after = { ...viewing, seasonNumber: isFilm ? 1 : null };
        return { entity: 'viewing', before: viewing, after } as const;
      }),
    ]);
}

/** Write IDs differ between the two versions, so what counts is whether there is one. */
const comparable = (result: unknown): unknown =>
  JSON.parse(
    JSON.stringify(result ?? null, (key, value) => (key === 'writeId' ? value !== null : value)),
  );

/**
 * Takes the steps, then undoes every write from the last to the first, undos among
 * them, checking after each step that everything is as it was before it.
 */
async function thereAndBack(actor: Actor, steps: readonly Step[], outcomes: Set<string>) {
  for (const kind of ['film', 'series']) await actor.add({ kind, name: 'The Paper Lighthouse' });
  const story: unknown[] = [];
  const taken: { writeIds: string[]; before: unknown }[] = [];
  /** By the ID of an undo, the write that it undid. */
  const targets = new Map<string, string>();
  let changes = await allChanges(actor);
  let state = await stateOf(actor, changes);

  for (const each of steps) {
    if (each.waits) actor.wait(1);
    const known = new Set(changes.map(({ writeId }) => writeId));
    const request = await requestFor(actor, each, changes);
    const result = await request?.();
    if (result && 'ok' in result && each.key) {
      const again = await request?.();
      expect(again).toEqual(result.ok ? { ...result, isRepeat: true } : result);
    }
    if (result && 'ok' in result) {
      for (const code of result.ok ? codesIn(result) : [result.code]) outcomes.add(code);
    }
    changes = await allChanges(actor);
    const writeIds = new Set(changes.flatMap(({ writeId }) => writeId ?? []));
    const added = [...writeIds].filter((writeId) => !known.has(writeId));
    if ('undo' in each.does && added[0] !== undefined) {
      const target = changes.find(({ writeId, undoneAt }) => undoneAt && !targeted(writeId));
      targets.set(added[0], target?.writeId ?? '');
    }
    taken.push({ writeIds: added, before: state });
    state = await stateOf(actor, changes);
    story.push(comparable(result), comparable(state));
  }

  // Undoing an undo does again what was undone, so that new write is now the one to undo.
  const standIns = new Map<string, string>();
  for (const { writeIds, before } of taken.toReversed()) {
    for (const writeId of writeIds) {
      const [change] = await actor.ports.changeLog.findWrite(standIns.get(writeId) ?? writeId);
      const undone = acceptedIn(await actor.undo(change?.id ?? ''));
      const target = targets.get(writeId);
      if (target !== undefined) standIns.set(target, undone.writeId ?? '');
    }
    expect(await stateOf(actor, await allChanges(actor))).toEqual(before);
  }
  return story;

  function targeted(writeId: string | null) {
    return [...targets.values()].includes(writeId ?? '');
  }
}

const everyOutcome = [
  ...['saved', 'already_logged', 'key_reused', 'conflict', 'newer_change'],
  ...['already_undone', 'season_not_allowed', 'status_needed', 'unchanged'],
  ...['dismissed_before', 'seen_before', 'already_resolved'],
];

test('undoing every write, from the last to the first, goes back through every state', async () => {
  const outcomes = new Set<string>();
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 4, maxLength: 12 }), async (steps) => {
      await thereAndBack(inMemory(), steps, outcomes);
    }),
    { numRuns: 1000 },
  );
  // Nothing is shown by runs in which nothing much happens.
  expect([...outcomes].sort()).toEqual(expect.arrayContaining(everyOutcome.toSorted()));
}, 30_000);

test('the same requests come to the same in D1, there and back', async () => {
  const outcomes = new Set<string>();
  await fc.assert(
    fc.asyncProperty(fc.array(step, { minLength: 4, maxLength: 8 }), async (steps) => {
      await local.empty();
      const expected = await thereAndBack(inMemory(), steps, outcomes);
      expect(await thereAndBack(inD1(local.d1), steps, outcomes)).toEqual(expected);
    }),
    { numRuns: 6 },
  );
  expect(outcomes).toContain('saved');
}, 60_000);

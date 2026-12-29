import { inspect } from 'node:util';
import * as fc from 'fast-check';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { acceptedIn, createUseCases, owner } from '#application/in-memory/use-cases.ts';
import type { Write } from '#application/ports/library.ts';
import type { Cursor } from '#domain/page.ts';
import type { Stub } from '#domain/stub.ts';
import { readLibrary } from '../migrations/library.ts';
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
let watched: ReturnType<typeof watch>;
let storage: Storage;
let make: ReturnType<typeof createExamples>;

beforeAll(async () => {
  local = await openD1Storage();
}, 30_000);

afterAll(() => local.close());

beforeEach(async () => {
  await local.empty();
  watched = watch(local.d1);
  storage = createD1Storage(watched.d1);
  make = createExamples();
});

/** A write with something in every table that a use case can write to. */
function fullWrite(place: number): { create: Write; update: () => Write; titleId: string } {
  const title = make.title({
    name: `Title ${place}`,
    genres: ['Drama', `Genre ${place}`],
    externalIds: [{ provider: 'example', externalId: `${place}` }],
  });
  const stub = make.stub(title, { tags: ['cosy', `tag ${place}`] });
  const viewing = make.viewing(stub, '2024-05-06');
  const suggestion = make.suggestion(title);
  const rule = make.tasteRule();
  return {
    titleId: title.id,
    create: make.creation({
      title,
      stub,
      viewings: [viewing],
      suggestions: [suggestion],
      tasteRules: [rule],
    }),
    update: () => ({
      changes: [
        make.change('title', title, { ...title, genres: ['Comedy'], externalIds: [] }),
        make.edit(stub, { tags: ['snug'] }).change,
        make.change('viewing', viewing, { ...viewing, reaction: 'Changed' }),
        make.change('viewing', null, make.viewing(stub, null)),
        make.change('suggestion', suggestion, null),
        make.change('taste_rule', rule, { ...rule, active: false }),
      ],
    }),
  };
}

function fullTitleId({ changes }: Write): string {
  return changes[0]?.after?.id ?? '';
}

const requestWith = (key: string) => ({
  key,
  requestHash: 'hash',
  createdAt: new Date(1000),
  expiresAt: new Date(2000),
  reply: '',
});

test('a request that reads and writes 25 items stays far below the query limit', async () => {
  const items = Array.from({ length: 25 }, (_, place) => fullWrite(place));
  const { library } = storage;
  const creations = items.map(({ create }) => create);
  const queriesFor = async (work: () => Promise<unknown>) => {
    watched.ran.length = 0;
    await work();
    return watched.ran.length;
  };

  const creating = await queriesFor(() => saveAll(library, creations));
  const titleIds = items.map(({ titleId }) => titleId);
  const reads = {
    entries: await queriesFor(() => library.findEntries(titleIds)),
    externalIds: await queriesFor(() =>
      library.findEntriesByExternalId(
        titleIds.map((_, place) => ({ provider: 'example', externalId: `${place}` })),
      ),
    ),
    names: await queriesFor(() => library.matchNames(titleIds.map((_, place) => `Title ${place}`))),
    suggestions: await queriesFor(() => storage.taste.findSuggestions(titleIds)),
    repeat: await queriesFor(() => library.findRepeat(requestWith('key'))),
  };
  const undoes = creations.map(({ changes }) => changes[0]?.id ?? '');
  const updates = items.map(({ update }, place) => ({
    ...update(),
    undoes: undoes.slice(place, place + 1),
  }));
  const updating = await queriesFor(() => library.save(updates, requestWith('key')));
  const refusing = await queriesFor(async () => {
    const saved = await library.save(
      items.map(({ update }) => update()),
      requestWith('other'),
    );
    expect(saved).toMatchObject({ results: items.map(() => ({ saved: false })) });
  });

  expect(reads).toEqual({ entries: 4, externalIds: 4, names: 5, suggestions: 1, repeat: 1 });
  expect({ creating, updating, refusing }).toEqual({ creating: 19, updating: 21, refusing: 25 });
  const everyRead = Object.values(reads).reduce((total, count) => total + count);
  expect(everyRead + refusing).toBeLessThanOrEqual(QUERY_LIMIT);
});

test('a batch costs no more queries than one item', async () => {
  const [one, ...others] = Array.from({ length: 26 }, (_, place) => fullWrite(place).create);
  if (!one) throw new Error('There is no first write');

  await saveAll(storage.library, [one]);
  const forOne = watched.ran.length;
  await saveAll(storage.library, others);

  expect(watched.ran.length - forOne).toBe(forOne);
});

test('of writers that all start from the same stub, one wins and the rest leave no trace', async () => {
  const title = make.title();
  const stub = make.stub(title);
  await saveAll(storage.library, [make.creation({ title, stub })]);
  const writes = Array.from({ length: 10 }, (_, place) => {
    const edit = make.edit(stub, { reaction: `Writer ${place}`, tags: [`tag ${place}`] });
    const viewing = make.viewing(stub, null, { reaction: `Writer ${place}` });
    return {
      after: edit.after,
      viewing,
      changes: [edit.change, make.change('viewing', null, viewing)],
    };
  });

  const saved = await Promise.all(
    writes.map(({ changes }) => createD1Storage(local.d1).library.save([{ changes }])),
  );

  const results = saved.map((each) => (each.outcome === 'done' ? each.results[0] : undefined));
  const winners = writes.filter((_, place) => results[place]?.saved);
  expect(winners).toHaveLength(1);
  const [winner] = winners;
  const current = [
    { entity: 'title', record: title },
    { entity: 'stub', record: winner?.after },
  ];
  expect(results.filter((result) => !result?.saved)).toEqual(
    Array.from({ length: 9 }, () => ({ saved: false, current })),
  );

  const [entry] = await storage.library.findEntries([title.id]);
  expect(entry).toMatchObject({ stub: winner?.after, viewings: [winner?.viewing] });
  const { items } = await storage.changeLog.listChanges({}, { limit: 100 });
  expect(items).toHaveLength(4);
  const rows = await readLibrary(local.d1);
  expect(rows.get('tags')).toHaveLength(1);
});

test('a write that lands at the last moment is not overwritten, and the late one leaves no trace', async () => {
  const items = [fullWrite(1), fullWrite(2)];
  await saveAll(
    storage.library,
    items.map(({ create }) => create),
  );
  const rival = createD1Storage(local.d1).library;
  let afterRival: Awaited<ReturnType<typeof readLibrary>> | undefined;
  watched.interruptNextBatch(async () => {
    await saveAll(
      rival,
      items.map(({ update }) => update()),
    );
    afterRival = await readLibrary(local.d1);
  });

  const saved = await storage.library.save(
    items.map(({ update }) => update()),
    requestWith('key'),
  );

  expect(saved).toMatchObject({ results: [{ saved: false }, { saved: false }] });
  const { idempotency_keys: claimed, ...rest } = Object.fromEntries(await readLibrary(local.d1));
  const { idempotency_keys: _none, ...expected } = Object.fromEntries(afterRival ?? []);
  expect(rest).toEqual(expected);
  // The key is used up all the same, so that a repeat is told what happened.
  expect(claimed).toHaveLength(1);
});

test('a title is not deleted if it gains a suggestion at the last moment', async () => {
  const title = make.title();
  const suggestion = make.suggestion(title);
  await saveAll(storage.library, [make.creation({ title })]);
  const rival = createD1Storage(local.d1).library;
  watched.interruptNextBatch(() => saveAll(rival, [make.creation({ suggestions: [suggestion] })]));

  const saved = await storage.library.save([{ changes: [make.change('title', title, null)] }]);

  expect(saved).toMatchObject({ results: [{ saved: false }] });
  expect(await storage.library.findEntries([title.id])).toMatchObject([
    { suggestions: [suggestion] },
  ]);
});

test('a write sent again leaves every table as it was', async () => {
  const { create, update } = fullWrite(1);
  await saveAll(storage.library, [create]);
  const first = { ...update(), undoes: [create.changes[0]?.id ?? ''] };
  await saveAll(storage.library, [first]);
  const [entry] = await storage.library.findEntries([fullTitleId(create)]);
  if (!entry?.stub) throw new Error('There is no stub');
  await saveAll(storage.library, [
    { changes: [make.edit(entry.stub, { reaction: 'Newer', tags: ['newer'] }).change] },
  ]);
  const { idempotency_keys: _none, ...before } = Object.fromEntries(await readLibrary(local.d1));

  for (const key of [undefined, 'key']) {
    for (const write of [first, create]) {
      const saved = await storage.library.save(
        [write],
        key === undefined ? undefined : requestWith(`${key} ${write.changes[0]?.id}`),
      );
      expect(saved).toMatchObject({ outcome: 'done', results: [{ saved: false }] });
    }
    const { idempotency_keys: _keys, ...after } = Object.fromEntries(await readLibrary(local.d1));
    expect(after).toEqual(before);
  }
});

test('an error says what failed and nothing of what was searched for or written', async () => {
  const title = make.title();
  await saveAll(storage.library, [make.creation({ title, stub: make.stub(title) })]);
  const secret = 'private words';
  const breakages: [string, () => Promise<unknown>][] = [
    ['listStubs', () => storage.library.listStubs({ text: secret }, { limit: 1 }, '2026-12-27')],
    ['matchNames', () => storage.library.matchNames([secret])],
    ['findRepeat', () => storage.library.findRepeat(requestWith(secret))],
    [
      'save',
      () =>
        storage.library.save([make.creation({ tasteRules: [make.tasteRule({ text: secret })] })]),
    ],
    ['listChanges', () => storage.changeLog.listChanges({ recordId: secret }, { limit: 1 })],
    ['findTasteRule', () => storage.taste.findTasteRule(secret)],
  ];
  const broken = watch(local.d1);
  broken.failWith(new Error(`D1_ERROR: near "${secret}": SQLITE_ERROR`, { cause: secret }));
  storage = createD1Storage(broken.d1);

  for (const [name, work] of breakages) {
    const error = await work().then(
      () => null,
      (thrown: Error) => thrown,
    );
    expect(error?.message).toContain(name);
    expect(error?.message).toContain('SQLITE_ERROR');
    expect(inspect(error, { depth: 10, showHidden: true })).not.toContain(secret);
  }

  await local.d1.prepare('UPDATE titles SET alternative_names = \'[7, "private words"]\'').run();
  const invalid = await createD1Storage(local.d1)
    .library.findEntries([title.id])
    .catch((thrown: Error) => thrown);
  expect(invalid).toBeInstanceOf(Error);
  expect(inspect(invalid, { depth: 10, showHidden: true })).not.toContain(secret);
});

test('no text at all is an error or acts as search syntax', async () => {
  const title = make.title({ name: 'Lighthouse alpha' });
  const other = make.title({ name: 'Harbour beta' });
  await saveAll(storage.library, [
    make.creation({ title, stub: make.stub(title) }),
    make.creation({ title: other, stub: make.stub(other) }),
  ]);
  const find = async (text: string) =>
    (await storage.library.listStubs({ text }, { limit: 10 }, '2026-12-27')).items.map(
      (item) => item.title.id,
    );

  const syntax = fc.constantFrom(
    ...['"', "'", '*', '^', ':', '(', ')', '{', '}', '-', '+', ',', '\\', '%', '\0', ' '],
    ...['AND', 'OR', 'NOT', 'NEAR', 'NEAR(', 'names', 'names:', 'tags :', '{names tags}:'],
    ...['lighthouse', 'harbour', 'alpha', 'beta'],
  );
  await fc.assert(
    fc.asyncProperty(
      fc.oneof(
        fc.string({ unit: 'binary' }),
        fc.array(syntax).map((parts) => parts.join('')),
      ),
      async (text) => {
        await expect(find(text)).resolves.toBeInstanceOf(Array);
        await expect(storage.library.matchNames([text])).resolves.toHaveLength(1);
      },
    ),
  );

  // Every word must be there, so a word that is nowhere rules a title out whatever joins them.
  const joiner = fc
    .array(syntax.filter((part) => !/[a-z]/.test(part)))
    .map((parts) => ` ${parts.join(' ')} `);
  await fc.assert(
    fc.asyncProperty(joiner, joiner, async (before, between) => {
      expect(await find(`${before}lighthouse${between}zzz`)).toEqual([]);
      expect(await find(`${before}zzz${between}lighthouse`)).toEqual([]);
      expect(await find(`${before}lighthouse${between}harbour`)).toEqual([]);
    }),
  );
}, 60_000);

test('a row that breaks the rules of the domain is not passed on', async () => {
  const title = make.title();
  const stub = make.stub(title);
  const creation = make.creation({ title, stub });
  await saveAll(storage.library, [creation]);

  await local.d1.prepare("UPDATE stubs SET reaction = ' '").run();
  await expect(storage.library.findEntries([title.id])).rejects.toThrow();
  await expect(storage.library.listStubs({}, { limit: 1 }, '2026-12-27')).rejects.toThrow();

  const id = make.newId();
  await local.d1
    .prepare(
      `INSERT INTO changes (id, actor, operation, entity, entity_id, after, created_at)
       VALUES (?, 'owner', 'sign_in', 'session', ?, '{}', 1)`,
    )
    .bind(id, id)
    .run();
  await expect(storage.changeLog.findChange(id)).rejects.toThrow();
});

const statuses = ['watched', 'watching', 'want', 'dropped'] as const;

/** Titles with up to three viewings, some undated, as a library of a few years would have. */
async function addTitles(
  count: number,
  statusOf = (place: number): Stub['status'] => statuses[place % 4] ?? 'watched',
): Promise<void> {
  const writes = Array.from({ length: count }, (_, place) => {
    const title = make.title({ name: `Title ${place}`, genres: [`Genre ${place % 10}`] });
    const stub = make.stub(title, {
      status: statusOf(place),
      rating: (place % 10) + 1,
      tags: [`tag ${place % 7}`],
    });
    const viewings = Array.from({ length: place % 4 }, (_unused, nth) => {
      const day = new Date(Date.UTC(2016, 0, 1 + ((place * 7 + nth * 400) % 3600)));
      return make.viewing(stub, nth === 2 ? null : day.toISOString().slice(0, 10));
    });
    const suggestions = [make.suggestion(title)];
    return make.creation({ title, stub, viewings, suggestions, tasteRules: [make.tasteRule()] });
  });
  for (let start = 0; start < count; start += 250) {
    await saveAll(storage.library, writes.slice(start, start + 250));
  }
}

test('a page of any list reads a small part of a library of 2,000 titles', async () => {
  await addTitles(2000);
  const page = { limit: 50 };
  const { library, changeLog, taste } = storage;
  const start: Cursor = { sortedBy: null, id: make.newId() };
  const midway: Cursor = { sortedBy: '2020-01-01', id: make.newId() };
  const lists = {
    'home, first page': () => library.listStubs({}, page, '2026-12-27'),
    'home, a middle page': () => library.listStubs({}, { ...page, after: midway }, '2026-12-27'),
    'home, without a date': () => library.listStubs({}, { ...page, after: start }, '2026-12-27'),
    viewings: () => library.listViewings(page),
    changes: () => changeLog.listChanges({}, page),
    suggestions: () => taste.listSuggestions('open', page),
    'taste rules': () => taste.listTasteRules({ active: true }, page),
  };

  const rowsRead = async ({ sql, values }: { sql: string; values: unknown[] }) => {
    const { meta } = await local.d1
      .prepare(sql)
      .bind(...values)
      .run();
    return meta.rows_read;
  };

  for (const [name, list] of Object.entries(lists)) {
    watched.ran.length = 0;
    expect([name, (await list()).items.length]).toEqual([name, 50]);

    const [query, ...more] = watched.ran;
    if (!query) throw new Error(`${name} ran no query`);
    expect([name, more]).toEqual([name, []]);
    expect(query.sql).toMatch(/limit \?/i);
    expect([name, (await rowsRead(query)) < 1000]).toEqual([name, true]);
  }

  // A page of changes, each about another stub.
  const { items: recent } = await changeLog.listChanges({}, { limit: 50 });
  watched.ran.length = 0;
  await changeLog.findTitlesOf(recent.map(({ before, after }) => (after ?? before)?.id ?? ''));
  const [titlesOf, ...others] = watched.ran;
  if (!titlesOf) throw new Error('No query ran');
  expect(others).toEqual([]);
  expect(await rowsRead(titlesOf)).toBeLessThan(1000);

  // A sorted list has to read all that fits to sort it: about ten rows for each stub, with what
  // is printed on it. That is a few hundred pages a day of the free plan at this size.
  for (const order of ['latest', 'rating', 'name'] as const) {
    watched.ran.length = 0;
    const first = await library.listStubs({}, { ...page, order }, '2026-12-27');
    expect(first.items).toHaveLength(50);
    await library.listStubs({}, { ...page, order, after: first.next ?? undefined }, '2026-12-27');
    for (const query of watched.ran) expect(await rowsRead(query)).toBeLessThan(25_000);
  }

  // Counting labels has to read them all, so it is for when the filters are opened.
  watched.ran.length = 0;
  await library.countLabels();
  let rowsCounted = 0;
  for (const query of watched.ran) rowsCounted += await rowsRead(query);
  expect(rowsCounted).toBeLessThan(15_000);

  watched.ran.length = 0;
  const matches = await library.matchNames(Array.from({ length: 25 }, () => 'title'));
  expect(matches.every(({ isCutShort }) => isCutShort)).toBe(true);
  let rowsMatched = 0;
  for (const query of watched.ran) rowsMatched += await rowsRead(query);
  expect(rowsMatched).toBeLessThan(5000);

  // Someone typing asks for many of these.
  for (const [text, count] of [
    ['title 1999', 1],
    ['nothing', 0],
  ] as const) {
    watched.ran.length = 0;
    expect((await library.listStubs({ text }, page, '2026-12-27')).items).toHaveLength(count);
    for (const query of watched.ran) expect(await rowsRead(query)).toBeLessThan(100);
  }
}, 60_000);

test('what is being watched or paused is found by its status, in a large library', async () => {
  await addTitles(2000, (place) =>
    place % 400 === 0 ? 'watching' : place === 1 ? 'paused' : 'watched',
  );
  watched.ran.length = 0;

  const { items } = await storage.library.listStubs(
    { statuses: ['watching', 'paused'] },
    { limit: 50 },
    '2026-12-27',
  );

  expect(items).toHaveLength(6);
  let rows = 0;
  for (const { sql, values } of watched.ran) {
    rows += (
      await local.d1
        .prepare(sql)
        .bind(...values)
        .run()
    ).meta.rows_read;
  }
  expect(rows).toBeLessThan(200);
}, 60_000);

/** Changes are append-only, so the trigger that says so is taken away while they are aged. */
async function forgetReasonsInChanges() {
  const trigger = await local.d1
    .prepare("SELECT sql FROM sqlite_master WHERE name = 'changes_no_update'")
    .first<string>('sql');
  await local.d1.batch(
    [
      'DROP TRIGGER changes_no_update',
      `UPDATE changes SET before = json_remove(before, '$.reasons'),
        after = json_remove(after, '$.reasons')`,
      String(trigger),
    ].map((statement) => local.d1.prepare(statement)),
  );
}

test('a change that was recorded before there were reasons still undoes', async () => {
  const { add, log, edit, undoWrite } = createUseCases({
    ...storage,
    newId: createTestIds(),
    now: () => new Date('2026-12-24T10:00:00.000Z'),
    hash: async (text) => text,
    configuredTimeZone: 'UTC',
  });
  const added = acceptedIn(await add({ kind: 'film', name: 'Silt', isDifferent: true }));
  const titleId = String(added.title?.id);
  const logged = acceptedIn(await log([{ titleId, rating: 8 }], owner));
  const viewingId = logged.viewing?.id;
  const edited = acceptedIn(await edit({ viewingId, rating: 3 }, owner));
  await forgetReasonsInChanges();

  const undone = acceptedIn(await undoWrite(edited.writeId, owner));

  expect(undone.stub).toMatchObject({ rating: 8, reasons: [] });
  expect(undone.viewing).toMatchObject({ rating: 8, reasons: [] });
});

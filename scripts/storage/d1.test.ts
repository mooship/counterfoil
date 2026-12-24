import * as fc from 'fast-check';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { Write } from '#application/ports/library.ts';
import type { Cursor } from '#application/ports/page.ts';
import { readLibrary } from '../migrations/library.ts';
import { createExamples, saveAll } from './examples.ts';
import { createD1Storage, openD1Storage, type Storage } from './storage-under-test.ts';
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

const responseTo = (key: string) => ({
  key,
  requestHash: 'hash',
  response: {},
  createdAt: new Date(1000),
  expiresAt: new Date(2000),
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
    response: await queriesFor(() => library.findResponse('key', new Date(0))),
  };
  const undoes = creations.map(({ changes }) => changes[0]?.id ?? '');
  const updates = items.map(({ update }, place) => ({
    ...update(),
    undoes: undoes.slice(place, place + 1),
  }));
  const updating = await queriesFor(() => library.save(updates, responseTo('key')));
  const refusing = await queriesFor(async () => {
    const saved = await library.save(
      items.map(({ update }) => update()),
      responseTo('other'),
    );
    expect(saved).toMatchObject({ results: items.map(() => ({ saved: false })) });
  });

  expect(reads).toEqual({ entries: 4, externalIds: 4, names: 5, suggestions: 1, response: 1 });
  expect({ creating, updating, refusing }).toEqual({ creating: 19, updating: 21, refusing: 26 });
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
  const current = [{ entity: 'stub', record: winner?.after }];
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
    responseTo('key'),
  );

  expect(saved).toMatchObject({ results: [{ saved: false }, { saved: false }] });
  expect(await readLibrary(local.d1)).toEqual(afterRival);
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

test('of requests sent at once with one key, one writes and the rest get its answer', async () => {
  const writes = Array.from({ length: 10 }, () =>
    make.creation({ tasteRules: [make.tasteRule()] }),
  );

  const saved = await Promise.all(
    writes.map((write) => storage.library.save([write], responseTo('key'))),
  );

  expect(saved.filter(({ outcome }) => outcome === 'done')).toHaveLength(1);
  expect(saved.filter(({ outcome }) => outcome === 'answered_before')).toHaveLength(9);
  const { items } = await storage.taste.listTasteRules({ active: true }, { limit: 100 });
  expect(items).toHaveLength(1);
});

test('no text at all is an error or acts as search syntax', async () => {
  const title = make.title({ name: 'Lighthouse alpha' });
  const other = make.title({ name: 'Harbour beta' });
  await saveAll(storage.library, [
    make.creation({ title, stub: make.stub(title) }),
    make.creation({ title: other, stub: make.stub(other) }),
  ]);
  const find = async (text: string) =>
    (await storage.library.listStubs({ text }, { limit: 10 })).items.map((item) => item.title.id);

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
  await expect(storage.library.listStubs({}, { limit: 1 })).rejects.toThrow();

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

/** Titles with up to three viewings, some undated, as a library of a few years would have. */
async function addTitles(count: number): Promise<void> {
  const statuses = ['watched', 'watching', 'want', 'dropped'] as const;
  const writes = Array.from({ length: count }, (_, place) => {
    const title = make.title({ name: `Title ${place}`, genres: [`Genre ${place % 10}`] });
    const stub = make.stub(title, {
      status: statuses[place % 4] ?? 'watched',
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
    'home, first page': () => library.listStubs({}, page),
    'home, a middle page': () => library.listStubs({}, { ...page, after: midway }),
    'home, without a date': () => library.listStubs({}, { ...page, after: start }),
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

  // Someone typing asks for many of these.
  for (const [text, count] of [
    ['title 1999', 1],
    ['nothing', 0],
  ] as const) {
    watched.ran.length = 0;
    expect((await library.listStubs({ text }, page)).items).toHaveLength(count);
    for (const query of watched.ran) expect(await rowsRead(query)).toBeLessThan(100);
  }
}, 60_000);

import type { D1Database } from '@cloudflare/workers-types';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { type ExportPlace, readExportPart } from '#application/export/read-part.ts';
import { addPart } from '#application/import/add-part.ts';
import { checkImport } from '#application/import/check-import.ts';
import { forgetOldImport } from '#application/import/forget-old.ts';
import { startImport } from '#application/import/start-import.ts';
import { createUseCases } from '#application/in-memory/use-cases.ts';
import {
  type ExportList,
  exportLists,
  IMPORT_PART_LENGTH,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_PARTS,
} from '#domain/export-file.ts';
import { importPartSchema } from '#domain/library-import.ts';
import { createD1LibraryCopy } from '#infrastructure/d1/library-copy.ts';
import { createD1LibraryImport } from '#infrastructure/d1/library-import.ts';
import { createExamples, saveAll } from './examples.ts';
import { createD1Storage, createTestIds, openD1Storage } from './storage-under-test.ts';
import { watch } from './watched-d1.ts';

type Local = Awaited<ReturnType<typeof openD1Storage>>;
let from: Local;
let to: Local;

beforeAll(async () => {
  [from, to] = await Promise.all([openD1Storage(), openD1Storage()]);
}, 60_000);
afterAll(() => Promise.all([from.close(), to.close()]));
beforeEach(() => Promise.all([from.empty(), to.empty()]));

const now = new Date('2026-12-24T12:34:56.789Z');
const owner = { actor: 'owner', clientId: null, clientName: null, begunAt: new Date(0) } as const;

type Lists = Record<ExportList, Record<string, unknown>[]>;
type File = { format: string; version: number; exportedAt: string; preferences: unknown } & Lists;

async function exportFrom(d1: D1Database): Promise<File> {
  const ports = {
    copy: createD1LibraryCopy(d1),
    preferences: createD1Storage(d1).preferences,
    now: () => now,
  };
  let text = '';
  let place: ExportPlace | undefined;
  do {
    const part = await readExportPart(ports, 'library', place, 1_000_000);
    if (part === 'library_changed') throw new Error(part);
    text += part.text;
    place = part.next ?? undefined;
  } while (place);
  return JSON.parse(text) as File;
}

const portsOf = (d1: D1Database) => ({
  imports: createD1LibraryImport(d1, createTestIds()),
  newId: createTestIds(),
  now: () => now,
});

/** As the app does it, in parts of a few records. */
async function sendUnchecked(file: File, d1 = to.d1, size = 3) {
  const ports = portsOf(d1);
  const { titles, stubs, viewings, suggestions, tasteRules, changes, ...about } = file;
  const lists = { titles, stubs, viewings, suggestions, tasteRules, changes };
  const counts = Object.fromEntries(
    Object.entries(lists).map(([list, records]) => [list, records.length]),
  );
  const started = await startImport(ports, { about, counts });
  if (!started.ok) throw new Error(started.code);
  let number = 0;
  for (const [list, records] of Object.entries(lists)) {
    for (let at = 0; at < records.length; at += size) {
      number += 1;
      const part = { id: started.id, number, list, records: records.slice(at, at + size) };
      expect(await addPart(ports, importPartSchema.parse(part))).toBeUndefined();
    }
  }
  return { id: started.id };
}

/** All but the last step. Gives the ID, or why not. */
async function send(file: File, d1 = to.d1) {
  const { id } = await sendUnchecked(file, d1);
  return { id, ...(await checkImport(portsOf(d1), id)) };
}

async function importInto(file: File, d1 = to.d1) {
  const sent = await send(file, d1);
  if (!sent.ok) throw new Error(sent.code);
  return portsOf(d1).imports.move(sent.id, now);
}

const make = createExamples();

/** A library with something of every kind in it, and a past. */
async function fillLibrary() {
  const { library, preferences, seasons, jobs } = createD1Storage(from.d1);
  const { title, stub, viewing, suggestion, tasteRule, creation, edit } = make;
  const series = title({
    kind: 'series',
    name: 'Shōgun “quoted” \\ 🏮',
    originalName: '将軍',
    alternativeNames: ['שלום', 'second "name"'],
    overview: 'A long\nstory',
    imageRef: 'https://static.tvmaze.com/uploads/images/1.jpg',
    genres: ['Drama', 'Äther', 'action'],
    externalIds: [
      { provider: 'tvmaze', externalId: '12' },
      { provider: 'imdb', externalId: 'tt0000001' },
    ],
    refreshedAt: new Date(1_700_000_000_001),
  });
  const own = stub(series, {
    rating: 10,
    reaction: 'Line one\n"Line" two',
    reasons: ['gripping', 'too_slow'],
    tags: ['b', 'a'],
    localSeasonDates: [{ season: 2, date: '2027-02-03' }],
  });
  const watched = [
    viewing(own, '2024-02-29', {
      seasonNumber: 1,
      rating: 1,
      reaction: 'Weathervane',
      reasons: ['weak_ending'],
    }),
    viewing(own, null, { seasonNumber: 0, completed: false }),
  ];
  const film = title({ name: 'Silt', genres: ['Drama'] });
  const place = { watchlistPosition: 1_798_000_000_000_000 };
  const seen = stub(film, { tags: ['a'], colour: 3, whereWatched: 'The Rex', ...place });
  const gone = title({ name: 'Taken away again' });
  await saveAll(library, [
    creation({
      title: series,
      stub: own,
      viewings: watched,
      suggestions: [suggestion(series, { outcome: 'accepted', outcomeReason: 'Yes' })],
      tasteRules: [tasteRule(), tasteRule({ kind: 'prefer', active: false })],
    }),
    creation({ title: film, stub: seen, viewings: [viewing(seen, '2025-01-01')] }),
    creation({ title: title({ name: 'Only suggested' }), suggestions: [] }),
    creation({ title: gone }),
  ]);
  const { after, change } = edit(own, { rating: 9 });
  await saveAll(library, [{ changes: [change] }, { changes: [make.change('title', gone, null)] }]);
  await preferences.save({ timeZone: 'Pacific/Auckland' }, now);
  const job = {
    name: 'season_refresh',
    stepId: 'first',
    startedAt: now,
    finishedAt: null,
    position: null,
    stepsBegun: 1,
    done: 1,
    failed: 0,
    errorCode: null,
  } as const;
  await jobs.save(job, null, now);
  await seasons.saveStep({
    provider: 'tvmaze',
    refreshed: [
      {
        titleId: series.id,
        externalId: '12',
        endYear: 2030,
        seasons: [
          { number: 1, name: 'One', episodeCount: 8, premieredOn: '2024-02-01' },
          { number: 2, name: null, episodeCount: null, premieredOn: '2026-02-01' },
        ],
      },
    ],
    job: { ...job, stepId: 'second' },
    seen: 'first',
    now,
  });
  return { series, stub: after, film };
}

const useCases = (d1: D1Database) =>
  createUseCases({
    ...createD1Storage(d1),
    newId: createTestIds(),
    now: () => new Date('2026-12-25T00:00:00.000Z'),
    hash: async (text) => text,
    configuredTimeZone: 'UTC',
  });

test('a library that is exported and imported is the same library', async () => {
  const { series, stub, film } = await fillLibrary();
  const file = await exportFrom(from.d1);
  expect(await importInto(file)).toBe(true);

  expect(await exportFrom(to.d1)).toEqual(file);
  const [was, is] = [createD1Storage(from.d1), createD1Storage(to.d1)];
  const ids = [series.id, film.id];
  expect(await is.library.findEntries(ids)).toEqual(await was.library.findEntries(ids));
  for (const page of [{ limit: 2 }, { limit: 50 }]) {
    expect(await is.library.listStubs({}, page, '2026-12-27')).toEqual(
      await was.library.listStubs({}, page, '2026-12-27'),
    );
    expect(await is.library.listViewings(page)).toEqual(await was.library.listViewings(page));
    expect(await is.changeLog.listChanges({}, page)).toEqual(
      await was.changeLog.listChanges({}, page),
    );
    expect(await is.seasons.listNew({ includeDropped: true, today: '2026-12-27' }, page)).toEqual(
      await was.seasons.listNew({ includeDropped: true, today: '2026-12-27' }, page),
    );
  }
  for (const text of ['shogun', '将軍', 'שלום', 'sil', 'weathervane', 'nothing']) {
    expect(await is.library.searchNames({ text }, 10)).toEqual(
      await was.library.searchNames({ text }, 10),
    );
    expect(await is.library.listStubs({ text }, { limit: 10 }, '2026-12-27')).toEqual(
      await was.library.listStubs({ text }, { limit: 10 }, '2026-12-27'),
    );
  }
  expect(await is.library.countLabels()).toEqual(await was.library.countLabels());
  expect(await is.library.findEntries([stub.titleId])).toMatchObject([{ stub: { rating: 9 } }]);
  expect((await portsOf(to.d1).imports.find()).waiting).toBeNull();
});

test('a file of version 1 is imported, with nothing said of what a rating came after', async () => {
  await fillLibrary();
  const file = await exportFrom(from.d1);
  const older = JSON.parse(
    JSON.stringify({ ...file, version: 1 }, (key, value) =>
      ['ratedAfterSeason', 'answeredAt', 'reasons'].includes(key) ? undefined : value,
    ),
  ) as File;

  expect(await importInto(older)).toBe(true);

  const stubs = (await exportFrom(to.d1)).stubs as { ratedAfterSeason: unknown }[];
  expect(stubs.map(({ ratedAfterSeason }) => ratedAfterSeason)).toEqual(stubs.map(() => null));
});

test('a file of version 2 is imported, with no reasons given', async () => {
  await fillLibrary();
  const file = await exportFrom(from.d1);
  const older = JSON.parse(
    JSON.stringify({ ...file, version: 2 }, (key, value) =>
      key === 'reasons' ? undefined : value,
    ),
  ) as File;

  expect(await importInto(older)).toBe(true);

  const read = await exportFrom(to.d1);
  const records = [...read.stubs, ...read.viewings] as { reasons: unknown }[];
  expect(records.map(({ reasons }) => reasons)).toEqual(records.map(() => []));
});

test('parts that were kept before there were dates of seasons are moved with none', async () => {
  await fillLibrary();
  const { id } = await sendUnchecked(await exportFrom(from.d1), to.d1);
  await to.d1
    .prepare(
      `UPDATE import_parts SET content = (
        SELECT json_group_array(json_remove(value, '$.local_season_dates')) FROM json_each(content)
      ) WHERE kind = 'stubs'`,
    )
    .run();
  expect(await checkImport(portsOf(to.d1), id)).toMatchObject({ ok: true });

  expect(await portsOf(to.d1).imports.move(id, now)).toBe(true);

  const stubs = (await exportFrom(to.d1)).stubs as { localSeasonDates: unknown }[];
  expect(stubs.map(({ localSeasonDates }) => localSeasonDates)).toEqual(stubs.map(() => []));
});

test('parts that were kept before there were reasons are moved with none', async () => {
  await fillLibrary();
  const { id } = await sendUnchecked(await exportFrom(from.d1), to.d1);
  await to.d1
    .prepare(
      `UPDATE import_parts SET content = (
        SELECT json_group_array(json_remove(value, '$.reasons')) FROM json_each(content)
      ) WHERE kind IN ('stubs', 'viewings')`,
    )
    .run();
  expect(await checkImport(portsOf(to.d1), id)).toMatchObject({ ok: true });

  expect(await portsOf(to.d1).imports.move(id, now)).toBe(true);

  const read = await exportFrom(to.d1);
  const records = [...read.stubs, ...read.viewings] as { reasons: unknown }[];
  expect(records.map(({ reasons }) => reasons)).toEqual(records.map(() => []));
});

const indexed = `SELECT title_id, names, alternative_names, reactions, tags
  FROM title_search JOIN title_search_rows ON row_number = title_search.rowid ORDER BY title_id`;

test('the search holds the words that it held', async () => {
  await fillLibrary();
  await importInto(await exportFrom(from.d1));

  const rows = async (d1: D1Database) => (await d1.prepare(indexed).all()).results;
  const words = (all: Record<string, unknown>[]) =>
    all.map((row) => ({ ...row, tags: String(row['tags']).split('\n').toSorted() }));
  expect(words(await rows(to.d1))).toEqual(words(await rows(from.d1)));
});

test('what was imported can be undone, edited and added to like anything else', async () => {
  const { series, film } = await fillLibrary();
  await importInto(await exportFrom(from.d1));
  const { changeLog, library } = createD1Storage(to.d1);
  const { undo, update, log } = useCases(to.d1);

  // The last thing done was to take a title away, and before that a rating was changed.
  const { items } = await changeLog.listChanges({}, { limit: 2 });
  for (const { id } of items) {
    expect(await undo(id, owner)).toMatchObject({
      items: [{ ok: true, outcome: 'saved' }],
    });
  }
  const [back, rated] = await library.findEntries([items[0]?.before?.id ?? '', series.id]);
  expect(back?.title.name).toBe('Taken away again');
  expect(rated?.stub?.rating).toBe(10);

  await log([{ titleId: film.id, watchedOn: '2026-01-01', datePrecision: 'day' }], owner);
  await update([{ titleId: film.id, status: 'dropped' }], owner);
  const [edited] = await library.findEntries([film.id]);
  expect(edited).toMatchObject({ stub: { status: 'dropped' }, viewings: [{}, {}] });
});

test('text with its accents apart or odd spaces is put right, and can be edited', async () => {
  const film = make.title({ name: 'Ete' });
  const stub = make.stub(film, { tags: ['ete'], reaction: 'plain' });
  await saveAll(createD1Storage(from.d1).library, [make.creation({ title: film, stub })]);
  const text = JSON.stringify(await exportFrom(from.d1))
    .replaceAll('"Ete"', '"  E\u0301te\u0301\\t"')
    .replaceAll('"ete"', '"e\u0301te\u0301"')
    .replaceAll('"plain"', '" e\u0301\u200b "');

  expect(await importInto(JSON.parse(text))).toBe(true);

  const { library } = createD1Storage(to.d1);
  const [entry] = await library.findEntries([film.id]);
  expect(entry).toMatchObject({
    title: { name: '\u00c9t\u00e9' },
    stub: { tags: ['\u00e9t\u00e9'], reaction: '\u00e9' },
  });
  const result = await useCases(to.d1).update([{ titleId: film.id, status: 'paused' }], owner);
  expect(result).toMatchObject({ items: [{ ok: true, outcome: 'saved' }] });
});

const rows = async (d1: D1Database) => {
  const counts = ['titles', 'stubs', 'viewings', 'suggestions', 'taste_rules', 'changes', 'genres'];
  return d1
    .prepare(`SELECT ${counts.map((table) => `(SELECT count(*) FROM ${table}) AS ${table}`)}`)
    .first();
};
const nothing = {
  titles: 0,
  stubs: 0,
  viewings: 0,
  suggestions: 0,
  taste_rules: 0,
  changes: 0,
  genres: 0,
};

const first = (file: File, list: ExportList) => file[list][0] ?? {};
const copyOf = (record: object) => ({ ...record, id: make.newId() });

const damage: Record<string, (file: File) => void> = {
  'a list that has lost its end': (file) => {
    // The count is of the file as it is sent, so what is lost here is what others point to.
    file.titles.pop();
    file.titles.pop();
    file.titles.shift();
  },
  'a stub of a title that is not there': (file) => {
    first(file, 'stubs')['titleId'] = make.newId();
  },
  'a viewing of a stub that is not there': (file) => {
    first(file, 'viewings')['stubId'] = make.newId();
  },
  'a suggestion of a title that is not there': (file) => {
    first(file, 'suggestions')['titleId'] = make.newId();
  },
  'a title twice': (file) => {
    file.titles.push({ ...first(file, 'titles'), externalIds: [] });
  },
  'a change twice': (file) => {
    file.changes.push(first(file, 'changes'));
  },
  'two stubs of one title': (file) => {
    file.stubs.push(copyOf(first(file, 'stubs')));
  },
  'an external ID of two titles': (file) => {
    file.titles.push(copyOf(first(file, 'titles')));
  },
  'a season twice': (file) => {
    const seasons = first(file, 'titles')['seasons'] as object[];
    seasons.push(...seasons);
  },
  'a series viewing without a season': (file) => {
    first(file, 'viewings')['seasonNumber'] = null;
  },
  'a film viewing with a season': (file) => {
    Object.assign(file.viewings.at(-1) ?? {}, { seasonNumber: 1 });
  },
  'an ID from the future': (file) => {
    first(file, 'tasteRules')['id'] = 'ffffffff-ffff-7000-8000-000000000000';
  },
  'more active rules than there can be': (file) => {
    const rule = first(file, 'tasteRules');
    file.tasteRules.push(...Array.from({ length: 51 }, () => copyOf(rule)));
  },
};

test.for(Object.entries(damage))('a file with %s is refused and forgotten', async ([, harm]) => {
  await fillLibrary();
  const file = await exportFrom(from.d1);
  harm(file);

  expect(await send(file)).toMatchObject({ ok: false, code: 'import_damaged' });
  expect((await portsOf(to.d1).imports.find()).waiting).toBeNull();
  expect(await rows(to.d1)).toEqual(nothing);
});

test('a part that never came is noticed', async () => {
  const ports = portsOf(to.d1);
  const { titles, stubs, viewings, suggestions, tasteRules, changes, ...about } = await exportFrom(
    from.d1,
  );
  const counts = { titles: 1, stubs: 0, viewings: 0, suggestions: 0, tasteRules: 0, changes: 0 };
  const started = await startImport(ports, { about, counts });

  expect(started.ok && (await checkImport(ports, started.id))).toEqual({
    ok: false,
    code: 'import_damaged',
  });
});

const about = {
  format: 'counterfoil-library',
  version: 1,
  exportedAt: now.toISOString(),
  preferences: null,
};
const none = { titles: 0, stubs: 0, viewings: 0, suggestions: 0, tasteRules: 0, changes: 0 };

test.for([
  [undefined, none, 'import_unknown_file'],
  [{}, none, 'import_unknown_file'],
  [{ ...about, format: 'another' }, none, 'import_unknown_file'],
  [{ ...about, version: 0 }, none, 'import_unknown_file'],
  [{ ...about, version: '1' }, none, 'import_unknown_file'],
  // A later version may have anything in it.
  [{ ...about, version: 5, mood: 'wistful' }, {}, 'import_too_new'],
  [{ ...about, mood: 'wistful' }, none, 'import_damaged'],
  [{ ...about, preferences: { timeZone: 'Atlantis' } }, none, 'import_damaged'],
  [about, { ...none, changes: undefined }, 'import_damaged'],
  [about, { ...none, moods: 1 }, 'import_damaged'],
] as const)('%j with %j is %s', async ([said, counts, code]) => {
  const ports = portsOf(to.d1);
  expect(await startImport(ports, { about: said, counts })).toEqual({ ok: false, code });
  expect((await ports.imports.find()).waiting).toBeNull();
});

const things: Record<string, () => Promise<void>> = {
  'a title': async () => {
    await to.d1
      .prepare(
        "INSERT INTO titles (id, kind, name, source, created_at, updated_at) VALUES ('a', 'film', 'a', 'a', 1, 1)",
      )
      .run();
  },
  'a taste rule': async () => {
    await to.d1.prepare("INSERT INTO taste_rules VALUES ('a', 'avoid', 'a', 0, 1, 1)").run();
  },
  'only a past': async () => {
    await to.d1
      .prepare(
        "INSERT INTO changes (id, actor, operation, entity, entity_id, created_at) VALUES ('a', 'owner', 'a', 'title', 'a', 1)",
      )
      .run();
  },
};

test.for(Object.entries(things))('a library with %s takes nothing in', async ([, put]) => {
  await fillLibrary();
  const file = await exportFrom(from.d1);
  await put();
  const before = await rows(to.d1);

  await expect(send(file)).rejects.toThrow('library_not_empty');
  expect(await rows(to.d1)).toEqual(before);
});

test.for(Object.entries(things))(
  'nor one that got %s after the file was checked',
  async ([, put]) => {
    await fillLibrary();
    const watched = watch(to.d1);
    const sent = await send(await exportFrom(from.d1), watched.d1);
    // As late as can be: when the transaction is on its way.
    let before: unknown;
    watched.interruptNextBatch(async () => {
      await put();
      before = await rows(to.d1);
    });

    expect(sent.ok && (await portsOf(watched.d1).imports.move(sent.id, now))).toBe(false);
    expect(await rows(to.d1)).toEqual(before);
    expect((await to.d1.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);
  },
);

test('a move that breaks off leaves nothing in the library, and can be made again', async () => {
  await fillLibrary();
  const sent = await send(await exportFrom(from.d1));
  await to.d1
    .prepare(
      "CREATE TRIGGER no_title BEFORE INSERT ON titles WHEN NEW.name = 'Silt' BEGIN SELECT RAISE(ABORT, 'no'); END",
    )
    .run();
  const move = () => sent.ok && portsOf(to.d1).imports.move(sent.id, now);

  await expect(move()).rejects.toThrow('The database failed in move');
  await to.d1.prepare('DROP TRIGGER no_title').run();
  expect(await rows(to.d1)).toEqual(nothing);

  expect(await move()).toBe(true);
  expect(await move()).toBe(false);
});

const emptyPart = (id: string, number: number, text = 'no heists') =>
  importPartSchema.parse({
    ...{ id, number, list: 'tasteRules' },
    records: [make.tasteRule({ text })],
  });

test('once it is checked, an import takes no more parts', async () => {
  const sent = await send({ ...about, ...(await exportFrom(from.d1)) });
  if (!sent.ok) throw new Error(sent.code);

  expect(await addPart(portsOf(to.d1), emptyPart(sent.id, 1))).toBe('import_gone');
});

test('a file whose check did not end cannot become the library', async () => {
  await fillLibrary();
  const ports = portsOf(to.d1);
  const { id } = await sendUnchecked(await exportFrom(from.d1));
  const survey = () => Promise.reject(new Error('The database is busy'));
  const failing = { ...ports, imports: { ...ports.imports, survey } };

  await expect(checkImport(failing, id)).rejects.toThrow('busy');
  expect(await ports.imports.move(id, now)).toBe(false);
  expect(await rows(to.d1)).toEqual(nothing);

  // Checked again, it can.
  expect(await checkImport(ports, id)).toMatchObject({ ok: true });
  expect(await ports.imports.move(id, now)).toBe(true);
});

test('nor can one while it is looked at', async () => {
  await fillLibrary();
  const ports = portsOf(to.d1);
  const { id } = await sendUnchecked(await exportFrom(from.d1));
  let moved: boolean | undefined;
  const survey: typeof ports.imports.survey = async (...asked) => {
    moved = await ports.imports.move(id, now);
    return ports.imports.survey(...asked);
  };

  await checkImport({ ...ports, imports: { ...ports.imports, survey } }, id);

  expect(moved).toBe(false);
});

test('forgetting one import leaves another, and what is known of one that is done', async () => {
  await fillLibrary();
  const { imports } = portsOf(to.d1);
  const sent = await send(await exportFrom(from.d1));
  if (!sent.ok) throw new Error(sent.code);

  await imports.forget(make.newId());
  expect(await imports.find()).toEqual({ waiting: sent.id, finished: null });

  await imports.move(sent.id, now);
  await imports.forget(sent.id);
  expect(await imports.find()).toEqual({ waiting: null, finished: sent.id });
  // Only that it is done, and nothing of the file.
  const left = await to.d1.prepare('SELECT number, content FROM import_parts').all();
  expect(left.results).toEqual([{ number: 0, content: '{}' }]);
});

test('a title that got two open suggestions at one moment is imported with both', async () => {
  const film = make.title({ name: 'Silt' });
  const both = [make.suggestion(film), make.suggestion(film)];
  const { library } = createD1Storage(from.d1);
  await saveAll(library, [make.creation({ title: film, suggestions: both })]);
  const file = await exportFrom(from.d1);

  expect(await importInto(file)).toBe(true);
  expect(await exportFrom(to.d1)).toEqual(file);
});

test('a part that is sent again counts once', async () => {
  const ports = portsOf(to.d1);
  const started = await startImport(ports, { about, counts: { ...none, tasteRules: 1 } });
  if (!started.ok) throw new Error(started.code);
  for (const text of ['lost', 'kept']) {
    expect(await addPart(ports, emptyPart(started.id, 1, text))).toBeUndefined();
  }

  expect(await checkImport(ports, started.id)).toMatchObject({ ok: true });
  expect(await ports.imports.move(started.id, now)).toBe(true);
  expect((await exportFrom(to.d1)).tasteRules).toMatchObject([{ text: 'kept' }]);
});

test('a new import takes the place of the one before', async () => {
  const ports = portsOf(to.d1);
  const [old, next] = [
    await startImport(ports, { about, counts: none }),
    await startImport(ports, { about, counts: none }),
  ];
  if (!old.ok || !next.ok) throw new Error('Both were to begin');

  expect(await addPart(ports, emptyPart(old.id, 1))).toBe('import_gone');
  expect(await checkImport(ports, old.id)).toEqual({ ok: false, code: 'import_gone' });
  expect(await checkImport(ports, next.id)).toMatchObject({ ok: true });
});

test('no more is kept than the limit, whatever is sent', async () => {
  const ports = portsOf(to.d1);
  const started = await startImport(ports, { about, counts: none });
  if (!started.ok) throw new Error(started.code);
  await to.d1
    .prepare("INSERT INTO import_parts VALUES (?, 1, 'changes', 99999900, 1, '[]')")
    .bind(started.id)
    .run();

  expect(await addPart(ports, emptyPart(started.id, 2))).toBe('import_too_big');
  // In the place of the large one there is room.
  expect(await addPart(ports, emptyPart(started.id, 1))).toBeUndefined();
});

test('no more parts are kept than the limit, which a file of the most bytes stays under', async () => {
  const ports = portsOf(to.d1);
  const started = await startImport(ports, { about, counts: none });
  if (!started.ok) throw new Error(started.code);

  const last = { ...emptyPart(started.id, 1), number: MAX_IMPORT_PARTS };
  expect(await addPart(ports, last)).toBeUndefined();
  expect(await addPart(ports, { ...last, number: MAX_IMPORT_PARTS + 1 })).toBe('import_too_big');
  // Any two that follow each other hold more than one full part between them. The last of each
  // list may hold less.
  const most = (2 * MAX_IMPORT_BYTES) / IMPORT_PART_LENGTH + exportLists.length;
  expect(MAX_IMPORT_PARTS).toBeGreaterThan(most);
});

test('that an import is done is known for a day from then, however long the file waited', async () => {
  const ports = portsOf(to.d1);
  const sent = await send(await exportFrom(from.d1));
  if (!sent.ok) throw new Error(sent.code);
  const DAY = 24 * 60 * 60 * 1000;
  const done = new Date(now.getTime() + DAY - 1);
  await ports.imports.move(sent.id, done);

  await forgetOldImport({ ...ports, now: () => new Date(done.getTime() + DAY) });
  expect((await ports.imports.find()).finished).toBe(sent.id);
  await forgetOldImport({ ...ports, now: () => new Date(done.getTime() + DAY + 1) });
  expect((await ports.imports.find()).finished).toBeNull();
});

test('what waits is forgotten after a day', async () => {
  const ports = portsOf(to.d1);
  await startImport(ports, { about, counts: none });
  const DAY = 24 * 60 * 60 * 1000;

  await forgetOldImport({ ...ports, now: () => new Date(now.getTime() + DAY) });
  expect((await ports.imports.find()).waiting).not.toBeNull();
  await forgetOldImport({ ...ports, now: () => new Date(now.getTime() + DAY + 1) });
  expect((await ports.imports.find()).waiting).toBeNull();
});

test.for([
  ['Europe/Helsinki', 'Pacific/Auckland', 'Pacific/Auckland'],
  ['Europe/Helsinki', null, 'Europe/Helsinki'],
  [null, 'Pacific/Auckland', 'Pacific/Auckland'],
] as const)('with the zone %s here and %s in the file, it is %s', async ([here, inFile, is]) => {
  const { preferences } = createD1Storage(to.d1);
  if (here) await preferences.save({ timeZone: here }, now);
  const file = { ...(await exportFrom(from.d1)), preferences: inFile && { timeZone: inFile } };

  const sent = await send(file);
  expect(sent).toMatchObject({ summary: { timeZone: inFile } });
  expect(sent.ok && (await portsOf(to.d1).imports.move(sent.id, now))).toBe(true);
  expect(await preferences.read()).toEqual({ timeZone: is });
});

test('the rows that will be written are counted as the database counts them', async () => {
  await fillLibrary();
  const sent = await send(await exportFrom(from.d1));
  if (!sent.ok) throw new Error(sent.code);
  const { imports } = portsOf(to.d1);
  await imports.close(sent.id);
  const survey = await imports.survey(sent.id, 'g');
  if (!survey) throw new Error('It was there to be looked at');
  await imports.approve(sent.id);
  const statements: string[] = [];
  let written: number[] = [];
  const counting = {
    prepare: (sql: string) => {
      statements.push(sql);
      return to.d1.prepare(sql);
    },
    async batch(batch: Parameters<D1Database['batch']>[0]) {
      const done = await to.d1.batch(batch);
      written = done.map(({ meta }) => meta.rows_written);
      return done;
    },
  } as unknown as D1Database;
  await portsOf(counting).imports.move(sent.id, now);

  // The few names of tags and genres, the time zone and the parts themselves are left out.
  const counted = written.filter(
    (_, at) =>
      !/^\s*(PRAGMA|UPDATE|DELETE|INSERT INTO (genres|tags|preferences) )/.test(
        statements[at] ?? '',
      ),
  );
  expect(survey.rowsToWrite).toBe(counted.reduce((sum, rows) => sum + rows, 0));
  expect(sent.summary.isOverDailyWrites).toBe(false);
});

test('a file for which a day of writes is not enough is said to be one', async () => {
  const ports = portsOf(to.d1);
  const survey = async () => ({
    about: { ...about, exportedAt: now, preferences: null, counts: { ...none, changes: 40_000 } },
    held: { ...none, changes: 40_000 },
    rowsToWrite: 100_001,
    activeRules: 0,
    faults: 0,
  });
  const imports = {
    ...ports.imports,
    close: async () => true,
    approve: async () => true,
    survey,
  } as typeof ports.imports;

  expect(await checkImport({ ...ports, imports }, 'any')).toMatchObject({
    summary: { isOverDailyWrites: true },
  });
});

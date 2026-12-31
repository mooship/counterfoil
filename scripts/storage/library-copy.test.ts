import { getTableColumns, getTableName, is } from 'drizzle-orm';
import { SQLiteTable } from 'drizzle-orm/sqlite-core';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { type ExportPlace, readExportPart } from '#application/export/read-part.ts';
import { createUseCases } from '#application/in-memory/use-cases.ts';
import { type ExportKind, libraryExportSchema } from '#domain/library-export.ts';
import { createD1LibraryCopy } from '#infrastructure/d1/library-copy.ts';
import * as schema from '#infrastructure/d1/schema.ts';
import { createExamples, saveAll } from './examples.ts';
import { createD1Storage, createTestIds, openD1Storage } from './storage-under-test.ts';
import { watch } from './watched-d1.ts';

let local: Awaited<ReturnType<typeof openD1Storage>>;

beforeAll(async () => {
  local = await openD1Storage();
}, 30_000);
afterAll(() => local.close());
beforeEach(() => local.empty());

const now = new Date('2026-12-24T12:34:56.789Z');

async function readParts(kind: ExportKind, partBytes?: number, d1 = local.d1) {
  const ports = {
    copy: createD1LibraryCopy(d1),
    preferences: createD1Storage(d1).preferences,
    now: () => now,
  };
  const texts: string[] = [];
  let from: ExportPlace | undefined;
  do {
    const part = await readExportPart(ports, kind, from, partBytes);
    if (part === 'library_changed') throw new Error(part);
    texts.push(part.text);
    from = part.next ?? undefined;
  } while (from);
  return texts;
}

const read = async (kind: ExportKind) => (await readParts(kind)).join('');
const readLibrary = async () => libraryExportSchema.parse(JSON.parse(await read('library')));

const id = (last: number) => `01a2a558-f400-7000-8000-${String(last).padStart(12, '0')}`;
const time = (last: number) => 1_700_000_000_000 + last;
const film = { id: id(3), name: 'a film in a change' };

type Rows = Record<string, Record<string, string | number>>;

/** A row in every table that is exported, with another value in every column. */
const exported: Rows = {
  titles: {
    id: id(1),
    kind: 'series',
    name: 'the name',
    original_name: 'the original name',
    alternative_names: '["the alternative name"]',
    year: 1931,
    end_year: 1932,
    runtime_minutes: 133,
    original_language: 'the language',
    overview: 'the overview',
    image_ref: 'the image',
    source: 'the source',
    source_licence: 'the licence',
    refreshed_at: time(101),
    created_at: time(102),
    updated_at: time(103),
  },
  title_external_ids: {
    title_id: id(1),
    provider: 'the provider',
    external_id: 'the external ID',
    created_at: time(104),
  },
  genres: { id: id(11), name: 'the genre', created_at: time(105), updated_at: time(106) },
  title_genres: { title_id: id(1), genre_id: id(11), created_at: time(107) },
  seasons: {
    id: id(12),
    title_id: id(1),
    number: 134,
    name: 'the season',
    episode_count: 135,
    premiered_on: '1934-05-06',
    created_at: time(108),
    updated_at: time(109),
  },
  season_refreshes: {
    title_id: id(1),
    provider: 'the seasons’ provider',
    external_id: 'the seasons’ ID',
    end_year: 1936,
    answered_at: time(130),
    created_at: time(110),
    updated_at: time(111),
  },
  stubs: {
    id: id(2),
    title_id: id(1),
    status: 'paused',
    rating: 7,
    reaction: 'the reaction to the title',
    reasons: '["funny"]',
    where_watched: 'the place',
    colour: 5,
    rated_after_season: 8123,
    local_season_dates: '[{"season":7311,"date":"2027-03-09"}]',
    watchlist_position: 4711,
    version: 137,
    created_at: time(112),
    updated_at: time(113),
  },
  viewings: {
    id: id(4),
    stub_id: id(2),
    season_number: 138,
    watched_on: '1937-08-09',
    date_precision: 'day',
    completed: 1,
    rating: 9,
    reaction: 'the reaction to the viewing',
    reasons: '["gripping"]',
    created_at: time(114),
    updated_at: time(115),
  },
  tags: { id: id(13), name: 'the tag', created_at: time(116), updated_at: time(117) },
  stub_tags: { stub_id: id(2), tag_id: id(13), created_at: time(118) },
  suggestions: {
    id: id(5),
    title_id: id(1),
    reason: 'the reason',
    outcome: 'dismissed',
    outcome_reason: 'the answer',
    created_at: time(119),
    updated_at: time(120),
  },
  taste_rules: {
    id: id(6),
    kind: 'avoid',
    text: 'the rule',
    active: 0,
    created_at: time(121),
    updated_at: time(122),
  },
  preferences: {
    id: 'owner',
    time_zone: 'Europe/Helsinki',
    created_at: time(123),
    updated_at: time(124),
  },
  changes: {
    id: id(7),
    actor: 'assistant',
    client_name: 'the app',
    operation: 'the operation',
    entity: 'title',
    entity_id: film.id,
    before: JSON.stringify({ ...film, was: 'before' }),
    after: JSON.stringify({ ...film, is: 'after' }),
    undone_at: time(125),
    created_at: time(126),
    write_id: id(8),
    client_id: 'the client',
  },
};

/**
 * Where each column is in the file. Null for one that is left out on purpose: of rows that are
 * written as a name or in a list of the record they belong to, and of the preferences, which
 * are one row with no name of its own.
 */
const fields: Record<string, Record<string, string | null>> = {
  titles: {
    id: 'titles.0.id',
    kind: 'titles.0.kind',
    name: 'titles.0.name',
    original_name: 'titles.0.originalName',
    alternative_names: 'titles.0.alternativeNames',
    year: 'titles.0.year',
    end_year: 'titles.0.endYear',
    runtime_minutes: 'titles.0.runtimeMinutes',
    original_language: 'titles.0.originalLanguage',
    overview: 'titles.0.overview',
    image_ref: 'titles.0.imageRef',
    source: 'titles.0.source',
    source_licence: 'titles.0.sourceLicence',
    refreshed_at: 'titles.0.refreshedAt',
    created_at: 'titles.0.createdAt',
    updated_at: 'titles.0.updatedAt',
  },
  title_external_ids: {
    title_id: 'titles.0.id',
    provider: 'titles.0.externalIds.0.provider',
    external_id: 'titles.0.externalIds.0.externalId',
    created_at: null,
  },
  genres: { id: null, name: 'titles.0.genres.0', created_at: null, updated_at: null },
  title_genres: { title_id: 'titles.0.id', genre_id: null, created_at: null },
  seasons: {
    id: null,
    title_id: 'titles.0.id',
    number: 'titles.0.seasons.0.number',
    name: 'titles.0.seasons.0.name',
    episode_count: 'titles.0.seasons.0.episodeCount',
    premiered_on: 'titles.0.seasons.0.premieredOn',
    created_at: 'titles.0.seasons.0.createdAt',
    updated_at: 'titles.0.seasons.0.updatedAt',
  },
  season_refreshes: {
    title_id: 'titles.0.id',
    provider: 'titles.0.seasonsFrom.provider',
    external_id: 'titles.0.seasonsFrom.externalId',
    end_year: 'titles.0.seasonsFrom.endYear',
    answered_at: 'titles.0.seasonsFrom.answeredAt',
    created_at: 'titles.0.seasonsFrom.createdAt',
    updated_at: 'titles.0.seasonsFrom.updatedAt',
  },
  stubs: {
    id: 'stubs.0.id',
    title_id: 'stubs.0.titleId',
    status: 'stubs.0.status',
    rated_after_season: 'stubs.0.ratedAfterSeason',
    local_season_dates: 'stubs.0.localSeasonDates',
    watchlist_position: 'stubs.0.watchlistPosition',
    rating: 'stubs.0.rating',
    reaction: 'stubs.0.reaction',
    reasons: 'stubs.0.reasons',
    where_watched: 'stubs.0.whereWatched',
    colour: 'stubs.0.colour',
    version: 'stubs.0.version',
    created_at: 'stubs.0.createdAt',
    updated_at: 'stubs.0.updatedAt',
  },
  viewings: {
    id: 'viewings.0.id',
    stub_id: 'viewings.0.stubId',
    season_number: 'viewings.0.seasonNumber',
    watched_on: 'viewings.0.watchedOn',
    date_precision: 'viewings.0.datePrecision',
    completed: 'viewings.0.completed',
    rating: 'viewings.0.rating',
    reaction: 'viewings.0.reaction',
    reasons: 'viewings.0.reasons',
    created_at: 'viewings.0.createdAt',
    updated_at: 'viewings.0.updatedAt',
  },
  tags: { id: null, name: 'stubs.0.tags.0', created_at: null, updated_at: null },
  stub_tags: { stub_id: 'stubs.0.id', tag_id: null, created_at: null },
  suggestions: {
    id: 'suggestions.0.id',
    title_id: 'suggestions.0.titleId',
    reason: 'suggestions.0.reason',
    outcome: 'suggestions.0.outcome',
    outcome_reason: 'suggestions.0.outcomeReason',
    created_at: 'suggestions.0.createdAt',
    updated_at: 'suggestions.0.updatedAt',
  },
  taste_rules: {
    id: 'tasteRules.0.id',
    kind: 'tasteRules.0.kind',
    text: 'tasteRules.0.text',
    active: 'tasteRules.0.active',
    created_at: 'tasteRules.0.createdAt',
    updated_at: 'tasteRules.0.updatedAt',
  },
  preferences: {
    id: null,
    time_zone: 'preferences.timeZone',
    created_at: null,
    updated_at: null,
  },
  changes: {
    id: 'changes.0.id',
    actor: 'changes.0.actor',
    client_name: 'changes.0.clientName',
    operation: 'changes.0.operation',
    entity: 'changes.0.entity',
    entity_id: 'changes.0.after.id',
    before: 'changes.0.before',
    after: 'changes.0.after',
    undone_at: 'changes.0.undoneAt',
    created_at: 'changes.0.createdAt',
    write_id: 'changes.0.writeId',
    client_id: 'changes.0.clientId',
  },
};

/** What a stored value is in the file. */
function inFile(column: string, value: string | number): unknown {
  if (column.endsWith('_at')) return new Date(value).toISOString();
  if (['completed', 'active'].includes(column)) return value === 1;
  if (['alternative_names', 'reasons', 'local_season_dates', 'before', 'after'].includes(column))
    return JSON.parse(String(value));
  return value;
}

/** What is at a path, such as `titles.0.name`. */
const at = (file: unknown, path: string) =>
  path.split('.').reduce<unknown>((part, key) => Object(part)[key], file);

/** Who may get in, and what is of no use anywhere else. */
const leftOut: Rows = {
  // A restored or imported library must not claim a backup that it never had.
  backup_records: { id: 'weekly', taken_at: 5581, created_at: 5582, updated_at: 5583 },
  // Nor must it have copies removed for a deletion that it does not know of.
  deletions: { id: 'secret 26', deleted_at: 5584 },
  passkeys: {
    id: 'secret 1',
    name: 'secret 2',
    credential_id: 'secret 3',
    public_key: 'secret 4',
    counter: 5550,
    transports: '["secret 5"]',
    last_used_at: 5551,
    created_at: 5552,
    updated_at: 5553,
  },
  sessions: {
    id: 'secret 6',
    token_hash: 'secret 7',
    passkey_id: 'secret 1',
    expires_at: 5554,
    created_at: 5555,
    updated_at: 5556,
  },
  used_challenges: { challenge: 'secret 8', expires_at: 5557, created_at: 5558 },
  used_setup_tokens: { token_hash: 'secret 9', created_at: 5559 },
  setup_reopenings: { id: 'reopened', created_at: 5560 },
  connected_apps: {
    id: 'secret 10',
    client_id: 'secret 11',
    client_name: 'secret 12',
    redirect_host: 'secret 13',
    scopes: '["secret 14"]',
    refresh_token_hash: 'secret 15',
    connected_at: 5561,
    last_used_at: 5562,
    expires_at: 5563,
    created_at: 5564,
    updated_at: 5565,
  },
  recent_registrations: { id: 'recent', count: 5566, created_at: 5567, updated_at: 5568 },
  idempotency_keys: {
    key: 'secret 16',
    request_hash: 'secret 17',
    response: '"secret 18"',
    expires_at: 5569,
    created_at: 5570,
  },
  // A file on its way in, which is a library that nobody has agreed to yet.
  import_parts: {
    import_id: 'secret 23',
    number: 5578,
    kind: 'secret 24',
    bytes: 5579,
    created_at: 5580,
    content: '"secret 25"',
  },
  scheduled_jobs: {
    name: 'secret 19',
    step_id: 'secret 20',
    started_at: 5571,
    finished_at: 5572,
    position: 'secret 21',
    steps_begun: 5573,
    done: 5574,
    failed: 5575,
    error_code: 'secret 22',
    created_at: 5576,
    updated_at: 5577,
  },
};
/** The database makes these again by itself. */
const madeByTriggers = ['title_search_rows'];
async function insert(rows: Rows) {
  await local.d1.batch(
    Object.entries(rows).map(([table, row]) =>
      local.d1
        .prepare(
          `INSERT INTO ${table} (${Object.keys(row).join(', ')})
          VALUES (${Object.keys(row).map(() => '?')})`,
        )
        .bind(...Object.values(row)),
    ),
  );
}

async function emptySignIn() {
  // Children first. `empty` sees to the others.
  const tables = Object.keys(leftOut).filter((table) => table !== 'sessions');
  await local.d1.batch(
    ['sessions', ...tables].map((table) => local.d1.prepare(`DELETE FROM ${table}`)),
  );
}

// From the schema of this version and not from the database. A deployment runs the tests of the
// version before on the tables of the next, which may have more. `pnpm check:migrations` sees to
// it that the schema has every table and column of its own migrations.
test('every table and column is either exported or left out on purpose', () => {
  const tables = Object.values(schema)
    .filter((table) => is(table, SQLiteTable))
    .map((table) => ({
      name: getTableName(table),
      columns: Object.values(getTableColumns(table)).map(({ name }) => name),
    }))
    .filter(({ name }) => !madeByTriggers.includes(name));
  const known = { ...exported, ...leftOut };
  expect(tables.map(({ name }) => name).toSorted()).toEqual(Object.keys(known).toSorted());

  for (const { name, columns } of tables) {
    expect(Object.keys(known[name] ?? {}).toSorted(), name).toEqual(columns.toSorted());
  }
});

test('the file holds every value of the library, and none of who may get in', async () => {
  await insert({ ...exported, ...leftOut });
  const text = await read('library');
  const csv = await read('viewings');
  await emptySignIn();

  const file: unknown = JSON.parse(text);
  for (const [table, row] of Object.entries(exported)) {
    for (const [column, value] of Object.entries(row)) {
      const path = fields[table]?.[column];
      // A column that is missing here, and not null, is one that nobody decided about.
      expect(path, `${table}.${column}`).not.toBeUndefined();
      if (path) expect([path, at(file, path)]).toEqual([path, inFile(column, value)]);
    }
  }
  expect(csv.split('\r\n')[1]).toBe(
    '"the name","series",1931,138,"1937-08-09","day","yes",9,"the reaction to the viewing",' +
      '"gripping","the place",7,"the reaction to the title","funny","the tag"',
  );

  for (const [column, value] of Object.values(leftOut).flatMap(Object.entries)) {
    for (const file of [text, csv]) {
      expect(file).not.toContain(String(value));
      if (column.endsWith('_at')) expect(file).not.toContain(new Date(value).toISOString());
    }
  }
  expect(text + csv).not.toMatch(/secret|passkey|session|token|challenge/i);
});

test('the records come back through the schemas as they were written', async () => {
  const { library, preferences, seasons, jobs } = createD1Storage(local.d1);
  const { title, stub, viewing, suggestion, tasteRule, creation, edit } = createExamples();
  const series = title({
    kind: 'series',
    name: 'Shōgun “quoted” \\ 🏮',
    alternativeNames: ['שלום', 'second "name"'],
    overview: null,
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
  });
  const watched = [
    viewing(own, '2024-02-29', { seasonNumber: 1, rating: 1, reasons: ['weak_ending'] }),
    viewing(own, null, { seasonNumber: 0, completed: false }),
  ];
  const suggested = suggestion(series, { outcome: 'accepted', outcomeReason: 'Yes' });
  const rules = [tasteRule(), tasteRule({ kind: 'prefer', active: false })];
  const made = creation({
    title: series,
    stub: own,
    viewings: watched,
    suggestions: [suggested],
    tasteRules: rules,
  });
  const { after, change } = edit(own, { rating: 9 });
  await saveAll(library, [made]);
  await saveAll(library, [{ changes: [change] }]);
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
        seasons: [{ number: 1, name: 'One', episodeCount: 8, premieredOn: '2024-02-01' }],
      },
    ],
    job: { ...job, stepId: 'second' },
    seen: 'first',
    now,
  });

  const copy = await readLibrary();

  const sorted = (names: string[]) => names.toSorted();
  expect(copy).toEqual({
    format: 'counterfoil-library',
    version: 4,
    exportedAt: now,
    preferences: { timeZone: 'Pacific/Auckland' },
    titles: [
      {
        ...series,
        genres: sorted(series.genres),
        externalIds: series.externalIds.toReversed(),
        name: 'Shōgun “quoted” \\ 🏮',
        seasons: [
          {
            number: 1,
            name: 'One',
            episodeCount: 8,
            premieredOn: '2024-02-01',
            createdAt: now,
            updatedAt: now,
          },
        ],
        seasonsFrom: {
          provider: 'tvmaze',
          externalId: '12',
          endYear: 2030,
          answeredAt: now,
          createdAt: now,
          updatedAt: now,
        },
      },
    ],
    stubs: [{ ...after, tags: sorted(after.tags) }],
    viewings: watched,
    suggestions: [suggested],
    tasteRules: rules,
    changes: expect.any(Array),
  });
  expect(copy.changes.map(({ entity }) => entity)).toEqual([
    'title',
    'stub',
    'viewing',
    'viewing',
    'suggestion',
    'taste_rule',
    'taste_rule',
    'stub',
  ]);
  expect(copy.changes.at(-1)).toMatchObject({ before: { rating: 10 }, after: { rating: 9 } });
  expect(copy.changes[0]?.writeId).not.toBeNull();
});

test('a library of many rows is the same in parts of any size, and no row is lost', async () => {
  const { library } = createD1Storage(local.d1);
  const { title, stub, viewing, creation } = createExamples();
  const silt = title({ name: 'Silt' });
  const own = stub(silt);
  // More than the rows that are read at once.
  const viewings = Array.from({ length: 1_100 }, (_, index) =>
    viewing(own, null, { reaction: index % 100 === 0 ? 'Ä'.repeat(4_000) : `Reaction ${index}` }),
  );
  await saveAll(library, [creation({ title: silt, stub: own, viewings })]);

  for (const kind of ['library', 'viewings'] as const) {
    const whole = await readParts(kind, 10_000_000);
    const parts = await readParts(kind, 50_000);
    expect(whole).toHaveLength(1);
    expect(parts.length).toBeGreaterThan(5);
    expect(parts.join('')).toBe(whole.join(''));
    // By at most one row, which here is some 8,000 bytes.
    const sizes = parts.map((part) => Buffer.byteLength(part));
    expect(Math.max(...sizes)).toBeLessThan(70_000);
  }
  expect((await readLibrary()).viewings.map(({ id: own }) => own)).toEqual(
    viewings.map(({ id: own }) => own),
  );
  expect((await read('viewings')).split('\r\n')).toHaveLength(1 + 1_100 + 1);
}, 30_000);

test('one part takes far fewer queries than a request may make', async () => {
  const { library } = createD1Storage(local.d1);
  const { title, creation } = createExamples();
  await saveAll(library, [creation({ title: title() })]);
  const watched = watch(local.d1);

  await readParts('library', undefined, watched.d1);

  expect(watched.ran.length).toBeLessThanOrEqual(12);
});

test('each kind of write is noticed, even one that adds no change', async () => {
  const storage = createD1Storage(local.d1);
  let clock = now.getTime();
  const { add, update, rule, undoWrite } = createUseCases({
    ...storage,
    newId: createTestIds(),
    now: () => new Date(clock),
    hash: async (text) => text,
    configuredTimeZone: 'UTC',
  });
  const copy = createD1LibraryCopy(local.d1);
  const marks = [await copy.readMark()];
  const after = async (write: () => Promise<unknown>) => {
    clock += 1;
    await write();
    marks.push(await copy.readMark());
  };

  await after(() => add({ kind: 'series', name: 'Silt', year: 2023, isDifferent: true }));
  const titleId = await local.d1.prepare('SELECT id FROM titles').first<string>('id');
  await after(() => update([{ titleId, status: 'want' }]));
  await after(() => rule({ kind: 'avoid', text: 'no heists' }));
  const writeId = await local.d1
    .prepare('SELECT write_id FROM changes ORDER BY id DESC LIMIT 1')
    .first<string>('write_id');
  await after(() => undoWrite(writeId));
  await after(() => storage.preferences.save({ timeZone: 'Asia/Tokyo' }, new Date(clock)));
  await after(() => storage.preferences.save({ timeZone: 'Asia/Seoul' }, new Date(clock)));
  // As the weekly run writes them, and as it takes them away.
  await after(() =>
    local.d1
      .prepare(
        "INSERT INTO seasons (id, title_id, number, created_at, updated_at) VALUES ('s', ?, 1, 5, 5)",
      )
      .bind(titleId)
      .run(),
  );
  await after(() => local.d1.prepare('UPDATE seasons SET updated_at = 6').run());
  await after(() =>
    local.d1
      .prepare(
        "INSERT INTO season_refreshes (title_id, provider, external_id, created_at, updated_at) VALUES (?, 'tvmaze', '12', 5, 5)",
      )
      .bind(titleId)
      .run(),
  );
  await after(() => local.d1.prepare('UPDATE season_refreshes SET updated_at = 6').run());
  await after(() => local.d1.prepare('DELETE FROM season_refreshes').run());
  await after(() => local.d1.prepare('DELETE FROM seasons').run());

  // Those of the refreshes, and then of the seasons, end where they began.
  expect(marks.at(-2)).toBe(marks.at(-5));
  expect(marks.at(-1)).toBe(marks.at(-7));
  expect(new Set(marks).size).toBe(marks.length - 2);
  expect(await copy.readMark()).toBe(marks.at(-1));
});

import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { type ExportPlace, readExportPart } from '#application/export/read-part.ts';
import { createUseCases } from '#application/in-memory/use-cases.ts';
import { type ExportKind, libraryExportSchema } from '#domain/library-export.ts';
import { createD1LibraryCopy } from '#infrastructure/d1/library-copy.ts';
import { createExamples, saveAll } from '../storage/examples.ts';
import { createD1Storage, createTestIds, openD1Storage } from '../storage/storage-under-test.ts';
import { watch } from '../storage/watched-d1.ts';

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
    created_at: time(110),
    updated_at: time(111),
  },
  stubs: {
    id: id(2),
    title_id: id(1),
    status: 'paused',
    rating: 7,
    reaction: 'the reaction to the title',
    where_watched: 'the place',
    colour: 5,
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

/** Of rows that are written as a name or a list in the record they belong to. */
const columnsLeftOut = [
  'title_external_ids.created_at',
  'genres.id',
  'genres.created_at',
  'genres.updated_at',
  'title_genres.genre_id',
  'title_genres.created_at',
  'seasons.id',
  'tags.id',
  'tags.created_at',
  'tags.updated_at',
  'stub_tags.tag_id',
  'stub_tags.created_at',
  // There is one row, which has no name of its own and nothing but the choice itself.
  'preferences.id',
  'preferences.created_at',
  'preferences.updated_at',
];

/** Who may get in, and what is of no use anywhere else. */
const leftOut: Rows = {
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
/** The migrations that were applied, which `cf` and the tests keep. */
const notOurs = /^(sqlite_|_cf_|d1_)/;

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

test('every table and column is either exported or left out on purpose', async () => {
  const { results: tables } = await local.d1
    .prepare('PRAGMA table_list')
    .all<{ name: string; type: string }>();
  const names = tables
    .filter(({ name, type }) => type === 'table' && !notOurs.test(name))
    .map(({ name }) => name);
  const known = { ...exported, ...leftOut };
  expect(names.toSorted()).toEqual([...Object.keys(known), ...madeByTriggers].toSorted());

  for (const [table, row] of Object.entries(known)) {
    const { results: columns } = await local.d1
      .prepare(`PRAGMA table_info(${table})`)
      .all<{ name: string }>();
    expect(Object.keys(row).toSorted(), table).toEqual(columns.map(({ name }) => name).toSorted());
  }
});

test('the file holds every value of the library, and none of who may get in', async () => {
  await insert({ ...exported, ...leftOut });
  const text = await read('library');
  const csv = await read('viewings');
  await emptySignIn();

  const asWritten = (value: string | number) =>
    typeof value === 'number' && value > 1_000_000 ? new Date(value).toISOString() : value;
  const missing = Object.entries(exported).flatMap(([table, row]) =>
    Object.entries(row)
      // The two that are true or false, and are looked at below.
      .filter(([column]) => !['completed', 'active'].includes(column))
      .filter(([, value]) => !text.includes(String(asWritten(value))))
      .map(([column]) => `${table}.${column}`),
  );
  expect(missing.toSorted()).toEqual(columnsLeftOut.toSorted());
  expect(JSON.parse(text)).toMatchObject({
    viewings: [{ completed: true }],
    tasteRules: [{ active: false }],
  });

  for (const row of Object.values(leftOut)) {
    for (const value of Object.values(row)) {
      const written = String(asWritten(value));
      expect(text).not.toContain(written);
      expect(csv).not.toContain(written);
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
  const own = stub(series, { rating: 10, reaction: 'Line one\n"Line" two', tags: ['b', 'a'] });
  const watched = [
    viewing(own, '2024-02-29', { seasonNumber: 1, rating: 1 }),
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
    version: 1,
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
  await after(() => local.d1.prepare('DELETE FROM seasons').run());

  expect(new Set(marks).size).toBe(marks.length - 1);
  expect(marks.at(-1)).toBe(marks.at(-4));
  expect(await copy.readMark()).toBe(marks.at(-1));
});

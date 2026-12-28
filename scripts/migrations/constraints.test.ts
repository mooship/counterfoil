import type { D1Database } from '@cloudflare/workers-types';
import { getTableConfig } from 'drizzle-orm/sqlite-core';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { actorSchema } from '#domain/change.ts';
import { statusSchema } from '#domain/status.ts';
import { stubColourSchema } from '#domain/stub-colour.ts';
import { suggestionOutcomeSchema } from '#domain/suggestion.ts';
import { tasteRuleKindSchema } from '#domain/taste-rule.ts';
import { titleKindSchema } from '#domain/title.ts';
import { datePrecisionSchema } from '#domain/viewing-date.ts';
import { changes } from '#infrastructure/d1/schema.ts';
import { openLocalDatabases } from '../local-d1.ts';
import { readMigrations } from './history.ts';

let d1: D1Database;
let close: () => Promise<void>;

beforeAll(async () => {
  const local = await openLocalDatabases(['LIBRARY']);
  close = local.close;
  d1 = local.databases.LIBRARY.d1;
  await local.databases.LIBRARY.migrate(readMigrations('migrations'));
}, 30_000);

afterAll(() => close());

type Row = Record<string, string | number | null>;

let lastId = 0;
function newId(): string {
  lastId += 1;
  return `id-${lastId}`;
}

async function insert(table: string, row: Row): Promise<string> {
  const id = newId();
  const all: Row = { id, created_at: 1, ...(table !== 'changes' && { updated_at: 1 }), ...row };
  const names = Object.keys(all);
  await d1
    .prepare(`INSERT INTO ${table} (${names}) VALUES (${names.map(() => '?')})`)
    .bind(...Object.values(all))
    .run();
  return id;
}

const insertTitle = (row: Row = {}) =>
  insert('titles', { kind: 'film', name: 'Example', source: 'manual', ...row });
const insertStub = async (row: Row = {}) =>
  insert('stubs', { title_id: await insertTitle(), status: 'watched', ...row });
const insertViewing = async ({ watched_on = null, ...row }: Row = {}) =>
  insert('viewings', {
    stub_id: await insertStub(),
    watched_on,
    date_precision: watched_on ? 'day' : 'unknown',
    completed: 1,
    ...row,
  });
const insertSeason = async (row: Row = {}) =>
  insert('seasons', { title_id: await insertTitle({ kind: 'series' }), number: 1, ...row });
const insertSuggestion = async (row: Row = {}) =>
  insert('suggestions', { title_id: await insertTitle(), reason: 'Example', ...row });
const insertTasteRule = (row: Row = {}) =>
  insert('taste_rules', { kind: 'avoid', text: 'Example', ...row });
const insertChange = (row: Row = {}) =>
  insert('changes', {
    actor: 'owner',
    operation: 'create',
    entity: 'stub',
    entity_id: 'x',
    ...row,
  });

const inserts = {
  title: insertTitle,
  stub: insertStub,
  viewing: insertViewing,
  season: insertSeason,
  suggestion: insertSuggestion,
  'taste rule': insertTasteRule,
  change: insertChange,
};

test('foreign keys are on', async () => {
  await expect(insertStub({ title_id: 'missing' })).rejects.toThrow('FOREIGN KEY');
  await expect(insertViewing({ stub_id: 'missing' })).rejects.toThrow('FOREIGN KEY');
});

test('accepts every value the domain allows', async () => {
  for (const kind of titleKindSchema.options) await insertTitle({ kind });
  for (const status of statusSchema.options) await insertStub({ status });
  for (const colour of [...stubColourSchema.values, null]) await insertStub({ colour });
  for (const rating of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, null]) {
    await insertStub({ rating });
    await insertViewing({ rating });
  }
  for (const date_precision of datePrecisionSchema.options) {
    const watched_on = date_precision === 'unknown' ? null : '2024-02-29';
    await insertViewing({ watched_on, date_precision });
  }
  for (const outcome of suggestionOutcomeSchema.options) await insertSuggestion({ outcome });
  for (const kind of tasteRuleKindSchema.options) await insertTasteRule({ kind });
  for (const actor of actorSchema.options) await insertChange({ actor });
});

test.for([
  ['title', { kind: 'play' }],
  ['title', { alternative_names: 'not JSON' }],
  ['title', { alternative_names: '{}' }],
  ['stub', { status: 'finished' }],
  ['stub', { rating: 0 }],
  ['stub', { rating: 11 }],
  ['stub', { rating: 7.5 }],
  ['stub', { rating: 'good' }],
  ['stub', { colour: 0 }],
  ['stub', { colour: 7 }],
  ['stub', { version: 0 }],
  ['viewing', { rating: 0 }],
  ['viewing', { rating: 11 }],
  ['viewing', { rating: 7.5 }],
  ['viewing', { completed: 2 }],
  ['viewing', { watched_on: '2024-02-30' }],
  ['viewing', { watched_on: '2024-02' }],
  ['viewing', { watched_on: '2024-02-01', date_precision: 'week' }],
  ['viewing', { watched_on: '2024-02-01', date_precision: 'unknown' }],
  ['viewing', { watched_on: null, date_precision: 'day' }],
  ['season', { number: -1 }],
  ['season', { number: 'one' }],
  ['season', { premiered_on: 'soon' }],
  ['suggestion', { outcome: 'maybe' }],
  ['taste rule', { kind: 'love' }],
  ['taste rule', { active: 2 }],
  ['change', { actor: 'stranger' }],
  ['change', { before: 'not JSON' }],
  ['change', { after: 'not JSON' }],
] as [keyof typeof inserts, Row][])('rejects a %s with %o', async ([what, row]) => {
  await expect(inserts[what](row)).rejects.toThrow('CHECK constraint failed');
});

test('a title has at most one stub', async () => {
  const title_id = await insertTitle();
  await insertStub({ title_id });

  await expect(insertStub({ title_id })).rejects.toThrow('UNIQUE');
});

test('a title has each season once, and season 0 for specials', async () => {
  const title_id = await insertTitle({ kind: 'series' });
  await insertSeason({ title_id, number: 0 });
  await insertSeason({ title_id, number: 1 });
  await insertSeason({ number: 1 });

  await expect(insertSeason({ title_id, number: 1 })).rejects.toThrow('UNIQUE');
});

test('an external ID belongs to one title', async () => {
  const link = async (provider: string, externalId: string) =>
    d1
      .prepare('INSERT INTO title_external_ids VALUES (?, ?, ?, 1)')
      .bind(await insertTitle(), provider, externalId)
      .run();
  await link('one', 'x');
  await link('two', 'x');

  await expect(link('one', 'x')).rejects.toThrow('UNIQUE');
});

test.for(['genres', 'tags'])('%s have different names', async (table) => {
  await insert(table, { name: 'Example' });

  await expect(insert(table, { name: 'Example' })).rejects.toThrow('UNIQUE');
});

test('a viewing has a season number for a series, and none for a film', async () => {
  const film = await insertStub();
  const series = await insertStub({ title_id: await insertTitle({ kind: 'series' }) });
  const ofFilm = await insertViewing({ stub_id: film });
  const ofSeries = await insertViewing({ stub_id: series, season_number: 1 });

  const message = 'a series viewing needs a season number';
  await expect(insertViewing({ stub_id: film, season_number: 1 })).rejects.toThrow(message);
  await expect(insertViewing({ stub_id: series })).rejects.toThrow(message);
  const setSeason = (season: number | null, id: string) =>
    d1.prepare('UPDATE viewings SET season_number = ? WHERE id = ?').bind(season, id).run();
  await expect(setSeason(1, ofFilm)).rejects.toThrow(message);
  await expect(setSeason(null, ofSeries)).rejects.toThrow(message);
  await setSeason(2, ofSeries);
});

test('a title or stub cannot change kind under its viewings', async () => {
  const film = await insertTitle();
  const series = await insertTitle({ kind: 'series' });
  const stub = await insertStub({ title_id: film });
  const run = (sql: string, ...values: string[]) =>
    d1
      .prepare(sql)
      .bind(...values)
      .run();
  const setKind = (kind: string) => run('UPDATE titles SET kind = ? WHERE id = ?', kind, film);
  const moveTo = (title: string) => run('UPDATE stubs SET title_id = ? WHERE id = ?', title, stub);

  await setKind('series');
  await setKind('film');
  await moveTo(series);
  await moveTo(film);
  await insertViewing({ stub_id: stub });

  const message = 'a series viewing needs a season number';
  await expect(setKind('series')).rejects.toThrow(message);
  await expect(moveTo(series)).rejects.toThrow(message);
  await expect(
    run(
      "INSERT OR REPLACE INTO titles (id, kind, name, source, created_at, updated_at) VALUES (?, 'series', 'a', 'b', 1, 1)",
      film,
    ),
  ).rejects.toThrow(message);
  await expect(
    run(
      "INSERT OR REPLACE INTO stubs (id, title_id, status, created_at, updated_at) VALUES (?, ?, 'want', 1, 1)",
      stub,
      series,
    ),
  ).rejects.toThrow('cannot move by being replaced');
  await moveTo(await insertTitle());
});

test('a viewing written before its stub still needs the right season', async () => {
  const series = await insertTitle({ kind: 'series' });
  const stub = newId();

  await expect(
    d1.batch([
      d1.prepare('PRAGMA defer_foreign_keys = ON'),
      d1
        .prepare(
          "INSERT INTO viewings (id, stub_id, date_precision, completed, created_at, updated_at) VALUES (?, ?, 'unknown', 1, 1, 1)",
        )
        .bind(newId(), stub),
      d1
        .prepare(
          "INSERT INTO stubs (id, title_id, status, created_at, updated_at) VALUES (?, ?, 'want', 1, 1)",
        )
        .bind(stub, series),
    ]),
  ).rejects.toThrow('a series viewing needs a season number');
});

test('nothing that other rows depend on can be deleted', async () => {
  const title_id = await insertTitle();
  const stub_id = await insertStub({ title_id });
  await insertViewing({ stub_id });

  for (const [table, id] of [
    ['titles', title_id],
    ['stubs', stub_id],
  ]) {
    await expect(d1.prepare(`DELETE FROM ${table} WHERE id = ?`).bind(id).run()).rejects.toThrow(
      'FOREIGN KEY',
    );
  }
});

const columnsOfChanges = getTableConfig(changes).columns.map(({ name }) => name);

test.for(columnsOfChanges.filter((name) => name !== 'undone_at'))(
  'the %s of a change is permanent',
  async (column) => {
    const id = await insertChange();

    await expect(
      d1.prepare(`UPDATE changes SET "${column}" = "${column}" WHERE id = ?`).bind(id).run(),
    ).rejects.toThrow('append-only');
  },
);

test('a change can be marked as undone, and never removed or replaced', async () => {
  const id = await insertChange();
  await d1.prepare('UPDATE changes SET undone_at = 5 WHERE id = ?').bind(id).run();

  await expect(d1.prepare('DELETE FROM changes WHERE id = ?').bind(id).run()).rejects.toThrow(
    'append-only',
  );
  await expect(
    d1
      .prepare(
        "INSERT OR REPLACE INTO changes (id, actor, operation, entity, entity_id, created_at) VALUES (?, 'owner', 'a', 'b', 'c', 1)",
      )
      .bind(id)
      .run(),
  ).rejects.toThrow('append-only');
  const row = await d1.prepare('SELECT operation, undone_at FROM changes WHERE id = ?').bind(id);
  expect(await row.first()).toEqual({ operation: 'create', undone_at: 5 });
});

test('every foreign key has an index', async () => {
  const { results } = await d1
    .prepare(
      `SELECT tables.name || '.' || keys."from" AS key FROM pragma_table_list AS tables
       JOIN pragma_foreign_key_list(tables.name) AS keys
       WHERE NOT EXISTS (
         SELECT 1 FROM pragma_index_list(tables.name) AS list
         JOIN pragma_index_info(list.name) AS columns
         WHERE columns.seqno = 0 AND columns.name = keys."from"
       )`,
    )
    .all();

  expect(results).toEqual([]);
});

test('no foreign key cascades, so that rebuilding a table cannot delete its children', async () => {
  const { results } = await d1
    .prepare(
      `SELECT DISTINCT keys.on_delete, keys.on_update FROM pragma_table_list AS tables
       JOIN pragma_foreign_key_list(tables.name) AS keys`,
    )
    .all();

  expect(results).toEqual([{ on_delete: 'NO ACTION', on_update: 'NO ACTION' }]);
});

test('deleting a title takes what a catalogue said of it along, and of no other title', async () => {
  const [gone, kept] = [
    await insertTitle({ kind: 'series' }),
    await insertTitle({ kind: 'series' }),
  ];
  for (const title_id of [gone, kept]) {
    await insertSeason({ title_id });
    await d1
      .prepare(
        `INSERT INTO season_refreshes (title_id, provider, external_id, created_at, updated_at)
        VALUES (?, 'example', ?, 1, 1)`,
      )
      .bind(title_id, title_id)
      .run();
  }

  // As the version before seasons were stored deletes a title, which it must still be able to do.
  await d1
    .prepare(
      `DELETE FROM titles WHERE id IN (
        SELECT item.value ->> 'id' FROM json_each(?) AS item WHERE item.value ->> 'after' IS NULL
      )`,
    )
    .bind(JSON.stringify([{ id: gone, after: null }]))
    .run();

  for (const table of ['seasons', 'season_refreshes']) {
    const { results } = await d1
      .prepare(`SELECT title_id FROM ${table} WHERE title_id IN (?, ?)`)
      .bind(gone, kept)
      .all();
    expect(results).toEqual([{ title_id: kept }]);
  }
});

test('a change cannot be removed through its row number', async () => {
  const id = await insertChange();
  const other = await insertChange();
  const attempts = [
    `INSERT OR REPLACE INTO changes (rowid, id, actor, operation, entity, entity_id, created_at)
     SELECT rowid, 'another', 'owner', 'a', 'b', 'c', 1 FROM changes WHERE id = '${id}'`,
    `UPDATE OR REPLACE changes SET rowid = (SELECT rowid FROM changes WHERE id = '${id}') WHERE id = '${other}'`,
  ];

  for (const sql of attempts) await expect(d1.prepare(sql).run()).rejects.toThrow('rowid');
  const kept = d1.prepare('SELECT count(*) AS n FROM changes WHERE id IN (?, ?)').bind(id, other);
  expect(await kept.first('n')).toBe(2);
});

const insertPasskey = (row: Row = {}) =>
  insert('passkeys', {
    name: 'Example',
    credential_id: newId(),
    public_key: 'key',
    counter: 0,
    transports: '[]',
    ...row,
  });

test('a passkey, a session token, a used challenge and a used setup token are each there once', async () => {
  const passkey = await insertPasskey({ credential_id: 'same' });
  await insertPasskey();
  await expect(insertPasskey({ credential_id: 'same' })).rejects.toThrow('UNIQUE');

  const session = { passkey_id: passkey, token_hash: 'same', expires_at: 2 };
  await insert('sessions', session);
  await expect(insert('sessions', session)).rejects.toThrow('UNIQUE');

  for (const sql of [
    "INSERT INTO used_challenges VALUES ('same', 2, 1)",
    "INSERT INTO used_setup_tokens VALUES ('same', 1)",
  ]) {
    await d1.prepare(sql).run();
    await expect(d1.prepare(sql).run()).rejects.toThrow('UNIQUE');
  }
});

test('a passkey counts in whole numbers, and is not deleted under its sessions', async () => {
  await expect(insertPasskey({ counter: -1 })).rejects.toThrow('passkeys_counter');
  await expect(insertPasskey({ counter: 1.5 })).rejects.toThrow('passkeys_counter');
  await expect(insertPasskey({ transports: 'usb' })).rejects.toThrow('passkeys_transports');

  const passkey = await insertPasskey();
  await insert('sessions', { passkey_id: passkey, token_hash: 'other', expires_at: 2 });
  await expect(d1.prepare('DELETE FROM passkeys WHERE id = ?').bind(passkey).run()).rejects.toThrow(
    'FOREIGN KEY',
  );
});

test('setup is reopened by one row, with a time that is a number', async () => {
  const reopen = (id: string, time: number | string) =>
    d1.prepare('INSERT INTO setup_reopenings VALUES (?, ?)').bind(id, time).run();

  await expect(reopen('other', 1)).rejects.toThrow('setup_reopenings_id');
  await expect(reopen('reopened', '2026-12-24')).rejects.toThrow('setup_reopenings_created_at');
  await reopen('reopened', 1);
});

test('a connected app has a list of scopes and times that are numbers', async () => {
  const app = {
    client_id: 'client',
    client_name: 'Example',
    redirect_host: 'app.example',
    scopes: '["library:read"]',
    expires_at: 2,
  };
  await insert('connected_apps', app);

  for (const wrong of [{ scopes: 'library:read' }, { scopes: '{}' }, { expires_at: 'never' }]) {
    await expect(insert('connected_apps', { ...app, ...wrong })).rejects.toThrow('CHECK');
  }
});

test('registrations are counted in one row', async () => {
  const count = (id: string) =>
    d1.prepare('INSERT INTO recent_registrations VALUES (?, 1, 1, 1)').bind(id).run();
  await count('recent');

  await expect(count('another')).rejects.toThrow('CHECK');
});

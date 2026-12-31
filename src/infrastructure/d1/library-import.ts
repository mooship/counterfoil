import { getTableColumns, getTableName } from 'drizzle-orm';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import type { ImportAbout, LibraryImport, Survey } from '#application/ports/library-import.ts';
import type { NewId } from '#application/ports/new-id.ts';
import { recordIdOf } from '#domain/change.ts';
import { type ExportList, exportLists, MAX_IMPORT_BYTES } from '#domain/export-file.ts';
import type { ImportPart } from '#domain/library-import.ts';
import { emptiedSince } from './library-deletion.ts';
import { withSafeErrors } from './safe-errors.ts';
import {
  changes,
  seasonRefreshes,
  seasons,
  stubs,
  suggestions,
  tasteRules,
  titles,
  viewings,
} from './schema.ts';

/*
 * The Worker checks each part and keeps it as rows of the tables they are for. SQLite then
 * does all that needs the whole file, as the Worker has no time to (SPEC.md 17.1). Every name
 * and every piece of SQL here is fixed, and all values are bound.
 */

type Row = Record<string, unknown>;

/** A record as the columns of its table. JSON stays what it is, and is not text within text. */
function rowOf(table: SQLiteTable, record: Readonly<Row>): Row {
  return Object.fromEntries(
    Object.entries(getTableColumns(table)).map(([key, column]) => {
      const value = record[key] ?? null;
      const isPlain = value === null || column.dataType === 'json';
      return [column.name, isPlain ? value : column.mapToDriverValue(value)];
    }),
  );
}

function rowsOf(part: ImportPart, newId: NewId): Row[] {
  const named = (names: readonly string[]) => names.map((name) => ({ id: newId(), name }));
  switch (part.list) {
    case 'titles':
      return part.records.map((title) => ({
        ...rowOf(titles, title),
        genres: named(title.genres),
        links: title.externalIds,
        seasons: title.seasons.map((season) =>
          rowOf(seasons, { ...season, id: newId(), titleId: title.id }),
        ),
        // A list too, as SQLite would find one empty row in a null.
        refresh: title.seasonsFrom
          ? [rowOf(seasonRefreshes, { ...title.seasonsFrom, titleId: title.id })]
          : [],
      }));
    case 'stubs':
      return part.records.map((stub) => ({ ...rowOf(stubs, stub), tags: named(stub.tags) }));
    case 'viewings':
      return part.records.map((viewing) => rowOf(viewings, viewing));
    case 'suggestions':
      return part.records.map((suggestion) => rowOf(suggestions, suggestion));
    case 'tasteRules':
      return part.records.map((rule) => rowOf(tasteRules, rule));
    case 'changes':
      return part.records.map((change) =>
        rowOf(changes, { ...change, entityId: recordIdOf(change) }),
      );
  }
}

const isEmpty = `NOT EXISTS (SELECT 1 FROM titles) AND NOT EXISTS (SELECT 1 FROM taste_rules)
  AND NOT EXISTS (SELECT 1 FROM changes)`;

/** The rows kept for a list, and what hangs on each if `inside` names it. Always from the same import. */
const kept = (list: ExportList, inside?: string) => `import_parts AS part
  CROSS JOIN json_each(part.content) AS item
  ${inside ? `CROSS JOIN json_each(item.value, '$.${inside}') AS own` : ''}
  WHERE part.import_id = ?1 AND part.kind = '${list}'`;

/**
 * Each finds records that no library could have together. The database would refuse most of them
 * later, but only by failing, which would say nothing that helps.
 */
const FAULTS = `
  WITH
    title AS MATERIALIZED (
      SELECT item.value ->> 'id' AS id, item.value ->> 'kind' AS kind FROM ${kept('titles')}
    ),
    stub AS MATERIALIZED (
      SELECT item.value ->> 'id' AS id, item.value ->> 'title_id' AS title_id FROM ${kept('stubs')}
    ),
    viewing AS MATERIALIZED (
      SELECT item.value ->> 'stub_id' AS stub_id, item.value ->> 'season_number' AS season_number
      FROM ${kept('viewings')}
    ),
    given AS MATERIALIZED (
      SELECT part.kind, item.value ->> 'id' AS id FROM import_parts AS part
      CROSS JOIN json_each(part.content) AS item
      WHERE part.import_id = ?1 AND part.number > 0
    )
  SELECT
    (SELECT count(*) - count(DISTINCT kind || id) FROM given)
    + (SELECT count(*) FROM given WHERE id > ?2)
    + (SELECT count(*) - count(DISTINCT title_id) FROM stub)
    + (SELECT count(*) FROM stub WHERE title_id NOT IN (SELECT id FROM title))
    + (SELECT count(*) FROM ${kept('suggestions')}
        AND item.value ->> 'title_id' NOT IN (SELECT id FROM title))
    + (SELECT count(*) FROM viewing WHERE stub_id NOT IN (SELECT id FROM stub))
    + (SELECT count(*) FROM viewing JOIN stub ON stub.id = viewing.stub_id
        JOIN title ON title.id = stub.title_id
        WHERE (viewing.season_number IS NULL) <> (title.kind = 'film'))
    + (SELECT count(*) - count(DISTINCT json_array(own.value ->> 'provider', own.value ->> 'externalId'))
        FROM ${kept('titles', 'links')})
    + (SELECT count(*) - count(DISTINCT json_array(own.value ->> 'title_id', own.value ->> 'number'))
        FROM ${kept('titles', 'seasons')})
    AS faults`;

const carriedBy = (list: ExportList, inside: string) =>
  `(SELECT count(*) FROM ${kept(list, inside)})`;

const CARRIED = `SELECT
  ${carriedBy('titles', 'genres')} AS genres, ${carriedBy('titles', 'links')} AS externalIds,
  ${carriedBy('titles', 'seasons')} AS seasons, ${carriedBy('titles', 'refresh')} AS seasonsFrom,
  ${carriedBy('stubs', 'tags')} AS tags,
  (SELECT count(*) FROM ${kept('tasteRules')} AND item.value ->> 'active') AS activeRules`;

type Counts = Record<string, number>;

/**
 * How many rows a database counts as written: one for the row, and one for each index that has
 * it. A title is in the search too. A test holds these against what the database says.
 */
const rowsWritten = (held: Survey['held'], carried: Counts) => {
  const { genres = 0, externalIds = 0, seasons = 0, seasonsFrom = 0, tags = 0 } = carried;
  return (
    held.titles * 5 +
    genres * 3 +
    externalIds * 3 +
    seasons * 3 +
    seasonsFrom * 2 +
    held.stubs * 6 +
    tags * 3 +
    held.viewings * 4 +
    held.suggestions * 4 +
    held.tasteRules * 3 +
    held.changes * 3
  );
};

const columnsOf = (table: SQLiteTable) =>
  Object.values(getTableColumns(table)).map(({ name }) => name);

const isMoving =
  "EXISTS (SELECT 1 FROM import_parts WHERE import_id = ?1 AND number = 0 AND kind = 'moving')";

/** Fills a table from what was kept for it. */
const fill = (table: SQLiteTable, list: ExportList, inside?: string) => `
  INSERT INTO ${getTableName(table)} (${columnsOf(table)})
  SELECT ${columnsOf(table).map((name) => {
    const value = `${inside ? 'own' : 'item'}.value ->> '${name}'`;
    // Parts that an earlier version kept have no reasons, or no local dates of seasons.
    const isList = name === 'reasons' || name === 'local_season_dates';
    return isList ? `coalesce(${value}, '[]')` : value;
  })}
  FROM ${kept(list, inside)} AND ${isMoving}`;

const name = (table: 'genres' | 'tags', list: ExportList) => `
  INSERT INTO ${table} (id, name, created_at, updated_at)
  SELECT own.value ->> 'id', own.value ->> 'name', item.value ->> 'created_at',
    item.value ->> 'created_at'
  FROM ${kept(list, table)} AND ${isMoving}
  ON CONFLICT (name) DO NOTHING`;

const link = (links: string, table: 'genres' | 'tags', list: ExportList) => `
  INSERT INTO ${links}
  SELECT item.value ->> 'id', (SELECT id FROM ${table} WHERE name = own.value ->> 'name'),
    item.value ->> 'created_at'
  FROM ${kept(list, table)} AND ${isMoving}`;

/**
 * One transaction. What hangs on a title comes before it, with the foreign keys looked at only
 * at the end: the triggers of the search then find no title to bring up to date, and each title
 * is put into the index once, with all it has. The other way round it was written again for each
 * viewing and tag, and the free plan counts what is written.
 */
const MOVE = [
  name('tags', 'stubs'),
  name('genres', 'titles'),
  fill(changes, 'changes'),
  fill(tasteRules, 'tasteRules'),
  fill(suggestions, 'suggestions'),
  fill(viewings, 'viewings'),
  link('stub_tags', 'tags', 'stubs'),
  fill(stubs, 'stubs'),
  link('title_genres', 'genres', 'titles'),
  `INSERT INTO title_external_ids (title_id, provider, external_id, created_at)
    SELECT item.value ->> 'id', own.value ->> 'provider', own.value ->> 'externalId',
      item.value ->> 'created_at'
    FROM ${kept('titles', 'links')} AND ${isMoving}`,
  fill(seasons, 'titles', 'seasons'),
  fill(seasonRefreshes, 'titles', 'refresh'),
  fill(titles, 'titles'),
];

export function createD1LibraryImport(d1: D1Database, newId: NewId): LibraryImport {
  /** Whether a statement finds or returns a row. */
  const finds = async (sql: string, ...values: unknown[]) => {
    const { results } = await d1
      .prepare(sql)
      .bind(...values)
      .all();
    return results.length > 0;
  };

  return withSafeErrors<LibraryImport>({
    async isLibraryEmpty() {
      return finds(`SELECT 1 WHERE ${isEmpty}`);
    },

    async find() {
      const { results } = await d1
        .prepare('SELECT import_id AS id, kind FROM import_parts WHERE number = 0')
        .all<{ id: string; kind: string }>();
      return {
        waiting: results.find(({ kind }) => kind !== 'done')?.id ?? null,
        finished: results.find(({ kind }) => kind === 'done')?.id ?? null,
      };
    },

    async start(id, about, now) {
      const content = JSON.stringify(about);
      // Nothing of either, if the library was deleted at or after `now`.
      const stillThere = `NOT EXISTS (${emptiedSince})`;
      await d1.batch([
        d1.prepare(`DELETE FROM import_parts WHERE ${stillThere}`).bind(now.getTime()),
        d1
          .prepare(`INSERT INTO import_parts SELECT ?, 0, 'open', ?, ?, ? WHERE ${stillThere}`)
          .bind(id, content.length, now.getTime(), content, now.getTime()),
      ]);
    },

    async addPart(part, now) {
      const content = JSON.stringify(rowsOf(part, newId));
      const bytes = new TextEncoder().encode(content).length;
      const added = await finds(
        `INSERT INTO import_parts (import_id, number, kind, bytes, created_at, content)
        SELECT ?1, ?2, ?3, ?4, ?5, ?6
        WHERE EXISTS (
          SELECT 1 FROM import_parts WHERE import_id = ?1 AND number = 0 AND kind = 'open'
        ) AND ?4 + (SELECT sum(bytes) FROM import_parts WHERE number <> ?2) <= ?7
        ON CONFLICT (import_id, number) DO UPDATE
        SET kind = excluded.kind, bytes = excluded.bytes, content = excluded.content
        RETURNING number`,
        part.id,
        part.number,
        part.list,
        bytes,
        now.getTime(),
        content,
        MAX_IMPORT_BYTES,
      );
      if (added) return 'added';
      const open = await finds(
        "SELECT 1 FROM import_parts WHERE import_id = ? AND number = 0 AND kind = 'open'",
        part.id,
      );
      return open ? 'full' : 'gone';
    },

    async close(id) {
      return finds(
        `UPDATE import_parts SET kind = 'closed'
        WHERE import_id = ? AND number = 0 AND kind <> 'done' RETURNING number`,
        id,
      );
    },

    async survey(id, latestId) {
      const [about, held, carried, wrong] = await d1.batch<Row>([
        d1
          .prepare(
            "SELECT content FROM import_parts WHERE import_id = ? AND number = 0 AND kind = 'closed'",
          )
          .bind(id),
        d1
          .prepare(
            `SELECT kind, sum(json_array_length(content)) AS held FROM import_parts
            WHERE import_id = ? AND number > 0 GROUP BY kind`,
          )
          .bind(id),
        d1.prepare(CARRIED).bind(id),
        d1.prepare(FAULTS).bind(id, latestId),
      ]);
      const content = about?.results[0]?.['content'];
      if (typeof content !== 'string') return null;
      const { activeRules = 0, ...inside } = (carried?.results[0] ?? {}) as Counts;
      const counted = new Map(
        (held?.results ?? []).map((row) => [row['kind'], Number(row['held'])]),
      );
      const all = Object.fromEntries(
        exportLists.map((list) => [list, counted.get(list) ?? 0]),
      ) as Survey['held'];
      const known = JSON.parse(content) as ImportAbout & { exportedAt: string };
      return {
        about: { ...known, exportedAt: new Date(known.exportedAt) },
        held: all,
        rowsToWrite: rowsWritten(all, inside),
        activeRules,
        faults: Number(wrong?.results[0]?.['faults']),
      };
    },

    async approve(id) {
      return finds(
        `UPDATE import_parts SET kind = 'checked'
        WHERE import_id = ? AND number = 0 AND kind = 'closed' RETURNING number`,
        id,
      );
    },

    async move(id, now) {
      const [, claimed] = await d1.batch([
        d1.prepare('PRAGMA defer_foreign_keys = on'),
        // Nothing in a batch can branch, so this decides, and every other step asks whether it did.
        d1
          .prepare(
            `UPDATE import_parts SET kind = 'moving'
            WHERE import_id = ? AND number = 0 AND kind = 'checked' AND ${isEmpty}
            RETURNING number`,
          )
          .bind(id),
        ...MOVE.map((sql) => d1.prepare(sql).bind(id)),
        d1
          .prepare(
            `INSERT INTO preferences (id, time_zone, created_at, updated_at)
            SELECT 'owner', content ->> '$.preferences.timeZone', ?2, ?2 FROM import_parts
            WHERE import_id = ?1 AND number = 0 AND kind = 'moving'
              AND content ->> '$.preferences.timeZone' IS NOT NULL
            ON CONFLICT (id) DO UPDATE
            SET time_zone = excluded.time_zone, updated_at = excluded.updated_at`,
          )
          .bind(id, now.getTime()),
        d1
          .prepare(`DELETE FROM import_parts WHERE import_id = ?1 AND number > 0 AND ${isMoving}`)
          .bind(id),
        // That it is done stays for a day from now, for an app that lost the answer. Nothing of
        // the file does.
        d1
          .prepare(
            `UPDATE import_parts SET kind = 'done', bytes = 2, content = '{}', created_at = ?2
            WHERE import_id = ?1 AND number = 0 AND kind = 'moving'`,
          )
          .bind(id, now.getTime()),
      ]);
      return claimed?.results.length === 1;
    },

    async forget(id) {
      await d1
        .prepare(
          `DELETE FROM import_parts WHERE import_id = ?1 AND NOT EXISTS (
            SELECT 1 FROM import_parts WHERE import_id = ?1 AND number = 0 AND kind = 'done'
          )`,
        )
        .bind(id)
        .run();
    },

    async forgetOld(before) {
      await d1
        .prepare(
          `DELETE FROM import_parts WHERE import_id IN (
            SELECT import_id FROM import_parts WHERE number = 0 AND created_at < ?
          )`,
        )
        .bind(before.getTime())
        .run();
    },
  });
}

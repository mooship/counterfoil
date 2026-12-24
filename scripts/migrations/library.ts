import type { D1Database } from '@cloudflare/workers-types';
import type { DestructiveSql } from './destructive-sql.ts';
import { statementsIn } from './sql.ts';

type Row = Record<string, unknown>;

/** Every row of every table, by table name. */
export type Library = ReadonlyMap<string, Row[]>;

export async function applySql(d1: D1Database, sql: string): Promise<void> {
  const statements = statementsIn(sql).map(({ text }) => d1.prepare(text));
  if (statements.length > 0) await d1.batch(statements);
}

/** The ordinary tables. The search index, which is a virtual table, and D1's own are left out. */
export async function tablesIn(d1: D1Database): Promise<string[]> {
  const { results } = await d1
    .prepare(
      `SELECT name FROM pragma_table_list
       WHERE schema = 'main' AND type = 'table'
         AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\'
         AND name <> 'd1_migrations'
       ORDER BY name`,
    )
    .all<{ name: string }>();
  return results.map(({ name }) => name);
}

export async function readLibrary(d1: D1Database): Promise<Library> {
  const library = new Map<string, Row[]>();
  for (const table of await tablesIn(d1)) {
    const { results } = await d1.prepare(`SELECT * FROM "${table}"`).all<Row>();
    library.set(table, results);
  }
  return library;
}

/**
 * Rows may be dropped, deleted or rewritten only by a migration that says so.
 * Whether it should is for the review that destructive SQL gets.
 */
export function lossProblems(
  before: Library,
  after: Library,
  kinds: ReadonlySet<DestructiveSql['kind']>,
): string[] {
  const problems: string[] = [];
  for (const [table, rows] of before) {
    const remaining = after.get(table);
    if (!remaining) {
      if (!kinds.has('drop table')) problems.push(`The table ${table} is gone.`);
      continue;
    }
    if (kinds.has('delete')) continue;
    if (remaining.length < rows.length) {
      problems.push(`${table} had ${rows.length} rows and now has ${remaining.length}.`);
      continue;
    }
    if (kinds.has('update')) continue;

    const columns = Object.keys(rows[0] ?? {}).filter((name) => name in (remaining[0] ?? {}));
    const valuesOf = (row: Row) => JSON.stringify(columns.map((name) => row[name]));
    const kept = new Set(remaining.map(valuesOf));
    if (!rows.every((row) => kept.has(valuesOf(row)))) {
      problems.push(`Some rows of ${table} have changed.`);
    }
  }
  return problems;
}

export async function foreignKeyProblems(d1: D1Database): Promise<string[]> {
  const { results } = await d1
    .prepare('PRAGMA foreign_key_check')
    .all<{ table: string; parent: string }>();
  return results.map(
    ({ table, parent }) => `A row of ${table} points to a missing row of ${parent}.`,
  );
}

async function titlesIndexedWrongly(d1: D1Database): Promise<number> {
  const columns = ['names', 'alternative_names', 'reactions', 'tags'];
  const differs = columns.map((name) => `title_search.${name} IS NOT title_search_text.${name}`);
  const wrong = await d1
    .prepare(
      `SELECT count(*) AS total FROM titles
       LEFT JOIN title_search_rows ON title_search_rows.title_id = titles.id
       LEFT JOIN title_search_text ON title_search_text.row_number = title_search_rows.row_number
       LEFT JOIN title_search ON title_search.rowid = title_search_rows.row_number
       WHERE title_search.rowid IS NULL OR ${differs.join(' OR ')}`,
    )
    .first<number>('total');
  return wrong ?? 0;
}

/** Changes what it is given, to see that the index follows. */
export async function searchProblems(d1: D1Database): Promise<string[]> {
  if (await titlesIndexedWrongly(d1)) {
    return ['The search index does not hold what title_search_text says it should.'];
  }

  for (const [table, column] of [
    ['titles', 'name'],
    ['stubs', 'reaction'],
    ['viewings', 'reaction'],
    ['tags', 'name'],
  ]) {
    await d1.prepare(`UPDATE ${table} SET ${column} = 'Changed ' || id`).run();
    if (await titlesIndexedWrongly(d1)) {
      return [`The search index no longer follows ${table}. Create its triggers again.`];
    }
  }
  return [];
}

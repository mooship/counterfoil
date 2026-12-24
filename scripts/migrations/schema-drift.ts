import { isDeepStrictEqual } from 'node:util';
import type { D1Database } from '@cloudflare/workers-types';
import { generateSQLiteDrizzleJson, generateSQLiteMigration } from 'drizzle-kit/api';
import { tablesIn } from './library.ts';
import { keyword, statementsIn } from './sql.ts';

/** The SQL that would make a Drizzle schema from nothing. */
export async function sqlForSchema(schema: Record<string, unknown>): Promise<string> {
  const nothing = await generateSQLiteDrizzleJson({});
  const everything = await generateSQLiteDrizzleJson(schema);
  return (await generateSQLiteMigration(nothing, everything)).join('\n');
}

/** SQLite lists everything about a table but its checks, which are only in its SQL. */
function checksIn(createTable: string): string[] {
  const checks: string[] = [];
  for (const { tokens } of statementsIn(createTable)) {
    for (const [index, token] of tokens.entries()) {
      if (keyword(token) !== 'CHECK') continue;
      let depth = 0;
      const rest = tokens.slice(index + 1);
      const end = rest.findIndex(({ text }) => {
        if (text === '(') depth += 1;
        if (text === ')') depth -= 1;
        return depth === 0;
      });
      checks.push(
        rest
          .slice(0, end + 1)
          .map(({ text }) => text)
          .join(' '),
      );
    }
  }
  return checks;
}

async function describeTable(d1: D1Database, table: string): Promise<string[]> {
  const all = async (sql: string) =>
    (await d1.prepare(sql).bind(table).all<Record<string, unknown>>()).results.map((row) =>
      JSON.stringify(row),
    );
  const sql = await d1
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?")
    .bind(table)
    .first<string>('sql');

  return [
    ...(await all('SELECT name, type, "notnull", dflt_value, pk FROM pragma_table_xinfo(?)')),
    ...(await all(
      'SELECT "table", "from", "to", on_update, on_delete FROM pragma_foreign_key_list(?)',
    )),
    ...(await all(
      `SELECT list.name, list."unique", list.partial,
         -- The SQL matters only for what the other columns cannot show.
         iif(
           list.partial OR EXISTS (SELECT 1 FROM pragma_index_xinfo(list.name) WHERE cid = -2),
           master.sql, NULL
         ) AS sql,
         (SELECT json_group_array(json_array(name, "desc", coll)) FROM pragma_index_xinfo(list.name) WHERE key) AS columns
       FROM pragma_index_list(?) AS list
       LEFT JOIN sqlite_master AS master ON master.name = list.name`,
    )),
    ...checksIn(sql ?? '').map((check) => `CHECK ${check}`),
  ];
}

/** Compares the database that the migrations make with the one that the schema describes. */
export async function driftProblems(migrated: D1Database, expected: D1Database): Promise<string[]> {
  const problems: string[] = [];
  const names = new Set([...(await tablesIn(migrated)), ...(await tablesIn(expected))]);
  for (const table of names) {
    const inMigrations = await describeTable(migrated, table);
    const inSchema = await describeTable(expected, table);
    for (const part of inMigrations.filter((part) => !inSchema.includes(part))) {
      problems.push(`${table}: only the migrations have ${part}`);
    }
    for (const part of inSchema.filter((part) => !inMigrations.includes(part))) {
      problems.push(`${table}: only the Drizzle schema has ${part}`);
    }
  }
  return problems;
}

/** Drizzle Kit works out the next migration from its snapshot, so a stale one would repeat this one. */
export async function snapshotProblems(
  schema: Record<string, unknown>,
  snapshot: { tables?: unknown },
): Promise<string[]> {
  const current = JSON.parse(JSON.stringify(await generateSQLiteDrizzleJson(schema)));
  return isDeepStrictEqual(current.tables, snapshot.tables)
    ? []
    : [
        'The last snapshot in migrations/meta differs from the Drizzle schema. Run pnpm exec drizzle-kit generate.',
      ];
}

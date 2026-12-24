import { getTableName } from 'drizzle-orm';
import type { StoredResponse } from '#application/ports/library.ts';
import type { ChangeEntity } from '#domain/change.ts';
import { columnNames, type Items, tables } from './write-items.ts';

/*
 * D1 runs a batch as one transaction, but nothing in it can branch. So its first
 * step decides: it adds the audit rows of those writes whose records are all still
 * as expected. Every later step acts only for a change whose audit row is there,
 * so a refused write leaves nothing behind and no write goes unrecorded.
 *
 * Names of tables and columns come from the schema, and everything else is bound.
 */

/** `sql` reads `list` as its one bound value, which keeps the number of steps the same for any batch. */
type Step = { sql: string; list: readonly object[] };

const isMade = "EXISTS (SELECT 1 FROM changes AS made WHERE made.id = item.value ->> 'change')";
const isDeleted = "item.value ->> 'after' IS NULL";

const needed = (steps: readonly Step[]) => steps.filter(({ list }) => list.length > 0);

/** Finds writes to a record that is not as `before` says. The version of a stub says it all. */
function stale({ records }: Items, entity: ChangeEntity): Step {
  const names = entity === 'stub' ? ['id', 'version'] : columnNames(entity);
  return {
    sql: `SELECT item.value ->> 'write' FROM json_each(?) AS item
      LEFT JOIN ${getTableName(tables[entity])} AS stored ON stored.id = item.value ->> 'id'
      WHERE (${names.map((name) => `stored.${name}`)})
        IS NOT (${names.map((name) => `item.value ->> '$.before.${name}'`)})`,
    list: records[entity],
  };
}

/** Finds writes that would give a title a second stub, or two titles the same external ID. */
function taken({ records, links }: Items): Step[] {
  return [
    {
      sql: `SELECT item.value ->> 'write' FROM json_each(?) AS item
        JOIN stubs ON stubs.title_id = item.value ->> '$.after.title_id'
          AND stubs.id <> item.value ->> 'id'`,
      list: records.stub,
    },
    {
      sql: `SELECT item.value ->> 'write' FROM json_each(?) AS item
        JOIN title_external_ids AS taken ON taken.provider = item.value ->> 'provider'
          AND taken.external_id = item.value ->> 'externalId'
          AND taken.title_id <> item.value ->> 'id'`,
      list: links.externalIds.add,
    },
  ];
}

/** Finds writes that would delete a title from under a stub or suggestion they do not know of. */
function orphaning({ deletedTitles }: Items): Step[] {
  return ['stubs', 'suggestions'].map((children) => ({
    sql: `SELECT item.value ->> 'write' FROM json_each(?) AS item
      JOIN ${children} AS child ON child.title_id = item.value ->> 'id'
      WHERE child.id NOT IN (SELECT value FROM json_each(item.value, '$.with'))`,
    list: deletedTitles,
  }));
}

function undoneAlready({ undone }: Items): Step {
  return {
    sql: `SELECT item.value ->> 'write' FROM json_each(?) AS item
      LEFT JOIN changes AS target ON target.id = item.value ->> 'id'
      WHERE target.id IS NULL OR target.undone_at IS NOT NULL`,
    list: undone,
  };
}

/** Returns the ID of each change that is to be made. */
export function decide(d1: D1Database, items: Items, key: string | undefined) {
  const refused = needed([
    stale(items, 'title'),
    stale(items, 'stub'),
    stale(items, 'viewing'),
    stale(items, 'suggestion'),
    stale(items, 'taste_rule'),
    ...taken(items),
    ...orphaning(items),
    undoneAlready(items),
  ]);
  return d1
    .prepare(
      `INSERT INTO changes
        (id, actor, client_name, operation, entity, entity_id, before, after, created_at, write_id)
      SELECT item.value ->> 'id', item.value ->> 'actor', item.value ->> 'clientName',
        item.value ->> 'operation', item.value ->> 'entity', item.value ->> 'entityId',
        item.value ->> 'before', item.value ->> 'after', item.value ->> 'createdAt',
        item.value ->> 'writeId'
      FROM json_each(?) AS item
      WHERE ${refused.map(({ sql }) => `item.value ->> 'write' NOT IN (${sql}) AND `).join('')}
        NOT EXISTS (SELECT 1 FROM idempotency_keys WHERE key = ?)
      RETURNING id`,
    )
    .bind(
      JSON.stringify(items.audit),
      ...refused.map(({ list }) => JSON.stringify(list)),
      key ?? null,
    );
}

function remove({ records }: Items, entity: ChangeEntity, which: string): Step {
  return {
    sql: `DELETE FROM ${getTableName(tables[entity])} WHERE id IN (
      SELECT item.value ->> 'id' FROM json_each(?) AS item WHERE ${which} AND ${isMade}
    )`,
    list: records[entity],
  };
}

function put({ records }: Items, entity: ChangeEntity): Step {
  const names = columnNames(entity);
  return {
    sql: `INSERT INTO ${getTableName(tables[entity])} (${names})
      SELECT ${names.map((name) => `item.value ->> '$.after.${name}'`)}
      FROM json_each(?) AS item WHERE item.value ->> 'after' IS NOT NULL AND ${isMade}
      ON CONFLICT (id) DO UPDATE SET ${names.map((name) => `${name} = excluded.${name}`)}`,
    list: records[entity],
  };
}

const genreTables = {
  names: 'genres',
  links: 'title_genres',
  owner: 'title_id',
  name: 'genre_id',
} as const;
const tagTables = { names: 'tags', links: 'stub_tags', owner: 'stub_id', name: 'tag_id' } as const;
type NameTables = typeof genreTables | typeof tagTables;

function unlinkNames({ names, links, owner, name }: NameTables, list: Step['list']): Step {
  return {
    sql: `DELETE FROM ${links} WHERE (${owner}, ${name}) IN (
      SELECT ${links}.${owner}, ${links}.${name} FROM json_each(?) AS item
      JOIN ${links} ON ${links}.${owner} = item.value ->> 'id'
      JOIN ${names} ON ${names}.id = ${links}.${name}
      WHERE ${names}.name NOT IN (SELECT value FROM json_each(item.value, '$.keep')) AND ${isMade}
    )`,
    list,
  };
}

function linkNames({ names, links, owner, name }: NameTables, list: Step['list']): Step[] {
  return [
    {
      sql: `INSERT INTO ${names} (id, name, created_at, updated_at)
        SELECT item.value ->> 'nameId', item.value ->> 'name', item.value ->> 'at', item.value ->> 'at'
        FROM json_each(?) AS item WHERE ${isMade}
        ON CONFLICT (name) DO NOTHING`,
      list,
    },
    {
      sql: `INSERT INTO ${links} (${owner}, ${name}, created_at)
        SELECT item.value ->> 'id', ${names}.id, item.value ->> 'at'
        FROM json_each(?) AS item JOIN ${names} ON ${names}.name = item.value ->> 'name'
        WHERE ${isMade}
        ON CONFLICT DO NOTHING`,
      list,
    },
  ];
}

function unlinkExternalIds({ links }: Items): Step {
  return {
    sql: `DELETE FROM title_external_ids WHERE (provider, external_id) IN (
      SELECT provider, external_id FROM json_each(?) AS item
      JOIN title_external_ids ON title_id = item.value ->> 'id'
      WHERE ${isMade} AND NOT EXISTS (
        SELECT 1 FROM json_each(item.value, '$.keep') AS kept
        WHERE kept.value ->> 'provider' = provider AND kept.value ->> 'externalId' = external_id
      )
    )`,
    list: links.externalIds.keep,
  };
}

function linkExternalIds({ links }: Items): Step {
  return {
    sql: `INSERT INTO title_external_ids (title_id, provider, external_id, created_at)
      SELECT item.value ->> 'id', item.value ->> 'provider', item.value ->> 'externalId',
        item.value ->> 'at'
      FROM json_each(?) AS item WHERE ${isMade}
      ON CONFLICT DO NOTHING`,
    list: links.externalIds.add,
  };
}

function markUndone({ undone }: Items): Step {
  return {
    sql: `UPDATE changes SET undone_at = item.value ->> 'at' FROM json_each(?) AS item
      WHERE changes.id = item.value ->> 'id' AND ${isMade}`,
    list: undone,
  };
}

/** Makes the changes that were decided on. Nothing cascades, so children go first and come back last. */
export function carryOut(d1: D1Database, items: Items): D1PreparedStatement[] {
  const { genres, tags } = items.links;
  const steps = needed([
    // Changed viewings go too, not only deleted ones. Correcting the kind of a title
    // changes whether its viewings have a season, and at no point may they disagree.
    remove(items, 'viewing', 'true'),
    unlinkNames(tagTables, tags.keep),
    remove(items, 'stub', isDeleted),
    remove(items, 'suggestion', isDeleted),
    remove(items, 'taste_rule', isDeleted),
    unlinkNames(genreTables, genres.keep),
    unlinkExternalIds(items),
    remove(items, 'title', isDeleted),
    put(items, 'title'),
    ...linkNames(genreTables, genres.add),
    linkExternalIds(items),
    put(items, 'stub'),
    ...linkNames(tagTables, tags.add),
    put(items, 'viewing'),
    put(items, 'suggestion'),
    put(items, 'taste_rule'),
    markUndone(items),
  ]);
  return steps.map(({ sql, list }) => d1.prepare(sql).bind(JSON.stringify(list)));
}

export function forgetExpired(d1: D1Database, { createdAt }: StoredResponse) {
  return d1.prepare('DELETE FROM idempotency_keys WHERE expires_at <= ?').bind(createdAt.getTime());
}

/** Stores a response only if every change was made and no earlier request holds its key. */
export function store(d1: D1Database, items: Items, response: StoredResponse) {
  const changeIds = items.audit.map(({ id }) => id);
  return d1
    .prepare(
      `INSERT INTO idempotency_keys (key, request_hash, response, expires_at, created_at)
      SELECT ?, ?, ?, ?, ?
      WHERE (SELECT count(*) FROM changes WHERE id IN (SELECT value FROM json_each(?))) = ?
      ON CONFLICT (key) DO NOTHING
      RETURNING key`,
    )
    .bind(
      response.key,
      response.requestHash,
      JSON.stringify(response.response),
      response.expiresAt.getTime(),
      response.createdAt.getTime(),
      JSON.stringify(changeIds),
      changeIds.length,
    );
}

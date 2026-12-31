import { getTableName } from 'drizzle-orm';
import type { KeyedRequest } from '#application/ports/library.ts';
import type { ChangeEntity } from '#domain/change.ts';
import { emptiedSince } from './library-deletion.ts';
import { columnNames, type Items, tables } from './write-items.ts';

/*
 * D1 runs a batch as one transaction, but nothing in it can branch. So its first
 * step decides: it adds the audit rows of those writes that still find everything as
 * expected. Every later step acts only for a write whose audit rows are there, so a
 * refused write leaves nothing behind and no write goes unrecorded. Write IDs are new
 * for each save, so the rows of an earlier save never count.
 *
 * Names of tables and columns come from the schema, and everything else is bound.
 */

/** `sql` reads `list` as its one bound value, which keeps the number of steps the same for any batch. */
type Step = { sql: string; list: readonly object[] };

const isMade =
  "EXISTS (SELECT 1 FROM changes AS made WHERE made.write_id = item.value ->> 'writeId')";
const isDeleted = "item.value ->> 'after' IS NULL";

const needed = (steps: readonly Step[]) => steps.filter(({ list }) => list.length > 0);

/** Finds writes to a record that is not as `before` says. The version of a stub says it all. */
function stale({ records }: Items, entity: ChangeEntity): Step {
  const names = entity === 'stub' ? ['id', 'version'] : columnNames(entity);
  return {
    sql: `SELECT item.value ->> 'writeId' FROM json_each(?) AS item
      LEFT JOIN ${getTableName(tables[entity])} AS stored ON stored.id = item.value ->> 'id'
      WHERE (${names.map((name) => `stored.${name}`)})
        IS NOT (${names.map((name) => `item.value ->> '$.before.${name}'`)})`,
    list: records[entity],
  };
}

/** The links are in tables of their own, so the columns of a title do not show that they changed. */
function staleLinks({ links }: Items): Step[] {
  const differs = (had: string, stored: string) => `
    json_array_length(item.value, '$.had') <> (SELECT count(*) FROM (${stored}))
    OR EXISTS (SELECT ${had} FROM json_each(item.value, '$.had') AS link EXCEPT ${stored})`;
  return [
    {
      sql: `SELECT item.value ->> 'writeId' FROM json_each(?) AS item WHERE ${differs(
        'link.value',
        `SELECT genres.name FROM title_genres JOIN genres ON genres.id = title_genres.genre_id
         WHERE title_genres.title_id = item.value ->> 'id'`,
      )}`,
      list: links.genres.records,
    },
    {
      sql: `SELECT item.value ->> 'writeId' FROM json_each(?) AS item WHERE ${differs(
        "link.value ->> 'provider', link.value ->> 'externalId'",
        `SELECT provider, external_id FROM title_external_ids
         WHERE title_id = item.value ->> 'id'`,
      )}`,
      list: links.externalIds.records,
    },
  ];
}

/** Finds writes that would give a title a second stub, or two titles the same external ID. */
function taken({ records, links }: Items): Step[] {
  return [
    {
      sql: `SELECT item.value ->> 'writeId' FROM json_each(?) AS item
        JOIN stubs ON stubs.title_id = item.value ->> '$.after.title_id'
          AND stubs.id <> item.value ->> 'id'`,
      list: records.stub,
    },
    {
      sql: `SELECT item.value ->> 'writeId' FROM json_each(?) AS item
        JOIN title_external_ids AS taken ON taken.provider = item.value ->> 'provider'
          AND taken.external_id = item.value ->> 'externalId'
          AND taken.title_id <> item.value ->> 'id'`,
      list: links.externalIds.add,
    },
  ];
}

/** Finds writes for which a title they rely on is gone or not as they take it to be. */
function unexpected({ expected }: Items): Step[] {
  const notOwn = "NOT IN (SELECT value FROM json_each(item.value, '$.own'))";
  return [
    {
      sql: `SELECT item.value ->> 'writeId' FROM json_each(?) AS item
        WHERE NOT EXISTS (SELECT 1 FROM titles WHERE titles.id = item.value ->> 'id')`,
      list: expected.existing,
    },
    ...['stubs', 'suggestions'].map((children) => ({
      sql: `SELECT item.value ->> 'writeId' FROM json_each(?) AS item
        JOIN ${children} AS child ON child.title_id = item.value ->> 'id'
        WHERE child.id ${notOwn}`,
      list: expected.deleted,
    })),
    {
      sql: `SELECT item.value ->> 'writeId' FROM json_each(?) AS item
        JOIN stubs ON stubs.title_id = item.value ->> 'id'
        JOIN viewings ON viewings.stub_id = stubs.id
        WHERE viewings.id ${notOwn}`,
      list: expected.otherKind,
    },
    {
      sql: `SELECT item.value ->> 'writeId' FROM json_each(?) AS item
        JOIN titles ON titles.id = item.value ->> 'id'
        WHERE titles.kind <> item.value ->> 'kind'`,
      list: expected.viewed,
    },
  ];
}

/** Finds writes that were recorded before, or that undo what is undone or unknown. */
function outOfDate({ audit, undone }: Items): Step[] {
  return [
    {
      sql: `SELECT item.value ->> 'writeId' FROM json_each(?) AS item
        JOIN changes ON changes.id = item.value ->> 'id'`,
      list: audit.map(({ writeId, id }) => ({ writeId, id })),
    },
    {
      sql: `SELECT item.value ->> 'writeId' FROM json_each(?) AS item
        LEFT JOIN changes AS target ON target.id = item.value ->> 'id'
        WHERE target.id IS NULL OR target.undone_at IS NOT NULL`,
      list: undone,
    },
  ];
}

/**
 * As `isReorder`, of a row of `changes` by this name. A test of both storages holds them
 * together.
 */
export const isReorderRow = (row: string) =>
  `${row}.entity = 'stub' AND ${row}.before ->> '$.status' = 'want'
    AND ${row}.after ->> '$.status' = 'want'
    AND ${row}.before ->> '$.watchlistPosition' IS NOT ${row}.after ->> '$.watchlistPosition'`;

/** Finds writes that a change of order has landed before, since they were planned. */
function overtaken({ unreordered }: Items): Step {
  return {
    sql: `SELECT item.value ->> 'writeId' FROM json_each(?) AS item
      JOIN changes AS later ON later.id > item.value ->> 'after'
      WHERE later.undone_at IS NULL AND ${isReorderRow('later')}
        AND later.id NOT IN (SELECT value FROM json_each(item.value, '$.known'))`,
    list: unreordered,
  };
}

/**
 * Uses up the key of a request, whatever becomes of its writes, unless an earlier
 * request holds it. `response` holds the new write IDs, so it also tells whose key it is.
 */
export function claimKey(d1: D1Database, request: KeyedRequest, response: string, begunAt?: Date) {
  return d1
    .prepare(
      `INSERT INTO idempotency_keys (key, request_hash, response, expires_at, created_at)
      SELECT ?, ?, ?, ?, ? WHERE ${begunAt ? `NOT EXISTS (${emptiedSince})` : 'true'}
      ON CONFLICT (key) DO NOTHING
      RETURNING key AS claimed`,
    )
    .bind(
      request.key,
      request.requestHash,
      response,
      request.expiresAt.getTime(),
      request.createdAt.getTime(),
      ...(begunAt ? [begunAt.getTime()] : []),
    );
}

export function forgetExpired(d1: D1Database, { createdAt }: KeyedRequest) {
  return d1.prepare('DELETE FROM idempotency_keys WHERE expires_at <= ?').bind(createdAt.getTime());
}

/** Records the writes that are to be made, and returns the ID of each. */
export function decide(
  d1: D1Database,
  items: Items,
  { claim, begunAt }: { claim?: { key: string; response: string } | undefined; begunAt?: Date },
) {
  const refused = needed([
    stale(items, 'title'),
    stale(items, 'stub'),
    stale(items, 'viewing'),
    stale(items, 'suggestion'),
    stale(items, 'taste_rule'),
    ...staleLinks(items),
    ...taken(items),
    ...unexpected(items),
    ...outOfDate(items),
    overtaken(items),
  ]);
  const conditions = refused.map(({ sql }) => `item.value ->> 'writeId' NOT IN (${sql})`);
  if (claim) {
    conditions.push('EXISTS (SELECT 1 FROM idempotency_keys WHERE key = ? AND response = ?)');
  }
  // Every later step goes by the rows that this one adds, so this holds for all of them.
  if (begunAt) conditions.push(`NOT EXISTS (${emptiedSince})`);
  return d1
    .prepare(
      `INSERT INTO changes
        (id, actor, client_id, client_name, operation, entity, entity_id, before, after, created_at,
          write_id)
      SELECT item.value ->> 'id', item.value ->> 'actor', item.value ->> 'clientId',
        item.value ->> 'clientName', item.value ->> 'operation', item.value ->> 'entity',
        item.value ->> 'entityId', item.value ->> 'before', item.value ->> 'after',
        item.value ->> 'createdAt', item.value ->> 'writeId'
      FROM json_each(?) AS item
      WHERE ${conditions.join(' AND ')}
      RETURNING write_id AS writeId`,
    )
    .bind(
      JSON.stringify(items.audit),
      ...refused.map(({ list }) => JSON.stringify(list)),
      ...(claim ? [claim.key, claim.response] : []),
      ...(begunAt ? [begunAt.getTime()] : []),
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
        ON CONFLICT (${owner}, ${name}) DO NOTHING`,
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
    list: links.externalIds.records,
  };
}

function linkExternalIds({ links }: Items): Step {
  return {
    sql: `INSERT INTO title_external_ids (title_id, provider, external_id, created_at)
      SELECT item.value ->> 'id', item.value ->> 'provider', item.value ->> 'externalId',
        item.value ->> 'at'
      FROM json_each(?) AS item WHERE ${isMade} AND NOT EXISTS (
        SELECT 1 FROM title_external_ids AS own WHERE own.provider = item.value ->> 'provider'
          AND own.external_id = item.value ->> 'externalId' AND own.title_id = item.value ->> 'id'
      )`,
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
    unlinkNames(tagTables, tags.records),
    remove(items, 'stub', isDeleted),
    remove(items, 'suggestion', isDeleted),
    remove(items, 'taste_rule', isDeleted),
    unlinkNames(genreTables, genres.records),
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

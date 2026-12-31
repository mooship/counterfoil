import { and, desc, eq, gt, lt, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import type { ChangeLog, RecordedChange } from '#application/ports/change-log.ts';
import { pageSize, toPage } from '#application/ports/page.ts';
import { changeSchema } from '#domain/change.ts';
import { idSchema } from '#domain/record.ts';
import { titleRefSchema } from './columns.ts';
import { withSafeErrors } from './safe-errors.ts';
import { changes } from './schema.ts';
import { isReorderRow } from './write-statements.ts';

const titleOfSchema = titleRefSchema.extend({ recordId: idSchema });

function toChange(row: typeof changes.$inferSelect): RecordedChange {
  return { ...changeSchema.parse(row), undoneAt: row.undoneAt, writeId: row.writeId };
}

export function createD1ChangeLog(d1: D1Database): ChangeLog {
  const db = drizzle(d1);
  return withSafeErrors({
    async findChange(id) {
      const row = await db.select().from(changes).where(eq(changes.id, id)).get();
      return row ? toChange(row) : null;
    },

    async findWrite(writeId) {
      const rows = await db
        .select()
        .from(changes)
        .where(eq(changes.writeId, writeId))
        .orderBy(changes.id);
      return rows.map(toChange);
    },

    async findTitlesOf(ids) {
      // A record that names no title is one itself, or is about none.
      const rows = await db.all(sql`
        select about.record_id as recordId, changes.entity_id as titleId,
          coalesce(changes.after, changes.before) ->> '$.kind' as kind,
          coalesce(changes.after, changes.before) ->> '$.name' as name,
          coalesce(changes.after, changes.before) ->> '$.year' as year
        from (
          select wanted.value as record_id, coalesce((
            select coalesce(after, before) ->> '$.titleId' from changes
            where entity_id = wanted.value order by id desc limit 1
          ), wanted.value) as title_id
          from json_each(${JSON.stringify(ids)}) as wanted
        ) as about
        cross join changes on changes.id = (
          select max(id) from changes where entity_id = about.title_id
        )
        where changes.entity = 'title'
      `);
      const found = new Map(
        rows
          .map((row) => titleOfSchema.parse(row))
          .map(({ recordId, ...title }) => [recordId, title]),
      );
      return ids.map((id) => found.get(id) ?? null);
    },

    async listReordersAfter(changeId) {
      // A range of the primary key, so it reads what was written since and nothing older.
      const { id, writeId, operation, createdAt, undoneAt } = changes;
      return await db
        .select({ id, writeId, operation, createdAt, undoneAt })
        .from(changes)
        .where(and(gt(changes.id, changeId), sql.raw(isReorderRow('changes'))))
        .orderBy(changes.id);
    },

    async listChanges({ recordId }, page) {
      const size = pageSize(page);
      const rows = await db
        .select()
        .from(changes)
        .where(
          and(
            recordId === undefined ? undefined : eq(changes.entityId, recordId),
            page.after && lt(changes.id, page.after.id),
          ),
        )
        .orderBy(desc(changes.id))
        .limit(size + 1);
      return toPage(rows.map(toChange), size, ({ id }) => ({ sortedBy: null, id }));
    },
  });
}

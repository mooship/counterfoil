import { and, desc, eq, lt } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import type { ChangeLog, RecordedChange } from '#application/ports/change-log.ts';
import { pageSize, toPage } from '#application/ports/page.ts';
import { changeSchema } from '#domain/change.ts';
import { withSafeErrors } from './safe-errors.ts';
import { changes } from './schema.ts';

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

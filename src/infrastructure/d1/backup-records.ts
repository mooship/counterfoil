import { drizzle } from 'drizzle-orm/d1';
import type { BackupRecords } from '#application/ports/backup-records.ts';
import { withSafeErrors } from './safe-errors.ts';
import { backupRecords } from './schema.ts';

export function createD1BackupRecords(d1: D1Database): BackupRecords {
  const db = drizzle(d1);
  return withSafeErrors<BackupRecords>({
    async readTakenAt() {
      const row = await db.select().from(backupRecords).get();
      return row?.takenAt ?? null;
    },
  });
}

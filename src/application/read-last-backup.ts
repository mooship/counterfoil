import type { BackupRecords } from './ports/backup-records.ts';

const DAY = 24 * 60 * 60_000;
/** Two weekly backups were missed. */
const OVERDUE_AFTER = 14 * DAY;

export type LastBackup = { takenAt: Date | null; isOverdue: boolean };

export async function readLastBackup({
  backups,
  now,
}: {
  backups: BackupRecords;
  now: () => Date;
}): Promise<LastBackup> {
  const takenAt = await backups.readTakenAt();
  const age = takenAt ? now().getTime() - takenAt.getTime() : Number.NaN;
  // A time to come, or no date at all, must not hide the warning.
  if (!(age >= 0)) return { takenAt: null, isOverdue: true };
  return { takenAt, isOverdue: age >= OVERDUE_AFTER };
}

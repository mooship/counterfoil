import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { createD1BackupRecords } from '#infrastructure/d1/backup-records.ts';
import { openD1Storage } from './storage-under-test.ts';

let local: Awaited<ReturnType<typeof openD1Storage>>;

beforeAll(async () => {
  local = await openD1Storage();
}, 30_000);

afterAll(() => local.close());

beforeEach(() => local.empty());

const record = (id: string, takenAt: number | string) =>
  local.d1.prepare('INSERT INTO backup_records VALUES (?, ?, 1, 1)').bind(id, takenAt).run();

test('the recorded time is read, and there may be none', async () => {
  const backups = createD1BackupRecords(local.d1);
  expect(await backups.readTakenAt()).toBeNull();

  await record('weekly', 1_000);

  expect(await backups.readTakenAt()).toEqual(new Date(1_000));
});

test('there is one row at most', async () => {
  await expect(record('other', 1)).rejects.toThrow(/CHECK/);
});

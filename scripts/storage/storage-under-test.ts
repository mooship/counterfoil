import type { D1Database } from '@cloudflare/workers-types';
import type { ChangeLog } from '#application/ports/change-log.ts';
import type { Jobs } from '#application/ports/jobs.ts';
import type { Library } from '#application/ports/library.ts';
import type { PreferenceStore } from '#application/ports/preferences.ts';
import type { Seasons } from '#application/ports/seasons.ts';
import type { Taste } from '#application/ports/taste.ts';
import { createD1ChangeLog } from '#infrastructure/d1/change-log.ts';
import { createD1JobStore } from '#infrastructure/d1/job-store.ts';
import { createD1Library } from '#infrastructure/d1/library.ts';
import { createD1PreferenceStore } from '#infrastructure/d1/preference-store.ts';
import { createD1SeasonStore } from '#infrastructure/d1/season-store.ts';
import { createD1Taste } from '#infrastructure/d1/taste.ts';
import { createUuidV7 } from '#infrastructure/uuid-v7.ts';
import { openLocalDatabases } from '../local-d1.ts';
import { readMigrations } from '../migrations/history.ts';

export type Storage = {
  library: Library;
  changeLog: ChangeLog;
  taste: Taste;
  seasons: Seasons;
  jobs: Jobs;
  preferences: PreferenceStore;
};

let generators = 0;

/** The real generator with a clock that stands still, and bytes that tell each generator apart. */
export function createTestIds() {
  generators += 1;
  const byte = generators % 256;
  return createUuidV7({
    now: () => Date.UTC(2026, 11, 24),
    randomBytes: (length) => new Uint8Array(length).fill(byte),
  });
}

/** One database for a whole test file, because making one takes a second. */
export async function openD1Storage() {
  const { databases, close } = await openLocalDatabases(['LIBRARY']);
  const { d1, migrate } = databases.LIBRARY;
  await migrate(readMigrations('migrations'));
  const keepsChanges = await d1
    .prepare("SELECT sql FROM sqlite_master WHERE name = 'changes_no_delete'")
    .first<string>('sql');
  if (!keepsChanges) throw new Error('There is no trigger called changes_no_delete');

  return {
    d1,
    close,
    /** Empties the database, children first. The audit trail gives way only without its trigger. */
    async empty(): Promise<void> {
      const tables = [
        ...['stub_tags', 'viewings', 'stubs', 'tags', 'suggestions', 'taste_rules'],
        ...[
          'title_genres',
          'genres',
          'title_external_ids',
          'seasons',
          'season_refreshes',
          'titles',
        ],
        ...['changes', 'idempotency_keys', 'scheduled_jobs', 'preferences', 'import_parts'],
        'backup_records',
        'deletions',
      ];
      await d1.batch(
        [
          'DROP TRIGGER changes_no_delete',
          ...tables.map((table) => `DELETE FROM ${table}`),
          keepsChanges,
        ].map((sql) => d1.prepare(sql)),
      );
    },
  };
}

export function createD1Storage(d1: D1Database): Storage {
  const newId = createTestIds();
  return {
    library: createD1Library(d1, newId),
    changeLog: createD1ChangeLog(d1),
    taste: createD1Taste(d1),
    seasons: createD1SeasonStore(d1, newId),
    jobs: createD1JobStore(d1),
    preferences: createD1PreferenceStore(d1),
  };
}

import { exportLists } from '#domain/export-file.ts';
import type { ImportCounts } from '#domain/library-import.ts';
import { MAX_ACTIVE_RULES } from '#domain/taste-rule.ts';
import type { ImportRefusal } from './refusals.ts';
import type { ImportPorts } from './start-import.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

/** What Cloudflare's free plan lets all the databases of an account write in a day (SPEC.md 17.1). */
const FREE_WRITES_A_DAY = 100_000;

/**
 * The highest ID that somebody can have been given by now, on a clock a day ahead of ours. New
 * records sort after old ones by their IDs, which one from the future would stand in the way of.
 */
function latestId(now: Date): string {
  const time = (now.getTime() + DAY_MS).toString(16).padStart(12, '0');
  return `${time.slice(0, 8)}-${time.slice(8)}-8`;
}

export type ImportSummary = {
  exportedAt: Date;
  counts: ImportCounts;
  /** What the time zone will be, or null if it stays as it is. */
  timeZone: string | null;
  /** Whether it takes more than the free plan allows a whole account in a day. */
  isOverDailyWrites: boolean;
};

/** What the import would bring, once every part is there and they fit together. Else it is forgotten. */
export async function checkImport(
  { imports, now }: ImportPorts,
  id: string,
): Promise<{ ok: true; summary: ImportSummary } | { ok: false; code: ImportRefusal }> {
  const survey = (await imports.close(id)) ? await imports.survey(id, latestId(now())) : null;
  if (!survey) return { ok: false, code: 'import_gone' };
  const { about, held, activeRules, faults } = survey;
  const isWhole = exportLists.every((list) => held[list] === about.counts[list]);
  if (!isWhole || faults > 0 || activeRules > MAX_ACTIVE_RULES) {
    await imports.forget(id);
    return { ok: false, code: 'import_damaged' };
  }
  if (!(await imports.approve(id))) return { ok: false, code: 'import_gone' };
  return {
    ok: true,
    summary: {
      exportedAt: about.exportedAt,
      counts: about.counts,
      timeZone: about.preferences?.timeZone ?? null,
      isOverDailyWrites: survey.rowsToWrite > FREE_WRITES_A_DAY,
    },
  };
}

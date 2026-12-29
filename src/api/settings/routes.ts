import { Hono } from 'hono';
import { catalogueCredits } from '#application/credits.ts';
import type { BackupRecords } from '#application/ports/backup-records.ts';
import type { Jobs } from '#application/ports/jobs.ts';
import { readTimeZone, savePreferences, type TimeZonePorts } from '#application/preferences.ts';
import { readLastBackup } from '#application/read-last-backup.ts';
import { preferencesSchema } from '#domain/preferences.ts';
import manifest from '../../../package.json' with { type: 'json' };
import type { ApiEnvironment } from '../failure.ts';
import { body, noQuery } from '../library/input.ts';

export type SettingsPorts = TimeZonePorts & {
  jobs: Pick<Jobs, 'listRuns'>;
  backups: BackupRecords;
  now: () => Date;
};

/** What the owner sets for the instance, and what it says about itself. `createApi` guards every route. */
export function settingsRoutes(ports: SettingsPorts) {
  return new Hono<ApiEnvironment>()
    .get('/preferences', noQuery, async (context) =>
      context.json({ timeZone: await readTimeZone(ports) }, 200),
    )
    .put('/preferences', body(preferencesSchema), async (context) => {
      const chosen = context.req.valid('json');
      // Saved as of when it was asked for, which is not kept if a deletion came after.
      await savePreferences({ ...ports, now: () => context.var.begunAt }, chosen);
      return context.json(chosen, 200);
    })
    .get('/settings/backup', noQuery, async (context) => {
      const { takenAt, isOverdue } = await readLastBackup(ports);
      return context.json({ takenAt: takenAt?.toISOString() ?? null, isOverdue }, 200);
    })
    .get('/about', noQuery, async (context) =>
      context.json(
        {
          version: manifest.version,
          sources: catalogueCredits,
          jobs: await ports.jobs.listRuns(),
        },
        200,
      ),
    );
}

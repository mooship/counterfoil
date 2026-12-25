import { join } from 'node:path';
import configuration from '../../cloudflare.config.ts';
import { readMigrations } from '../migrations/history.ts';
import { markChecked, newestWeekly, removeOldWeekly } from './backup.ts';
import { type Cloudflare, createCloudflare, type Storage } from './cloudflare.ts';
import { appliedMigrations, copyLibrary, requireKnown } from './database.ts';
import { workInPublic } from './in-public.ts';
import type { Outcome, World } from './job.ts';
import { servingVersion } from './live-version.ts';
import { readBackupSettings, requireReady } from './settings.ts';
import { Stopped } from './stopped.ts';

type Surroundings = Pick<World, 'environment' | 'repository' | 'fetch' | 'wait' | 'now' | 'print'>;

const DAY = 24 * 60 * 60_000;
/** One week, and a day in case GitHub is late. */
const DAYS_BETWEEN = 8;

/** An old database would give a good copy of the wrong library, every week. */
async function requireLiveDatabase(cloudflare: Cloudflare, databaseId: string): Promise<void> {
  const worker = configuration.worker.name;
  const versionId = await servingVersion(cloudflare, worker);
  if (!versionId) throw new Stopped('Nothing is live, so nothing says which database is in use.');
  const { resources } = await cloudflare.version(worker, versionId);
  const database = resources?.bindings?.find(({ type }) => type === 'd1');
  if ((database?.database_id ?? database?.id) !== databaseId) {
    throw new Stopped('D1_DATABASE_ID is not the database that the live version uses.');
  }
}

/**
 * Copies the library to the owner's own storage, checks the copy, and then removes the oldest.
 * It only reads the database. Whatever keeps it from making a copy is a failure, so that a
 * green run always means that there is one.
 */
export function backUpWeekly(world: Surroundings): Promise<Outcome> {
  return workInPublic(world, async ({ say }) => {
    const settings = requireReady(readBackupSettings(world.environment));
    const cloudflare = createCloudflare(
      { accountId: settings.CLOUDFLARE_ACCOUNT_ID, token: settings.CLOUDFLARE_API_TOKEN },
      world,
    );
    const storage = cloudflare.storage(settings.BACKUPS_KV_ID);
    const migrations = readMigrations(join(world.repository.folder, 'migrations'));
    const applied = await appliedMigrations(cloudflare.database(settings.D1_DATABASE_ID).query);
    if (applied.length === 0) {
      throw new Stopped(
        'No migration was ever applied to this database. Either nothing was deployed yet, or D1_DATABASE_ID points at the wrong database.',
      );
    }
    requireKnown(migrations, applied);
    await requireLiveDatabase(cloudflare, settings.D1_DATABASE_ID);

    const commit = world.repository.head();
    const source = { world, settings, say, cloudflare, storage, commit, migrations };
    await markChecked(storage, await copyLibrary(source, 'weekly', applied));
    await removeOldWeekly(storage).catch(() =>
      say('Old backups could not be removed. The next weekly backup tries again.'),
    );
    return { ok: true };
  });
}

/**
 * GitHub stops the schedule of a repository where nothing happens, and tells nobody here. The
 * next deployment is the first to run after that. It only tells, and never fails because of it.
 */
export async function sayHowOldWeeklyIs(
  storage: Storage,
  now: Date,
  say: (line: string) => void,
): Promise<void> {
  try {
    const takenAt = await newestWeekly(storage);
    if (!takenAt) {
      say('::warning::There is no weekly backup yet. Run the Weekly backup workflow to make one.');
      return;
    }
    const days = Math.floor((now.getTime() - takenAt.getTime()) / DAY);
    const line = `Days since the newest weekly backup: ${days}.`;
    say(
      days < DAYS_BETWEEN
        ? line
        : `::warning::${line} See whether the Weekly backup workflow is still enabled.`,
    );
  } catch {
    say('How old the newest weekly backup is could not be found out.');
  }
}

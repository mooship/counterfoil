import { join } from 'node:path';
import configuration from '../../cloudflare.config.ts';
import { readMigrations } from '../migrations/history.ts';
import {
  databaseTime,
  markChecked,
  newestWeekly,
  removeOldWeekly,
  removeTakenUpTo,
  takenAtOf,
} from './backup.ts';
import { type Cloudflare, createCloudflare, type Query, type Storage } from './cloudflare.ts';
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
/** As "Delete everything" says to the owner: for this long, at least, the copies stay. */
const DAYS_COPIES_STAY = 7;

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
 * What Settings shows, as the Worker cannot reach the backups. It never goes back, but for a
 * time that is still to come, which would otherwise keep out every later one.
 */
async function recordBackup(query: Query, takenAt: Date, now: Date): Promise<void> {
  await query(
    `INSERT INTO backup_records (id, taken_at, created_at, updated_at) VALUES ('weekly', ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET taken_at = excluded.taken_at, updated_at = excluded.updated_at
     WHERE excluded.taken_at > backup_records.taken_at
       OR backup_records.taken_at > excluded.updated_at`,
    [takenAt.getTime(), now.getTime(), now.getTime()],
  );
}

/**
 * What the Worker cannot do when everything is deleted, as it cannot reach the backups. It only
 * records when. Seven days later, every copy from before then goes. A missing or impossible
 * record removes nothing. Returns whether copies were left because nothing says when they are from.
 */
async function removeDeleted(
  query: Query,
  storage: Storage,
  made: string,
  say: (line: string) => void,
): Promise<boolean> {
  // A live version from before this has no such table.
  const table = await query("SELECT name FROM sqlite_master WHERE name = 'deletions'");
  if (table.length === 0) return false;
  const now = await databaseTime(query);
  const [row] = await query(
    `SELECT max(deleted_at) AS deleted_at FROM deletions
     WHERE typeof(deleted_at) = 'integer' AND deleted_at >= 0 AND deleted_at <= ?`,
    [now.getTime() - DAYS_COPIES_STAY * DAY],
  );
  const deletedAt = row?.['deleted_at'];
  if (typeof deletedAt !== 'number') return false;
  const { removed, untimed } = await removeTakenUpTo(storage, new Date(deletedAt), made);
  if (removed > 0) say('Copies from before everything was deleted were removed.');
  if (untimed > 0) say('::warning::Some stored names say no time, so those were left.');
  return untimed > 0;
}

/** For the job that keeps the issue, which holds none of the secrets. Only a fixed word. */
export const weeklyOutputs = ({ copiesKept, oldKept }: Outcome): string =>
  `${copiesKept ? 'copies=kept\n' : ''}${oldKept ? 'old=kept\n' : ''}`;

/**
 * Copies the library to the owner's own storage, checks the copy, records when it was taken,
 * and then removes the copies from before a deletion, and the oldest. That record is all that
 * it writes to the database. Whatever keeps it from making a copy is a failure, so that a
 * green run always means that there is one.
 */
export function backUpWeekly(world: Surroundings): Promise<Outcome> {
  return workInPublic(world, async ({ say, quote }) => {
    const settings = requireReady(readBackupSettings(world.environment));
    const cloudflare = createCloudflare(
      { accountId: settings.CLOUDFLARE_ACCOUNT_ID, token: settings.CLOUDFLARE_API_TOKEN },
      world,
    );
    const storage = cloudflare.storage(settings.BACKUPS_KV_ID);
    const migrations = readMigrations(join(world.repository.folder, 'migrations'));
    const { query } = cloudflare.database(settings.D1_DATABASE_ID);
    const applied = await appliedMigrations(query);
    if (applied.length === 0) {
      throw new Stopped(
        'No migration was ever applied to this database. Either nothing was deployed yet, or D1_DATABASE_ID points at the wrong database.',
      );
    }
    requireKnown(migrations, applied);
    await requireLiveDatabase(cloudflare, settings.D1_DATABASE_ID);

    const commit = world.repository.head();
    const source = { world, settings, say, cloudflare, storage, commit, migrations };
    const name = await copyLibrary(source, 'weekly', applied);
    await markChecked(storage, name);
    // The backup is there and good, whether or not the rest works.
    const warn = (what: string) => (error: unknown) => {
      // On one line, or the warning would end at the first break. Redacted before that, while whole.
      const cause = quote(error instanceof Error ? error.message : String(error)).replace(
        /\s+/g,
        ' ',
      );
      say(`::warning::The backup is good, but ${what} ${cause}`);
    };
    await recordBackup(query, takenAtOf(name), world.now()).catch(
      warn('its time could not be recorded, so Settings will not show it.'),
    );
    const copiesKept = await removeDeleted(query, storage, name, say).catch((error: unknown) => {
      warn(
        'copies from before everything was deleted could not be removed. The next weekly backup tries again.',
      )(error);
      return true;
    });
    const oldKept = await removeOldWeekly(storage).then(
      () => false,
      () => {
        say('::warning::Old backups could not be removed. The next weekly backup tries again.');
        return true;
      },
    );
    return { ok: true, ...(copiesKept && { copiesKept }), ...(oldKept && { oldKept }) };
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

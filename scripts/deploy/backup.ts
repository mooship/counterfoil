import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { D1Database } from '@cloudflare/workers-types';
import type { Query, Row, Storage } from './cloudflare.ts';
import { Stopped } from './stopped.ts';

/** What a backup holds, parents first, so that a row never comes before what it points to. */
export const backedUp = [
  'titles',
  'title_external_ids',
  'genres',
  'title_genres',
  'seasons',
  'season_refreshes',
  'stubs',
  'viewings',
  'tags',
  'stub_tags',
  'suggestions',
  'taste_rules',
  'preferences',
  'changes',
] as const;

/** Who may get in, which no backup may hold (SPEC.md 15.4), and what is of no use later. */
export const leftOut = [
  'passkeys',
  'sessions',
  'used_challenges',
  'used_setup_tokens',
  'setup_reopenings',
  'connected_apps',
  'recent_registrations',
  'idempotency_keys',
  // How far the last run of a job got. The next one begins again.
  'scheduled_jobs',
  // A file on its way in, which is no part of the library until it is all there.
  'import_parts',
  // A restored library must not claim a backup that it never had.
  'backup_records',
  // A restored library must not have copies removed for a deletion that it does not know of.
  'deletions',
  // The database makes these again by itself as titles are put back.
  'title_search_rows',
] as const;

/** Cloudflare takes 1,200 requests in five minutes, and 5,000 titles have some 100,000 rows. */
const ROWS_PER_PAGE = 1_000;
const READS = 5;
/** Before compression, so that one value is far below the 25 MiB of KV. */
const PART_BYTES = 15 * 1024 * 1024;
/** Well below D1's 2,000,000 bytes for one parameter. */
const PARAMETER_BYTES = 500_000;
const KEPT = 5;
const WEEKLY_KEPT = 12;

/**
 * The first part of every name. Those of a deployment and those of every week are kept apart,
 * so that neither ever removes the other's.
 */
export type BackupKind = 'backup' | 'weekly';

type Manifest = {
  /** The first form kept its parts as plain text. */
  format: 1 | 2;
  commit: string;
  takenAt: string;
  bookmark: string;
  /** The migrations that the database had, which make the tables that the rows fit. */
  migrations: string[];
  tables: Record<string, number>;
  parts: { key: string; sha256: string }[];
};

/** One row to a line: `["titles",{"id":"…"}]`. */
type Lines = readonly string[];

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
/** As text, because the storage is read and written as text. */
const compress = (text: string) => gzipSync(text).toString('base64');
const decompress = (text: string) => gunzipSync(Buffer.from(text, 'base64')).toString('utf8');
const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;
const manifestKey = (name: string) => `${name}/manifest`;
const changedKey = (name: string) => `${name}/changed`;
const checkedKey = (name: string) => `${name}/checked`;

/**
 * The database's own clock, in milliseconds. It times what is deleted, so it times the copies
 * too: a runner whose clock is ahead would make an old copy look like a newer one.
 */
export const DATABASE_TIME = "SELECT CAST(unixepoch('subsec') * 1000 AS INTEGER) AS now";

export async function databaseTime(query: Query): Promise<Date> {
  const [row] = await query(DATABASE_TIME);
  const now = row?.['now'];
  if (typeof now !== 'number') throw new Stopped('The database did not say what time it is.');
  return new Date(now);
}

export function queryLocally(d1: D1Database): Query {
  return async (sql, parameters = []) => {
    const statement = d1.prepare(sql).bind(...parameters);
    return (await statement.all<Row>()).results;
  };
}

/** The ordinary tables, by the statement that D1 documents for it. */
export async function tablesPresent(query: Query): Promise<string[]> {
  const tables = (await query('PRAGMA table_list')) as { name: string; type: string }[];
  return tables
    .filter(({ name, type }) => type === 'table' && !/^(sqlite_|_cf_|d1_)/.test(name))
    .map(({ name }) => name);
}

async function readTable(query: Query, table: string): Promise<string[]> {
  const columns = (await query(`PRAGMA table_info(${quoted(table)})`)) as {
    name: string;
    pk: number;
  }[];
  const key = columns.filter(({ pk }) => pk > 0).sort((a, b) => a.pk - b.pk);
  const names = key.map(({ name }) => quoted(name)).join(', ');
  const after = `WHERE (${names}) > (${key.map(() => '?').join(', ')})`;

  const lines: string[] = [];
  let last: Row | undefined;
  do {
    const page = await query(
      `SELECT * FROM ${quoted(table)} ${last ? after : ''} ORDER BY ${names} LIMIT ${ROWS_PER_PAGE}`,
      last ? key.map(({ name }) => last?.[name]) : [],
    );
    lines.push(...page.map((row) => JSON.stringify([table, row])));
    // A short page may only be all that the database would give at once. An empty one is the end.
    last = page.at(-1);
  } while (last);
  return lines;
}

async function readOnce(query: Query): Promise<string[]> {
  const present = await tablesPresent(query);
  const known: readonly string[] = [...backedUp, ...leftOut];
  const unknown = present.filter((table) => !known.includes(table));
  if (unknown.length > 0) {
    throw new Stopped(
      `scripts/deploy/backup.ts does not say whether to back up: ${unknown.join(', ')}.`,
    );
  }
  const lines: string[] = [];
  for (const table of backedUp.filter((name) => present.includes(name))) {
    // One at a time, because a function takes only so many parameters.
    for (const line of await readTable(query, table)) lines.push(line);
  }
  return lines;
}

/**
 * The app goes on working meanwhile, so the pages could come from different moments.
 * Two readings that agree show that nothing was written in between.
 */
export async function readLibraryRows(query: Query): Promise<Lines> {
  let before = await readOnce(query);
  for (let reading = 2; reading <= READS; reading += 1) {
    const now = await readOnce(query);
    if (sha256(now.join('\n')) === sha256(before.join('\n'))) return now;
    before = now;
  }
  throw new Stopped('The library kept changing while it was read. Run this again in a while.');
}

function* inPiecesOf(maxBytes: number, lines: Lines): Generator<string[]> {
  let piece: string[] = [];
  let bytes = 0;
  for (const line of lines) {
    const size = Buffer.byteLength(line) + 1;
    if (piece.length > 0 && bytes + size > maxBytes) {
      yield piece;
      piece = [];
      bytes = 0;
    }
    piece.push(line);
    bytes += size;
  }
  if (piece.length > 0) yield piece;
}

const rowsOf = (lines: Lines, table: string) =>
  lines.filter((line) => line.startsWith(`["${table}",`));

const countByTable = (lines: Lines): Record<string, number> =>
  Object.fromEntries(backedUp.map((table) => [table, rowsOf(lines, table).length]));

/** Returns the name of the backup. The manifest goes last, so a backup without one is not whole. */
export async function writeBackup(
  storage: Storage,
  lines: Lines,
  about: Pick<Manifest, 'commit' | 'bookmark' | 'migrations'> & { kind: BackupKind; now: Date },
  partBytes = PART_BYTES,
): Promise<string> {
  const { kind, now, ...rest } = about;
  const takenAt = now.toISOString();
  const name = `${kind}/${takenAt.replaceAll(':', '-')}-${about.commit.slice(0, 7)}`;
  const parts: Manifest['parts'] = [];
  for (const piece of inPiecesOf(partBytes, lines)) {
    const key = `${name}/part-${String(parts.length + 1).padStart(4, '0')}`;
    const text = compress(piece.join('\n'));
    await storage.put(key, text);
    parts.push({ key, sha256: sha256(text) });
  }
  const manifest: Manifest = { format: 2, takenAt, ...rest, tables: countByTable(lines), parts };
  await storage.put(manifestKey(name), JSON.stringify(manifest));
  return name;
}

export type Backup = { manifest: Manifest; lines: Lines };

export async function readBackup(
  storage: Storage,
  name: string,
  wait: (milliseconds: number) => Promise<void>,
): Promise<Backup> {
  // KV may need a minute before it knows what was just written.
  const read = async (key: string) => {
    for (let attempt = 1; attempt <= 12; attempt += 1) {
      const value = await storage.get(key);
      if (value !== undefined) return value;
      await wait(10_000);
    }
    throw new Stopped('A part of the backup is not there.');
  };

  const manifest = JSON.parse(await read(manifestKey(name))) as Manifest;
  if (![1, 2].includes(manifest.format)) {
    throw new Stopped('The backup has a form that this code cannot read.');
  }
  const lines: string[] = [];
  for (const { key, sha256: expected } of manifest.parts) {
    const text = await read(key);
    if (sha256(text) !== expected) throw new Stopped('A part of the backup has changed.');
    const plain = manifest.format === 1 ? text : decompress(text);
    for (const line of plain.split('\n')) lines.push(line);
  }
  if (JSON.stringify(countByTable(lines)) !== JSON.stringify(manifest.tables)) {
    throw new Stopped('The backup does not hold as many rows as it says.');
  }
  return { manifest, lines };
}

/** Puts rows into an empty database whose tables are there already. */
export async function loadRows(query: Query, lines: Lines): Promise<void> {
  for (const table of backedUp) {
    for (const piece of inPiecesOf(PARAMETER_BYTES, rowsOf(lines, table))) {
      const objects = piece.map((line) => (JSON.parse(line) as [string, Row])[1]);
      const columns = Object.keys(objects[0] ?? {});
      // JSON keeps numbers, texts and nulls apart, which separate parameters would not over HTTP.
      await query(
        `INSERT INTO ${quoted(table)} (${columns.map(quoted).join(', ')})
         SELECT ${columns.map((_, index) => `json_extract(value, '$[${index}]')`).join(', ')}
         FROM json_each(?)`,
        [JSON.stringify(objects.map((row) => columns.map((column) => row[column])))],
      );
    }
  }
}

/** The tables whose rows are not the same in both. */
export function differences(one: Lines, other: Lines): string[] {
  const textOf = (lines: Lines, table: string) => rowsOf(lines, table).join('\n');
  return backedUp.filter((table) => textOf(one, table) !== textOf(other, table));
}

const wholeIn = (keys: readonly string[]): string[] =>
  keys
    .filter((key) => key.endsWith('/manifest'))
    .map((key) => key.slice(0, -'/manifest'.length))
    .sort();

export async function listBackups(storage: Storage, kind: BackupKind): Promise<string[]> {
  return wholeIn(await storage.list(`${kind}/`));
}

/** Says that the database is changed after this backup, so that it holds what may be gone. */
export const markChanged = (storage: Storage, name: string): Promise<void> =>
  storage.put(changedKey(name), 'yes');

export const unmarkChanged = (storage: Storage, name: string): Promise<void> =>
  storage.remove(changedKey(name));

/** Says that this backup was read back and is right. */
export const markChecked = (storage: Storage, name: string): Promise<void> =>
  storage.put(checkedKey(name), 'yes');

/** Removes all but some of one kind, and whatever is left of those that were never finished. */
async function removeOld(
  storage: Storage,
  kind: BackupKind,
  keep: (whole: readonly string[], keys: readonly string[]) => readonly string[],
): Promise<void> {
  const keys = await storage.list(`${kind}/`);
  const whole = wholeIn(keys);
  const kept = keep(whole, keys);
  const newest = whole.at(-1) ?? '';
  for (const key of keys) {
    const name = key.slice(0, key.lastIndexOf('/'));
    if (!kept.includes(name) && name < newest) await storage.remove(key);
  }
}

/**
 * Keeps the latest backups from before a change, and apart from those the latest of runs
 * that changed nothing. However many of them fail, they cannot push out the ones that matter.
 */
export const removeOldBackups = (storage: Storage): Promise<void> =>
  removeOld(storage, 'backup', (whole, keys) => {
    const isChanged = (name: string) => keys.includes(changedKey(name));
    return [
      ...whole.filter(isChanged).slice(-KEPT),
      ...whole.filter((name) => !isChanged(name)).slice(-KEPT),
    ];
  });

const checkedOnly = (whole: readonly string[], keys: readonly string[]) =>
  whole.filter((name) => keys.includes(checkedKey(name)));

/** The weekly ones that are known to be right, the oldest first. */
export async function listCheckedWeekly(storage: Storage): Promise<string[]> {
  const keys = await storage.list('weekly/');
  return checkedOnly(wholeIn(keys), keys);
}

/** Keeps the latest that are known to be right, which others cannot push out. */
export const removeOldWeekly = (storage: Storage): Promise<void> =>
  removeOld(storage, 'weekly', (whole, keys) => checkedOnly(whole, keys).slice(-WEEKLY_KEPT));

/** The start of a name that says when its backup was taken. */
const TIMED = /^(?:backup|weekly)\/\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d(?:\.\d+)?Z-/;

/**
 * Removes every backup of both kinds, whole or not, that was taken no later than `upTo`, but
 * never `made`. Safe to run again, and after being cut off.
 */
export async function removeTakenUpTo(
  storage: Storage,
  upTo: Date,
  made: string,
): Promise<{ removed: number; untimed: number }> {
  let removed = 0;
  let untimed = 0;
  for (const kind of ['backup', 'weekly'] as const) {
    const backups = new Map<string, string[]>();
    for (const key of await storage.list(`${kind}/`)) {
      const name = key.slice(0, key.lastIndexOf('/'));
      backups.set(name, [...(backups.get(name) ?? []), key]);
    }
    for (const [name, keys] of backups) {
      const takenAt = TIMED.test(name) ? takenAtOf(name).getTime() : Number.NaN;
      if (Number.isNaN(takenAt)) untimed += 1;
      if (name === made || !(takenAt <= upTo.getTime())) continue;
      // First what makes it count as whole, so that one that is half removed never does.
      const whole = [manifestKey(name), checkedKey(name)];
      const order = [...keys].sort((a, b) => Number(whole.includes(b)) - Number(whole.includes(a)));
      for (const key of order) await storage.remove(key);
      removed += 1;
    }
  }
  return { removed, untimed };
}

/** When a backup was taken, to the millisecond, which its name says. */
export function takenAtOf(name: string): Date {
  const [day, time = ''] = name.slice(name.indexOf('/') + 1).split('T');
  const [hours, minutes, seconds = ''] = time.split('-');
  return new Date(`${day}T${hours}:${minutes}:${seconds}`);
}

/** The day on which the newest weekly backup that is known to be right was taken, in UTC. */
export async function newestWeekly(storage: Storage): Promise<Date | undefined> {
  const day = (await listCheckedWeekly(storage)).at(-1)?.slice('weekly/'.length).split('T')[0];
  return day ? new Date(day) : undefined;
}

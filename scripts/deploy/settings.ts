import { createHash } from 'node:crypto';
import { configurationNames, readConfiguration } from '#infrastructure/configuration.ts';
import { Stopped } from './stopped.ts';

/** What the owner fills in, as GitHub's `production` environment holds it. */
export const settingNames = [
  'CLOUDFLARE_API_TOKEN',
  'CLOUDFLARE_ACCOUNT_ID',
  'D1_DATABASE_ID',
  'OAUTH_KV_ID',
  'BACKUPS_KV_ID',
  // Taken from the app itself, so that a setting it learns to read cannot be forgotten here.
  ...configurationNames,
] as const;

type SettingName = (typeof settingNames)[number];

/** All that a backup needs, so that its workflow is given nothing else. */
export const backupSettingNames = [
  'CLOUDFLARE_API_TOKEN',
  'CLOUDFLARE_ACCOUNT_ID',
  'D1_DATABASE_ID',
  'BACKUPS_KV_ID',
] as const;

type BackupSettings = Record<(typeof backupSettingNames)[number], string>;

/** Every other one is needed. The app has a default for the time zone, which is wrong for most. */
const defaults: Partial<Record<SettingName, string>> = {
  EXTRA_REDIRECT_URIS: '',
  WEB_ANALYTICS: 'off',
};

/** What the Worker reads as ordinary variables. SETUP_TOKEN is a secret, so it is not here. */
export const workerVariables = configurationNames.filter((name) => name !== 'SETUP_TOKEN');

/** An optional one that is not set is an empty text. */
export type Settings = Record<SettingName, string>;

type SettingsResult<Read> =
  | { state: 'ready'; settings: Read }
  | { state: 'absent' }
  /** Names only, because a value may be a secret in the wrong place. */
  | { state: 'incomplete' | 'invalid'; names: string[] };

const id = /^[0-9a-f]{32}$/;
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

function invalidForBackup(settings: BackupSettings): string[] {
  const names: string[] = [];
  if (!id.test(settings.CLOUDFLARE_ACCOUNT_ID)) names.push('CLOUDFLARE_ACCOUNT_ID');
  if (!uuid.test(settings.D1_DATABASE_ID)) names.push('D1_DATABASE_ID');
  if (!id.test(settings.BACKUPS_KV_ID)) names.push('BACKUPS_KV_ID');
  return names;
}

function invalidNames(settings: Settings): string[] {
  const configuration = readConfiguration(settings);
  const names = configuration.ok ? [] : configuration.invalidNames;
  if (!settings.PUBLIC_ORIGIN.startsWith('https://')) names.push('PUBLIC_ORIGIN');
  names.push(...invalidForBackup(settings));
  if (!id.test(settings.OAUTH_KV_ID)) names.push('OAUTH_KV_ID');
  // The app can write to its own namespace, so a backup there would not be safe from it.
  if (settings.BACKUPS_KV_ID === settings.OAUTH_KV_ID) names.push('BACKUPS_KV_ID');
  return [...new Set(names)];
}

type Environment = Record<string, string | undefined>;

function read<Name extends SettingName>(
  settingNames: readonly Name[],
  environment: Environment,
  invalidNames: (settings: Record<Name, string>) => string[],
): SettingsResult<Record<Name, string>> {
  // GitHub gives an empty text for a secret or variable that does not exist.
  const values = settingNames.map((name) => [name, environment[name]?.trim() ?? ''] as const);
  if (values.every(([, value]) => value === '')) return { state: 'absent' };
  const missing = values
    .filter(([name, value]) => value === '' && defaults[name] === undefined)
    .map(([name]) => name);
  if (missing.length > 0) return { state: 'incomplete', names: missing };

  const settings = Object.fromEntries(
    values.map(([name, value]) => [name, value || (defaults[name] ?? '')]),
  ) as Record<Name, string>;
  const names = invalidNames(settings);
  return names.length > 0 ? { state: 'invalid', names } : { state: 'ready', settings };
}

export const readSettings = (environment: Environment) =>
  read(settingNames, environment, invalidNames);

export const readBackupSettings = (environment: Environment) =>
  read(backupSettingNames, environment, invalidForBackup);

export function requireReady<Read>(result: SettingsResult<Read>): Read {
  if (result.state === 'ready') return result.settings;
  if (result.state === 'absent') {
    throw new Stopped('The production environment is not filled in yet.');
  }
  throw new Stopped(
    `The production environment is ${result.state}. Look at: ${result.names.join(', ')}.`,
  );
}

/**
 * Takes the owner's values out of the process, and returns all that was there. A program that
 * is started without an environment of its own would get what is left.
 */
export function takeEnvironment(from: NodeJS.ProcessEnv): Environment {
  const all = { ...from };
  for (const name of [...settingNames, 'GITHUB_TOKEN']) delete from[name];
  return all;
}

/**
 * What must never be printed, even while the environment is wrong or half filled in.
 * That leaves only WEB_ANALYTICS, because hiding `on` and `off` would spoil ordinary words.
 */
export function privateValues(environment: Record<string, string | undefined>): string[] {
  const values = settingNames
    .filter((name) => name !== 'WEB_ANALYTICS')
    .map((name) => environment[name]?.trim() ?? '');
  // A program may name only one of several addresses, or only the host of one.
  const addresses = [
    environment['PUBLIC_ORIGIN'] ?? '',
    ...(environment['EXTRA_REDIRECT_URIS'] ?? '').split(/\s+/),
  ];
  return [
    ...values,
    ...addresses,
    ...addresses.map((address) => URL.parse(address)?.hostname ?? ''),
  ];
}

/**
 * Tells whether the owner has changed a setting since the last deployment, without
 * saying what it is. It is kept in Cloudflare with the version, and never printed.
 */
export function settingsFingerprint(settings: Settings): string {
  const names = [...workerVariables, 'D1_DATABASE_ID', 'OAUTH_KV_ID'] as const;
  const live = names.map((name) => settings[name]);
  return createHash('sha256').update(JSON.stringify(live)).digest('hex').slice(0, 12);
}

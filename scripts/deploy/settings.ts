import { createHash } from 'node:crypto';
import { configurationNames, readConfiguration } from '#infrastructure/configuration.ts';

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

/** Every other one is needed. The app has a default for the time zone, which is wrong for most. */
const defaults: Partial<Record<SettingName, string>> = {
  EXTRA_REDIRECT_URIS: '',
  WEB_ANALYTICS: 'off',
};

/** What the Worker reads as ordinary variables. SETUP_TOKEN is a secret, so it is not here. */
export const workerVariables = configurationNames.filter((name) => name !== 'SETUP_TOKEN');

/** An optional one that is not set is an empty text. */
export type Settings = Record<SettingName, string>;

type SettingsResult =
  | { state: 'ready'; settings: Settings }
  | { state: 'absent' }
  /** Names only, because a value may be a secret in the wrong place. */
  | { state: 'incomplete' | 'invalid'; names: string[] };

const id = /^[0-9a-f]{32}$/;
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

function invalidNames(settings: Settings): string[] {
  const configuration = readConfiguration(settings);
  const names = configuration.ok ? [] : configuration.invalidNames;
  if (!settings.PUBLIC_ORIGIN.startsWith('https://')) names.push('PUBLIC_ORIGIN');
  if (!id.test(settings.CLOUDFLARE_ACCOUNT_ID)) names.push('CLOUDFLARE_ACCOUNT_ID');
  if (!uuid.test(settings.D1_DATABASE_ID)) names.push('D1_DATABASE_ID');
  if (!id.test(settings.OAUTH_KV_ID)) names.push('OAUTH_KV_ID');
  // The app can write to its own namespace, so a backup there would not be safe from it.
  if (!id.test(settings.BACKUPS_KV_ID) || settings.BACKUPS_KV_ID === settings.OAUTH_KV_ID) {
    names.push('BACKUPS_KV_ID');
  }
  return [...new Set(names)];
}

export function readSettings(environment: Record<string, string | undefined>): SettingsResult {
  // GitHub gives an empty text for a secret or variable that does not exist.
  const values = settingNames.map((name) => [name, environment[name]?.trim() ?? ''] as const);
  if (values.every(([, value]) => value === '')) return { state: 'absent' };
  const missing = values
    .filter(([name, value]) => value === '' && defaults[name] === undefined)
    .map(([name]) => name);
  if (missing.length > 0) return { state: 'incomplete', names: missing };

  const settings = Object.fromEntries(
    values.map(([name, value]) => [name, value || (defaults[name] ?? '')]),
  ) as Settings;
  const names = invalidNames(settings);
  return names.length > 0 ? { state: 'invalid', names } : { state: 'ready', settings };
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

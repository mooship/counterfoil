import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { experimental_readRawConfig, type Unstable_RawConfig } from 'wrangler';
import { readConfiguration } from '#infrastructure/configuration.ts';

/** The owner's list, as GitHub's `production` environment holds it. Every one is needed. */
export const settingNames = [
  'CLOUDFLARE_API_TOKEN',
  'CLOUDFLARE_ACCOUNT_ID',
  'D1_DATABASE_ID',
  'OAUTH_KV_ID',
  'BACKUPS_KV_ID',
  'SETUP_TOKEN',
  'TIME_ZONE',
  'PUBLIC_ORIGIN',
  'INSTANCE_NAME',
  'CONTACT_URL',
  'WEB_ANALYTICS',
] as const;

/** What the Worker reads as ordinary variables. SETUP_TOKEN is a secret, so it is not here. */
const workerVariables = [
  'INSTANCE_NAME',
  'PUBLIC_ORIGIN',
  'CONTACT_URL',
  'WEB_ANALYTICS',
  'TIME_ZONE',
] as const;

export type Settings = Record<(typeof settingNames)[number], string>;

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
  const missing = values.filter(([, value]) => value === '').map(([name]) => name);
  if (missing.length === settingNames.length) return { state: 'absent' };
  if (missing.length > 0) return { state: 'incomplete', names: missing };

  const settings = Object.fromEntries(values) as Settings;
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
  return [...values, URL.parse(environment['PUBLIC_ORIGIN'] ?? '')?.hostname ?? ''];
}

/** The repository's own configuration, with this instance's values in place of the placeholders. */
export function productionConfig(
  repository: string,
  settings: Settings,
  migrations: string,
): Unstable_RawConfig & { name: string } {
  const { rawConfig } = experimental_readRawConfig({
    config: resolve(repository, 'wrangler.jsonc'),
  });
  const [database] = rawConfig.d1_databases ?? [];
  if (!(rawConfig.name && rawConfig.main && rawConfig.assets?.directory && database)) {
    throw new Error('wrangler.jsonc has lost its name, main, assets or database');
  }
  return {
    ...rawConfig,
    name: rawConfig.name,
    // The file is written to a folder of its own, so its paths cannot be relative.
    main: resolve(repository, rawConfig.main),
    assets: { ...rawConfig.assets, directory: resolve(repository, rawConfig.assets.directory) },
    d1_databases: [
      { ...database, database_id: settings.D1_DATABASE_ID, migrations_dir: migrations },
    ],
    kv_namespaces: [{ binding: 'OAUTH_KV', id: settings.OAUTH_KV_ID }],
    vars: Object.fromEntries(workerVariables.map((name) => [name, settings[name]])),
    routes: [{ pattern: new URL(settings.PUBLIC_ORIGIN).hostname, custom_domain: true }],
  };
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

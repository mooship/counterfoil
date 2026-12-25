import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BUILD_OUTPUT_ROOT,
  getWorkerAssetsDir,
  getWorkerConfigPath,
} from '@cloudflare/build-output-utils';
import { type Settings, workerVariables } from './settings.ts';
import { Stopped } from './stopped.ts';

type Binding = { type: string; [name: string]: unknown };
/** The Worker's configuration, as the build writes it and as `cf` reads it. */
export type WorkerConfig = { name: string; env: Record<string, Binding>; domains?: string[] };

/** What was built, with this instance's values in place of the placeholders. */
export function fillIn(built: WorkerConfig, settings: Settings): WorkerConfig {
  const { DB, OAUTH_KV, WEB_ANALYTICS } = built.env;
  if (DB?.type !== 'd1' || OAUTH_KV?.type !== 'kv') {
    throw new Stopped('The build has lost its database or its storage.');
  }
  // The build makes the pages and their content policy, and the Worker does the rest.
  if (WEB_ANALYTICS?.type !== 'text' || WEB_ANALYTICS['value'] !== settings.WEB_ANALYTICS) {
    throw new Stopped('The app was not built with the WEB_ANALYTICS that the Worker would get.');
  }
  const env: WorkerConfig['env'] = {
    ...built.env,
    // Without its name, which is that of the placeholder.
    DB: { type: 'd1', id: settings.D1_DATABASE_ID },
    OAUTH_KV: { type: 'kv', id: settings.OAUTH_KV_ID },
  };
  for (const name of workerVariables) env[name] = { type: 'text', value: settings[name] };

  const secrets = Object.keys(env).filter((name) => env[name]?.type === 'secret');
  if (secrets.join() !== 'SETUP_TOKEN') {
    throw new Stopped(`SETUP_TOKEN has to be the only secret, and not: ${secrets.join(', ')}.`);
  }
  return { ...built, env, domains: [new URL(settings.PUBLIC_ORIGIN).hostname] };
}

const readBuilt = (repository: string) =>
  JSON.parse(readFileSync(getWorkerConfigPath(repository), 'utf8')) as WorkerConfig;

/** Stops if what was built cannot go live with these settings. */
export function checkBuild(repository: string, settings: Settings): void {
  fillIn(readBuilt(repository), settings);
}

/** Copies what was built to a private folder and fills it in there. The build stays as it is. */
export function writeOutput(repository: string, settings: Settings, folder: string): void {
  const config = getWorkerConfigPath(repository);
  cpSync(join(repository, BUILD_OUTPUT_ROOT), join(folder, BUILD_OUTPUT_ROOT), {
    recursive: true,
    filter: (path) => path !== config,
  });
  const filledIn = JSON.stringify(fillIn(readBuilt(repository), settings));
  writeFileSync(getWorkerConfigPath(folder), filledIn, { mode: 0o600 });
}

/** The page that should be live after this build. */
export const builtPage = (repository: string) =>
  readFileSync(join(getWorkerAssetsDir(repository), 'index.html'), 'utf8');

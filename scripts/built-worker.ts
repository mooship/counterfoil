import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type BuildOutputWorker, readBuildOutput } from '@cloudflare/build-output-utils';
import type { D1Database } from '@cloudflare/workers-types';
import { Miniflare, Response, resolveLocalBindings } from 'miniflare';
import { migrate } from './local-d1.ts';
import { readMigrations } from './migrations/history.ts';

/** Builds the app and the Worker as a release does. What comes out is what would be deployed. */
export async function buildForProduction(): Promise<BuildOutputWorker> {
  // A separate process without Vitest's variables, or Vite would build for tests.
  const { VITEST: _, ...environment } = process.env;
  execFileSync('pnpm', ['build'], {
    env: {
      ...environment,
      NODE_ENV: 'production',
      WEB_ANALYTICS: 'off',
      BUILD_LOG_LEVEL: 'warn',
    },
    // Or a warning of the build would be seen by nobody.
    stdio: 'inherit',
  });
  return (await readBuildOutput('.')).workers.default;
}

/** The built Worker with its own settings and an empty database, in the real Workers runtime. */
export async function serve(worker: BuildOutputWorker, values: Record<string, string>) {
  const { bundleDir, assetsDir } = worker;
  const { assets, exports: _, manifest, env: declared, ...settings } = worker.config;
  if (!(manifest && bundleDir && assetsDir))
    throw new Error('The build lacks a Worker or a client');

  // As when it runs locally, a value gets to the Worker only if the configuration declares it.
  const env = resolveLocalBindings(declared, {
    workerName: settings.name,
    localEnv: values,
    mode: undefined,
    remoteBindings: false,
    // About the optional ones.
    logger: { warn: () => {} },
  });
  const modules = Object.fromEntries(
    Object.entries(manifest.modules).map(([name, { type }]) => [
      name,
      { type, contents: readFileSync(join(bundleDir, name), 'utf8') },
    ]),
  );

  let logs: { level: string; message: string }[] = [];
  const runtime = new Miniflare({
    // Left alone, it asks Cloudflare where this computer is.
    cf: false,
    enableDevRegistry: false,
    logRequests: false,
    handleStructuredLogs: ({ level, message }) => logs.push({ level, message }),
    workers: [
      {
        config: {
          ...settings,
          env,
          manifest: { mainModule: manifest.mainModule, modules },
          assets: { ...assets, directory: assetsDir, hasUserWorker: true },
        },
        // No test reaches the network.
        dev: {
          outboundService: { type: 'fetcher', handler: () => new Response(null, { status: 502 }) },
        },
      },
    ],
  });
  // The same interface, from Miniflare's own copy of the types.
  const database = (await runtime.getD1Database('DB')) as unknown as D1Database;
  await migrate(database, readMigrations('migrations'));
  const root = await runtime.ready;
  return {
    database,
    fetch: (path: string, init?: Parameters<typeof runtime.dispatchFetch>[1]) =>
      runtime.dispatchFetch(new URL(path, root), init),
    getLogs: () => logs,
    clearLogs: () => {
      logs = [];
    },
    close: () => runtime.dispose(),
  };
}

export type BuiltServer = Awaited<ReturnType<typeof serve>>;

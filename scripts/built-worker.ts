import { execFileSync } from 'node:child_process';
import { cpSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type BuildOutputWorker, readBuildOutput } from '@cloudflare/build-output-utils';
import type { D1Database } from '@cloudflare/workers-types';
import { Miniflare, Response, resolveLocalBindings } from 'miniflare';
import { migrate } from './local-d1.ts';
import { readMigrations } from './migrations/history.ts';

/** Builds as a release does, with `WEB_ANALYTICS` as given in the build's environment. */
export function build(webAnalytics: string | undefined, stdio: 'inherit' | 'pipe' = 'inherit') {
  // A separate process without Vitest's variables, or Vite would build for tests.
  const { VITEST: _, WEB_ANALYTICS: __, ...environment } = process.env;
  execFileSync('pnpm', ['build'], {
    env: {
      ...environment,
      NODE_ENV: 'production',
      BUILD_LOG_LEVEL: 'warn',
      ...(webAnalytics !== undefined && { WEB_ANALYTICS: webAnalytics }),
    },
    // Inherited, or a warning of the build would be seen by nobody.
    stdio,
  });
}

/** What comes out is what would be deployed. It is kept, as the next build writes over it. */
export async function buildForProduction(
  into: string,
  webAnalytics: string | undefined,
): Promise<BuildOutputWorker> {
  build(webAnalytics);
  cpSync('.cloudflare/output', join(into, '.cloudflare/output'), { recursive: true });
  return (await readBuildOutput(into)).workers.default;
}

export type ServeOptions = {
  /** Where the database and KV are kept, to start from what is there. In memory if not given. */
  persist?: string;
  /** Told of each request that the Worker makes outwards, and answers with a status. */
  outbound?: (url: string) => number;
};

/** The built Worker with its own settings and an empty database, in the real Workers runtime. */
export async function serve(
  worker: BuildOutputWorker,
  values: Record<string, string>,
  { persist, outbound = () => 502 }: ServeOptions = {},
) {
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
    ...(persist !== undefined && { resourcePersistencePath: persist }),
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
          outboundService: {
            type: 'fetcher',
            handler: ({ url }) => new Response(null, { status: outbound(url) }),
          },
        },
      },
    ],
  });
  // The same interface, from Miniflare's own copy of the types.
  const database = async () => (await runtime.getD1Database('DB')) as unknown as D1Database;
  await migrate(await database(), readMigrations('migrations'));
  const root = await runtime.ready;
  const answers: Awaited<ReturnType<typeof runtime.dispatchFetch>>[] = [];
  return {
    /** For a test that has to put something in the library itself. */
    database,
    fetch: async (path: string, init?: Parameters<typeof runtime.dispatchFetch>[1]) => {
      const answer = await runtime.dispatchFetch(new URL(path, root), init);
      answers.push(answer);
      return answer;
    },
    getLogs: () => logs,
    clearLogs: () => {
      logs = [];
    },
    close: async () => {
      // Miniflare waits for every answer to arrive in full. One that nobody read may have stopped
      // halfway, and on Linux Node does not notice there that the server has gone (#96).
      const unread = answers.filter(({ body, bodyUsed }) => body && !bodyUsed && !body.locked);
      // One that failed cannot be cancelled, and is no reason to leave the server running.
      await Promise.allSettled(unread.map(({ body }) => body?.cancel()));
      await runtime.dispose();
    },
  };
}

export type BuiltServer = Awaited<ReturnType<typeof serve>>;

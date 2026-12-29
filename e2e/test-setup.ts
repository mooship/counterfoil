/*
 * What the journeys share. Every test has its own instance: the built Worker in the real Workers
 * runtime, on a port of its own, with a database copied from one that has only been migrated. A
 * test signs in with a passkey where that is its subject, and otherwise a session is put straight
 * into its database. Neither the browser nor the Worker reaches the network.
 */
import { randomBytes } from 'node:crypto';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type BuildOutputWorker, readBuildOutput } from '@cloudflare/build-output-utils';
import { type BrowserContext, test as base, expect, type Page } from '@playwright/test';
import { createUseCases } from '#application/in-memory/use-cases.ts';
import { createSecrets } from '#infrastructure/auth/secrets.ts';
import { sha256 } from '#infrastructure/sha-256.ts';
import { createUuidV7 } from '#infrastructure/uuid-v7.ts';
import {
  type BuiltServer,
  buildForProduction,
  type ServeOptions,
  serve,
} from '../scripts/built-worker.ts';
import { serveOnThisComputer } from '../scripts/pwa/behind.ts';
import { answerFromWorker } from '../scripts/sign-in/secure-origin.ts';
import { createD1Storage } from '../scripts/storage/storage-under-test.ts';

export { expect } from '@playwright/test';

const kept = fileURLToPath(new URL('../node_modules/.cache/e2e', import.meta.url));
const buildFolder = join(kept, 'build');
const template = join(kept, 'database');

const valuesWith = (setupToken: string) => ({
  INSTANCE_NAME: 'Stubs',
  CONTACT_URL: 'https://example.com/contact',
  WEB_ANALYTICS: 'off',
  TIME_ZONE: 'UTC',
  SETUP_TOKEN: setupToken,
});

const newSetupToken = () => randomBytes(32).toString('base64');

/** Builds as a release does, and migrates the database that each test gets a copy of. */
export async function prepare(): Promise<void> {
  rmSync(kept, { recursive: true, force: true });
  const worker = await buildForProduction(buildFolder, undefined);
  const values = { ...valuesWith(newSetupToken()), PUBLIC_ORIGIN: 'http://localhost' };
  await (await serve(worker, values, { persist: template })).close();
}

/** A Worker of its own on a copy of the migrated database, served as `start` does it. */
async function createInstance<Server extends Pick<BuiltServer, 'database'>>(
  start: (
    worker: BuildOutputWorker,
    values: Record<string, string>,
    options: ServeOptions,
  ) => Promise<Server & { close(): Promise<void> }>,
) {
  const worker = (await readBuildOutput(buildFolder)).workers.default;
  const folder = mkdtempSync(join(tmpdir(), 'counterfoil-journey-'));
  cpSync(template, folder, { recursive: true });
  const setupToken = newSetupToken();
  /** What the Worker asked for outside, each of which was refused. */
  const outbound: string[] = [];
  const server = await start(worker, valuesWith(setupToken), {
    persist: folder,
    // Not a status that is tried again, which would only take time.
    outbound: (url) => {
      outbound.push(url);
      return 403;
    },
  });
  const database = await server.database();
  const storage = createD1Storage(database);
  return {
    server,
    setupToken,
    outbound,
    database,
    /** For what a test needs in the library before it begins. */
    library: createUseCases({
      ...storage,
      newId: createUuidV7({
        now: Date.now,
        randomBytes: (length) => crypto.getRandomValues(new Uint8Array(length)),
      }),
      now: () => new Date(),
      hash: sha256,
      configuredTimeZone: 'UTC',
    }),
    async close() {
      await server.close();
      rmSync(folder, { recursive: true });
    },
  };
}

async function startInstance() {
  const instance = await createInstance((worker, values, options) =>
    serveOnThisComputer(worker, values, 0, options),
  );
  return { ...instance, origin: instance.server.origin };
}

export type Instance = Awaited<ReturnType<typeof startInstance>>;

/** An address with HTTPS, as an owner's instance has, so that cookies are as they are there. */
const SECURE_ORIGIN = 'https://stubs.example';

/**
 * An instance that `context` finds at its secure address, with no server of the computer between.
 * Notes what the browser asked for and what it wrote as errors, and the Worker's log.
 */
export async function startSecureInstance(context: BrowserContext) {
  const instance = await createInstance((worker, values, options) =>
    serve(worker, { ...values, PUBLIC_ORIGIN: SECURE_ORIGIN }, options),
  );
  const addresses: string[] = [];
  const errors: string[] = [];
  context.on('weberror', (error) => errors.push(error.error().message));
  context.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  context.on('request', (request) => addresses.push(request.url()));
  await context.route(`${SECURE_ORIGIN}/**`, (route) => answerFromWorker(route, instance.server));
  return {
    ...instance,
    origin: SECURE_ORIGIN,
    addresses,
    errors,
    fetch: instance.server.fetch,
    log: () => JSON.stringify(instance.server.getLogs()),
    async close() {
      // Or a request on its way would find no server.
      for (const page of context.pages()) await page.goto('about:blank');
      await context.unrouteAll({ behavior: 'wait' });
      await instance.close();
    },
  };
}

const LOOPBACK = new Set(['localhost', '127.0.0.1']);

export const isOnThisComputer = (url: URL) => LOOPBACK.has(url.hostname);

/**
 * A notice, and no error: a size was seen to change again while it was being reported, and is
 * reported at the next frame. WebKit says it of the bar of tabs as the app opens, where
 * `measureBar` (src/client/frame/keep-clear.ts) is first told of a bar that is not laid out yet.
 */
const LATE_SIZE = 'ResizeObserver loop completed with undelivered notifications.';

/** Keeps a browser on this computer, and notes what it should not have said or asked. */
export async function watch(context: BrowserContext) {
  const problems: string[] = [];
  const outside: string[] = [];
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (isOnThisComputer(url)) return route.fallback();
    outside.push(url.href);
    return route.abort();
  });
  context.on('weberror', (error) => {
    const { message } = error.error();
    if (message !== LATE_SIZE) problems.push(message);
  });
  context.on('console', (message) => {
    // An answer such as 401 before signing in is logged by the browser itself.
    if (message.type() !== 'error' || message.text().startsWith('Failed to load resource')) return;
    problems.push(message.text());
  });
  context.on('response', (response) => {
    if (response.status() >= 500) problems.push(`${response.status()} ${response.url()}`);
  });
  return { problems, outside };
}

type Fixtures = {
  instance: Instance;
  secure: Awaited<ReturnType<typeof startSecureInstance>>;
  watched: Awaited<ReturnType<typeof watch>>;
};

export const test = base.extend<Fixtures>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads what a fixture needs from here.
  instance: async ({}, use) => {
    const instance = await startInstance();
    await use(instance);
    await instance.close();
  },
  secure: async ({ context }, use) => {
    const secure = await startSecureInstance(context);
    await use(secure);
    await secure.close();
  },
  baseURL: async ({ instance }, use) => use(instance.origin),
  watched: [
    async ({ context }, use) => {
      const watched = await watch(context);
      await use(watched);
      expect(watched).toEqual({ problems: [], outside: [] });
    },
    { auto: true },
  ],
});

/** A passkey and a session of it put straight into the database, and the cookie in the browser. */
export async function seedSession(context: BrowserContext, instance: Instance): Promise<void> {
  const secrets = createSecrets(instance.setupToken);
  const token = secrets.newToken();
  const now = Date.now();
  await instance.database.batch([
    instance.database
      .prepare(
        `INSERT INTO passkeys (id, name, credential_id, public_key, counter, transports, created_at, updated_at)
        VALUES ('seeded passkey', 'Seeded', 'seeded', 'AAAA', 0, '[]', ?, ?)`,
      )
      .bind(now, now),
    instance.database
      .prepare(
        `INSERT INTO sessions (id, token_hash, passkey_id, expires_at, created_at, updated_at)
        VALUES ('seeded session', ?, 'seeded passkey', ?, ?, ?)`,
      )
      .bind(await secrets.hash(token), now + 24 * 60 * 60 * 1000, now, now),
  ]);
  await context.addCookies([
    { name: 'session', value: token, domain: 'localhost', path: '/', httpOnly: true },
  ]);
}

/** The first passkey, added on the page for setup. */
export async function setUpPasskey(
  page: Page,
  instance: Pick<Instance, 'origin' | 'setupToken'>,
): Promise<void> {
  await page.goto(`${instance.origin}/setup`);
  await page.getByLabel('Setup token').fill(instance.setupToken);
  await page.getByLabel('Name for this passkey').fill('Test device');
  await page.getByRole('button', { name: 'Add passkey' }).click();
  await expect(page.getByRole('heading', { name: 'Your passkey is ready' })).toBeVisible();
}

export async function signIn(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Stubs' })).toBeVisible();
}

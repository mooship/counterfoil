import type { D1Database } from '@cloudflare/workers-types';
import { createApi, type LogEntry } from '#api/api.ts';
import type { LibraryPorts } from '#api/library/routes.ts';
import { createInMemoryCatalogue } from '#application/in-memory/catalogue.ts';
import { createInMemoryImages } from '#application/in-memory/images.ts';
import type { CallingApp } from '#application/ports/connected-apps.ts';
import { createChallenges } from '#infrastructure/auth/challenges.ts';
import { createPasskeyCeremony } from '#infrastructure/auth/passkey-ceremony.ts';
import { createSecrets } from '#infrastructure/auth/secrets.ts';
import { systemClock } from '#infrastructure/catalogue/system-clock.ts';
import { createD1BackupRecords } from '#infrastructure/d1/backup-records.ts';
import { createD1ChangeLog } from '#infrastructure/d1/change-log.ts';
import { createD1ConnectedAppStore } from '#infrastructure/d1/connected-app-store.ts';
import { createD1DatabaseProbe } from '#infrastructure/d1/database-probe.ts';
import { createD1JobStore } from '#infrastructure/d1/job-store.ts';
import { createD1Library } from '#infrastructure/d1/library.ts';
import { createD1LibraryCopy } from '#infrastructure/d1/library-copy.ts';
import { createD1LibraryDeletion } from '#infrastructure/d1/library-deletion.ts';
import { createD1LibraryImport } from '#infrastructure/d1/library-import.ts';
import { createD1PreferenceStore } from '#infrastructure/d1/preference-store.ts';
import { createD1SeasonStore } from '#infrastructure/d1/season-store.ts';
import { createD1SignInStore } from '#infrastructure/d1/sign-in-store.ts';
import { createD1Taste } from '#infrastructure/d1/taste.ts';
import { createOAuth } from '#infrastructure/oauth/provider.ts';
import { sha256 } from '#infrastructure/sha-256.ts';
import { createUuidV7 } from '#infrastructure/uuid-v7.ts';
import { createMcp } from '#mcp/answer.ts';
import type { McpPorts } from '#mcp/tool.ts';
import { createMemoryKv } from '../connect/memory-kv.ts';
import { openLocalDatabases } from '../local-d1.ts';
import { readMigrations } from '../migrations/history.ts';
import { type Authenticator, createAuthenticator } from './authenticator.ts';

export const publicOrigin = 'https://stubs.example';
export const setupToken = 'an+invented+setup+token+for+the+tests+00001=';
export const rotatedToken = 'another+invented+setup+token+for+tests+0002=';
const site = { origin: publicOrigin, rpId: 'stubs.example' };

const tables = [
  'connected_apps',
  'recent_registrations',
  'sessions',
  'passkeys',
  'used_challenges',
  'used_setup_tokens',
  'setup_reopenings',
  'deletions',
];

export async function openDatabase() {
  const { databases, close } = await openLocalDatabases(['DB']);
  const { d1, migrate } = databases.DB;
  await migrate(readMigrations('migrations'));
  return {
    d1,
    close,
    empty: async () => {
      await d1.batch(tables.map((table) => d1.prepare(`DELETE FROM ${table}`)));
    },
  };
}

/** The API as `worker.ts` puts it together, with a clock that a test can move. */
export function createInstance(
  d1: D1Database,
  options: {
    token?: string;
    origin?: string;
    catalogues?: LibraryPorts['catalogues'];
    loadPage?: () => Promise<string>;
  } = {},
) {
  const origin = options.origin ?? publicOrigin;
  const logs: LogEntry[] = [];
  const attempts: string[] = [];
  const callers: CallingApp[] = [];
  let time = Date.UTC(2026, 11, 24);
  let allowAttempt = async () => true;
  const newId = createUuidV7({
    now: () => time,
    randomBytes: (length) => crypto.getRandomValues(new Uint8Array(length)),
  });
  const now = () => new Date(time);
  const { kv, writes, keys } = createMemoryKv(() => time);
  const apps = createD1ConnectedAppStore(d1);
  const library: LibraryPorts & McpPorts = {
    library: createD1Library(d1, newId),
    changeLog: createD1ChangeLog(d1),
    taste: createD1Taste(d1),
    seasons: createD1SeasonStore(d1, newId),
    catalogues: options.catalogues ?? {
      wikidata: createInMemoryCatalogue([]),
      tvmaze: createInMemoryCatalogue([], { id: 'tvmaze' }),
    },
    newId,
    now,
    hash: sha256,
    preferences: createD1PreferenceStore(d1),
    configuredTimeZone: 'UTC',
  };
  const answerMcp = createMcp(library);
  const oauth = createOAuth({
    publicOrigin: origin,
    kv,
    apps,
    redirectUris: ['https://app.example/callback'],
    now,
    hash: sha256,
    answerMcp: (request, app, note) => {
      callers.push(app);
      return answerMcp(request, app, note);
    },
  });
  const api = createApi({
    instance: {
      instanceName: 'Stubs',
      publicOrigin: origin,
      sourceUrl: 'https://github.com/mooship/counterfoil',
      library,
      settings: {
        ...library,
        jobs: createD1JobStore(d1),
        backups: createD1BackupRecords(d1),
      },
      health: { database: createD1DatabaseProbe(d1), timer: systemClock },
      copy: createD1LibraryCopy(d1),
      deletion: createD1LibraryDeletion(d1),
      imports: createD1LibraryImport(d1, newId),
      images: createInMemoryImages(),
      oauth,
      loadPage: options.loadPage ?? (async () => '<!doctype html><div id="root"></div>'),
      ports: {
        apps,
        authorisation: oauth,
        store: createD1SignInStore(d1),
        ceremony: createPasskeyCeremony({ instanceName: 'Stubs', publicOrigin: origin }),
        challenges: createChallenges(options.token ?? setupToken),
        secrets: createSecrets(options.token ?? setupToken),
        newId,
        now,
      },
      allowAttempt: (key) => {
        attempts.push(key);
        return allowAttempt();
      },
      allowMcpRequest: (key) => {
        attempts.push(key);
        return allowAttempt();
      },
    },
    log: (entry) => logs.push(entry),
    now: () => time,
    newRequestId: () => 'request-1',
  });

  async function send(
    method: string,
    path: string,
    {
      body,
      cookie,
      headers,
    }: { body?: unknown; cookie?: string; headers?: Record<string, string> } = {},
  ) {
    return api.request(path, {
      method,
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
        ...(cookie === undefined ? {} : { Cookie: cookie }),
        ...Object.fromEntries(new Headers(headers)),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  const askFor = async (path: string, request?: { body?: unknown; cookie?: string }) => {
    const response = await send('POST', path, request);
    if (!response.ok) throw new Error(`${path} answered ${response.status}`);
    const { options } = (await response.json()) as { options: { challenge: string } };
    return options;
  };

  return {
    logs,
    attempts,
    /** The library that the API and the MCP server write to, for a test to watch. */
    library: library.library,
    /** What the MCP server was told of each app that got through to it. */
    callers,
    kv,
    kvWrites: writes,
    kvKeys: keys,
    /** As an app or a browser asks, with nothing added. */
    request: (path: string, init?: RequestInit) => api.request(path, init),
    send,
    askFor,
    now: () => time,
    pass(milliseconds: number) {
      time += milliseconds;
    },
    limitWith(limit: () => Promise<boolean>) {
      allowAttempt = limit;
    },

    async setUp(device: Authenticator, name = 'Phone') {
      const token = options.token ?? setupToken;
      const asked = await askFor('/api/auth/setup/options', { body: { token, name } });
      return send('POST', '/api/auth/setup', { body: { token, name, answer: device.make(asked) } });
    },

    /** Adds `added` in the session of `cookie`, confirmed with `owner`. */
    async addPasskey(cookie: string, owner: Authenticator, added: Authenticator, name: string) {
      const proof = owner.prove(await askFor('/api/passkeys/addition-options', { cookie }));
      const asked = await askFor('/api/passkeys/options', { cookie, body: { proof } });
      return send('POST', '/api/passkeys', { cookie, body: { name, answer: added.make(asked) } });
    },

    /** Signs in and returns the cookie that the browser would send from then on. */
    async signIn(device: Authenticator): Promise<string> {
      const proof = device.prove(await askFor('/api/auth/sign-in/options'));
      const response = await send('POST', '/api/auth/sign-in', { body: { proof } });
      if (!response.ok) throw new Error(`Signing in answered ${response.status}`);
      return cookieFrom(response);
    },
  };
}

export type Instance = ReturnType<typeof createInstance>;

/**
 * Puts a passkey and a session for it straight into the database, for tests that are
 * about what comes after. Returns the cookie of the session.
 */
export async function seedPasskey(
  d1: D1Database,
  device: Authenticator,
  { name, now }: { name: string; now: number },
) {
  const challenge = 'AAAA';
  const ceremony = createPasskeyCeremony({ instanceName: 'Stubs', publicOrigin });
  const passkey = await ceremony.checkNew(device.make({ challenge }), challenge);
  if (!passkey) throw new Error('The device made no good passkey');
  const secrets = createSecrets(setupToken);
  const token = secrets.newToken();
  await d1.batch([
    d1
      .prepare(
        `INSERT INTO passkeys (id, name, credential_id, public_key, counter, transports, created_at, updated_at)
        VALUES (?, ?, ?, ?, 0, '[]', ?, ?)`,
      )
      .bind(`passkey ${name}`, name, passkey.credentialId, passkey.publicKey, now, now),
    d1
      .prepare(
        `INSERT INTO sessions (id, token_hash, passkey_id, expires_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        `session ${name}`,
        await secrets.hash(token),
        `passkey ${name}`,
        now + 24 * 60 * 60 * 1000,
        now,
        now,
      ),
  ]);
  return { id: `passkey ${name}`, cookie: `__Host-session=${token}` };
}

export function cookieFrom(response: Response): string {
  return response.headers.get('Set-Cookie')?.split(';')[0] ?? '';
}

export async function errorCode(response: Response): Promise<string | undefined> {
  const body = (await response.json()) as { error?: { code: string } };
  return body.error?.code;
}

export const newDevice = () => createAuthenticator(site);

/** What docs/recovering-access.md does, with a test's clock in place of the database's. */
export async function reopenSetup(d1: D1Database, now: number) {
  await d1
    .prepare("INSERT OR REPLACE INTO setup_reopenings (id, created_at) VALUES ('reopened', ?)")
    .bind(now)
    .run();
}

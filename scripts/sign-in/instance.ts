import type { D1Database } from '@cloudflare/workers-types';
import { createApi, type LogEntry } from '#api/api.ts';
import { createPasskeyCeremony } from '#infrastructure/auth/passkey-ceremony.ts';
import { createSecrets } from '#infrastructure/auth/secrets.ts';
import { createD1SignInStore } from '#infrastructure/d1/sign-in-store.ts';
import { createUuidV7 } from '#infrastructure/uuid-v7.ts';
import { openLocalDatabases } from '../local-d1.ts';
import { readMigrations } from '../migrations/history.ts';
import { type Authenticator, createAuthenticator } from './authenticator.ts';

const publicOrigin = 'https://stubs.example';
export const setupToken = 'an-invented-token-of-32-characters';
const site = { origin: publicOrigin, rpId: 'stubs.example' };

const signInTables = ['sessions', 'passkeys', 'auth_challenges', 'setup_reopenings'];

export async function openDatabase() {
  const { databases, close } = await openLocalDatabases(['DB']);
  const { d1, migrate } = databases.DB;
  await migrate(readMigrations('migrations'));
  return {
    d1,
    close,
    empty: async () => {
      await d1.batch(signInTables.map((table) => d1.prepare(`DELETE FROM ${table}`)));
    },
  };
}

/** The API as `worker.ts` puts it together, with a clock that a test can move. */
export function createInstance(d1: D1Database, options: { token?: string; origin?: string } = {}) {
  const origin = options.origin ?? publicOrigin;
  const logs: LogEntry[] = [];
  const attempts: string[] = [];
  let time = Date.UTC(2026, 11, 24);
  let allowAttempt = async () => true;
  const api = createApi({
    instance: {
      publicOrigin: origin,
      signIn: {
        store: createD1SignInStore(d1),
        ceremony: createPasskeyCeremony({ instanceName: 'Stubs', publicOrigin: origin }),
        secrets: createSecrets(options.token ?? setupToken),
        newId: createUuidV7({
          now: () => time,
          randomBytes: (length) => crypto.getRandomValues(new Uint8Array(length)),
        }),
        now: () => new Date(time),
      },
      allowAttempt: (key) => {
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
      const asked = await askFor('/api/auth/setup/options', { body: { token } });
      return send('POST', '/api/auth/setup', { body: { token, name, answer: device.make(asked) } });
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

export function cookieFrom(response: Response): string {
  return response.headers.get('Set-Cookie')?.split(';')[0] ?? '';
}

export async function errorCode(response: Response): Promise<string | undefined> {
  const body = (await response.json()) as { error?: { code: string } };
  return body.error?.code;
}

export const newDevice = () => createAuthenticator(site);

/** The statement in docs/recovering-access.md, with a test's clock in place of the database's. */
export async function reopenSetup(d1: D1Database, now: number) {
  await d1
    .prepare("INSERT OR REPLACE INTO setup_reopenings (id, created_at) VALUES ('reopened', ?)")
    .bind(now)
    .run();
}

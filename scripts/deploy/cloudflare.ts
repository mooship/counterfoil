import { setTimeout as sleep } from 'node:timers/promises';
import { Stopped } from './stopped.ts';

export type Row = Record<string, unknown>;
export type Query = (sql: string, parameters?: readonly unknown[]) => Promise<Row[]>;

type Answer = {
  success?: boolean;
  result?: unknown;
  errors?: { code?: number; message?: string }[];
  result_info?: { cursor?: string };
};

type Deployment = { versions: { version_id: string; percentage: number }[] };
type Version = {
  id: string;
  number: number;
  annotations?: Record<string, string>;
  /** `id` is the older name of the same. */
  resources?: { bindings?: { type: string; database_id?: string; id?: string }[] };
};
type Account = { accountId: string; token: string };
type Network = { fetch: typeof fetch; wait: (milliseconds: number) => Promise<void> };

const ATTEMPTS = 4;

/** Cloudflare's code for a Worker that does not exist. Any other refusal must not pass for one. */
const NO_SUCH_WORKER = 10007;

export const network: Network = { fetch, wait: (milliseconds) => sleep(milliseconds) };

class CloudflareError extends Stopped {
  readonly codes: (number | undefined)[];
  constructor(what: string, status: number, errors: Answer['errors'] = []) {
    // Codes and Cloudflare's own words, never what was sent.
    const reasons = errors.map(({ code, message }) => `${message} [${code}]`).join('; ');
    super(`Cloudflare refused to ${what} (${status}). ${reasons}`.trim());
    this.codes = errors.map(({ code }) => code);
  }
}

/** The parts of Cloudflare's API that a deployment reads, and the backups that it writes. */
export function createCloudflare({ accountId, token }: Account, { fetch, wait }: Network) {
  const root = `https://api.cloudflare.com/client/v4/accounts/${accountId}`;

  async function send(what: string, path: string, init: RequestInit = {}): Promise<Response> {
    for (let attempt = 1; ; attempt += 1) {
      const response = await fetch(`${root}${path}`, {
        ...init,
        headers: { Authorization: `Bearer ${token}`, ...init.headers },
        signal: AbortSignal.timeout(20_000),
      }).catch(() => undefined);
      if (response && response.status < 500 && response.status !== 429) return response;
      if (attempt === ATTEMPTS) {
        if (!response) throw new Stopped(`Cloudflare could not be reached to ${what}.`);
        throw new CloudflareError(what, response.status);
      }
      // Everything asked for here can safely be asked for twice.
      await wait(attempt * 2_000);
    }
  }

  async function ask(what: string, path: string, init?: RequestInit): Promise<Answer> {
    const response = await send(what, path, init);
    const answer = (await response.json().catch(() => ({}))) as Answer;
    if (!(response.ok && answer.success)) {
      throw new CloudflareError(what, response.status, answer.errors);
    }
    return answer;
  }

  return {
    database(databaseId: string) {
      const path = `/d1/database/${databaseId}`;
      const query: Query = async (sql, parameters = []) => {
        const { result } = await ask('read the database', `${path}/query`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sql, params: parameters }),
        });
        const [first] = result as { results?: Row[] }[];
        if (!first?.results) throw new Stopped('Cloudflare answered a query without any result.');
        return first.results;
      };
      return {
        query,
        async name(): Promise<string> {
          const { result } = await ask('describe the database', path);
          const { name } = result as { name?: string };
          if (!name) throw new Stopped('Cloudflare gave no name for the database.');
          return name;
        },
        async bookmark(): Promise<string> {
          const { result } = await ask('give a bookmark', `${path}/time_travel/bookmark`);
          const { bookmark } = result as { bookmark?: string };
          if (!bookmark) throw new Stopped('Cloudflare gave no bookmark for the database.');
          return bookmark;
        },
      };
    },

    storage(namespaceId: string) {
      const path = `/storage/kv/namespaces/${namespaceId}`;
      const valuePath = (key: string) => `${path}/values/${encodeURIComponent(key)}`;
      return {
        async put(key: string, value: string): Promise<void> {
          await ask('store a value beside the backups', valuePath(key), {
            method: 'PUT',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: value,
          });
        },
        async get(key: string): Promise<string | undefined> {
          const response = await send('read the backup', valuePath(key));
          if (response.status === 404) return undefined;
          if (!response.ok) throw new CloudflareError('read the backup', response.status);
          return response.text();
        },
        async list(prefix: string): Promise<string[]> {
          const keys: string[] = [];
          let cursor = '';
          do {
            const search = new URLSearchParams({ prefix, ...(cursor && { cursor }) });
            const answer = await ask('list the backups', `${path}/keys?${search}`);
            keys.push(...(answer.result as { name: string }[]).map(({ name }) => name));
            cursor = answer.result_info?.cursor ?? '';
          } while (cursor);
          return keys;
        },
        async remove(key: string): Promise<void> {
          await ask('remove an old backup', valuePath(key), { method: 'DELETE' });
        },
      };
    },

    /** The latest first. None at all if the Worker does not exist yet. */
    async deployments(worker: string): Promise<Deployment[]> {
      try {
        const { result } = await ask(
          'list the deployments',
          `/workers/scripts/${worker}/deployments?per_page=20`,
        );
        return (result as { deployments: Deployment[] }).deployments;
      } catch (error) {
        if (error instanceof CloudflareError && error.codes.includes(NO_SUCH_WORKER)) return [];
        throw error;
      }
    },

    async version(worker: string, versionId: string): Promise<Version> {
      const { result } = await ask(
        'describe a version',
        `/workers/scripts/${worker}/versions/${versionId}`,
      );
      return result as Version;
    },

    /** The Worker that has this hostname as its custom domain, if any has. */
    async workerAt(hostname: string): Promise<string | undefined> {
      const { result } = await ask(
        'look up the hostname',
        `/workers/domains?${new URLSearchParams({ hostname })}`,
      );
      const domains = result as { hostname: string; service: string }[];
      return domains.find((domain) => domain.hostname === hostname)?.service;
    },
  };
}

export type Cloudflare = ReturnType<typeof createCloudflare>;
export type Storage = ReturnType<Cloudflare['storage']>;

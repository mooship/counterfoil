import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { D1Database } from '@cloudflare/workers-types';
import { securityHeaders } from '#api/security-headers.ts';
import { statementsIn } from '../migrations/sql.ts';
import { DATABASE_TIME, queryLocally } from './backup.ts';

export type Binding = { name: string; type: string; text?: string; [key: string]: unknown };

/** What `cf` sends with an upload, as far as anything here depends on it. */
export type Upload = {
  bindings: Binding[];
  annotations?: Record<string, string>;
  assets?: { config?: { _headers?: string } };
  [name: string]: unknown;
};

type Version = {
  id: string;
  number: number;
  message: string | undefined;
  /** Whose code it is, which a change in the dashboard leaves as it was. */
  commit: string | undefined;
  /** The names of those that came with the upload. */
  secrets: string[];
  setupToken: string | undefined;
  upload: Upload;
  page: string | undefined;
};

/** A refusal, in the form that Cloudflare gives it. */
export class Refusal extends Error {
  readonly status: number;
  readonly code: number;
  constructor(status: number, code: number, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const bookmark = '00000085-0000024c-00004c6d-8e61117bf38d7adb71b934ebbf891683';
/** What every database here is called. */
const databaseName = 'counterfoil-practice';
const uuidFor = (number: number) => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const jwt = `a.${Buffer.from(JSON.stringify({ exp: 4_000_000_000 })).toString('base64')}.b`;
const notThere = () => new Refusal(404, 10007, 'This Worker does not exist on your account.');

const json = (result: unknown, status = 200, errors: unknown[] = []) =>
  Response.json({ success: status < 400, result, errors, messages: [] }, { status });

/** The headers that a `_headers` file gives to every path. */
function headersIn(file: string | undefined): Record<string, string> {
  const rules = /^\/\*\n((?: {2}.+\n)+)/m.exec(file ?? '')?.[1] ?? '';
  return Object.fromEntries(
    rules
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const colon = line.indexOf(':');
        return [line.slice(2, colon), line.slice(colon + 2)];
      }),
  );
}

type Options = {
  d1: D1Database;
  token: string;
  worker: string;
  origin: string;
  /** The IDs of what exists in the account. */
  resources: string[];
  /** What the database says the time is. */
  now?: () => number;
};

/**
 * One Cloudflare account and the site that it serves, around a real local D1, with nothing real
 * in it. It answers what this deployment asks and what `cf` asks. Whatever else is asked for is
 * refused, so a `cf` that begins to do more is noticed.
 */
export function createStandIn(options: Options) {
  const { d1, token, worker, origin, resources, now = Date.now } = options;
  const query = queryLocally(d1);
  const kv = new Map<string, string>();
  const versions: Version[] = [];
  /** Version numbers, the latest first. */
  const deployed: number[] = [];
  /** What changed something, in order. */
  const events: string[] = [];
  /** Everything that was asked for, but not what was sent along. */
  const requests: string[] = [];
  const site = {
    worker: undefined as string | undefined,
    /** The ones that lead to the Worker. Each deployment replaces them all. */
    hostnames: [new URL(origin).hostname],
    schedules: [] as { cron: string }[],
    resolves: false,
  };
  let lastChangedBy = 'wrangler';
  const files = new Map<string, string>();
  let pageHash = '';
  const faults = {
    storePart: (_key: string) => false,
    removals: false,
    changeStored: (_key: string, value: string) => value,
    deployStopsAt: undefined as 'upload' | 'too late' | 'hostname' | 'schedule' | undefined,
    /** The settings that belong to no version, such as those of the logs, are refused. */
    otherSettings: false,
    rollback: false,
    brokenCommits: new Set<string>(),
    duringRead: async (_sql: string) => {},
    /** What Cloudflare's API is too busy for. */
    busy: (_path: string) => false,
    /** What was deleted by hand. */
    missingResources: new Set<string>(),
  };

  const find = (number: number | undefined) => versions.find((one) => one.number === number);
  const serving = () => find(deployed[0]);

  function addVersion(upload: Upload, page?: string): Version {
    const number = versions.length + 1;
    const secrets = upload.bindings.filter(({ type }) => type === 'secret_text');
    const message = upload.annotations?.['workers/message'];
    const version = {
      id: uuidFor(number),
      number,
      message,
      commit: message ? /^commit (\w+)/.exec(message)?.[1] : serving()?.commit,
      secrets: secrets.map(({ name }) => name),
      setupToken:
        secrets.find(({ name }) => name === 'SETUP_TOKEN')?.text ?? versions.at(-1)?.setupToken,
      upload,
      page,
    };
    versions.push(version);
    return version;
  }

  function upload(sent: Upload, page: string | undefined): Version {
    if (faults.deployStopsAt === 'upload') throw new Refusal(400, 10021, 'Not possible');
    for (const { name, type, namespace_id, database_id } of sent.bindings) {
      const id = String(type === 'd1' ? database_id : namespace_id);
      const isHeld = type === 'd1' || type === 'kv_namespace';
      if (isHeld && (!resources.includes(id) || faults.missingResources.has(id))) {
        throw new Refusal(400, 10041, `What the binding ${name} needs was not found.`);
      }
      if (type === 'inherit' && !versions.at(-1)?.setupToken) {
        throw new Refusal(400, 10057, `inherit binding '${name}' is invalid`);
      }
    }
    return addVersion(sent, page);
  }

  function release(versionId: string, isForced: boolean): void {
    const version = versions.find(({ id }) => id === versionId);
    if (!version) throw new Refusal(404, 10008, 'There is no such version.');
    if (version.number === versions.length) {
      events.push('go live');
      lastChangedBy = 'wrangler';
    } else {
      if (faults.rollback) throw new Refusal(400, 10000, 'Not possible');
      if (version.setupToken !== serving()?.setupToken && !isForced) {
        throw new Refusal(400, 10220, 'The following secrets have changed: SETUP_TOKEN');
      }
    }
    deployed.unshift(version.number);
  }

  function setHostnames(hostnames: string[]): void {
    site.worker = worker;
    site.hostnames = hostnames;
  }

  function setSchedules(schedules: { cron: string }[]): void {
    if (faults.deployStopsAt === 'schedule') {
      throw new Refusal(400, 10072, 'You have exceeded the limit of 5 cron triggers');
    }
    site.schedules = schedules;
  }

  /** As somebody does by hand in the dashboard, which makes a version without a message. */
  function changeInDashboard(change: { token?: string; variables?: Record<string, string> }) {
    const from = serving();
    if (!from) throw notThere();
    const { annotations: _, ...upload } = from.upload;
    const bindings = upload.bindings.map((one) => {
      const value = change.variables?.[one.name];
      return value === undefined ? one : { ...one, text: value };
    });
    const version = addVersion({ ...upload, bindings }, from.page);
    version.setupToken = change.token ?? from.setupToken;
    deployed.unshift(version.number);
    lastChangedBy = 'dash';
  }

  async function answerQuery(request: Request): Promise<Response> {
    const { sql, params } = (await request.json()) as { sql: string; params?: unknown[] };
    if (params) {
      await faults.duringRead(sql);
      // A test moves the clock, which the database's own would not follow.
      const results = sql === DATABASE_TIME ? [{ now: now() }] : await query(sql, params);
      return json([{ results, success: true }]);
    }
    try {
      const all = await d1.batch(statementsIn(sql).map(({ text }) => d1.prepare(text)));
      return json(all.map(({ results }) => ({ results, success: true, meta: {} })));
    } catch (error) {
      throw new Refusal(400, 7500, error instanceof Error ? error.message : 'It failed');
    }
  }

  async function answerStorage(request: Request, url: URL, path: string): Promise<Response> {
    if (path.endsWith('/keys')) {
      const prefix = url.searchParams.get('prefix') ?? '';
      const names = [...kv.keys()].filter((key) => key.startsWith(prefix));
      return json(names.sort().map((name) => ({ name })));
    }
    const key = decodeURIComponent(path.split('/values/')[1] ?? '');
    if (request.method === 'PUT') {
      if (faults.storePart(key)) throw new Refusal(400, 10033, 'No more writes');
      kv.set(key, faults.changeStored(key, await request.text()));
      if (key.endsWith('/manifest')) events.push('backup');
      if (key.includes('/part-')) events.push('part');
      return json({});
    }
    if (request.method === 'DELETE') {
      if (faults.removals) throw new Refusal(400, 10033, 'No more removals');
      return json(kv.delete(key));
    }
    const value = kv.get(key);
    return value === undefined ? json(null, 404) : new Response(value);
  }

  /** The files come first, by their hashes, and the upload then refers to them. */
  async function takeFiles(request: Request): Promise<Response> {
    for (const [hash, content] of await request.formData()) {
      const text = typeof content === 'string' ? content : await content.text();
      files.set(hash, Buffer.from(text, 'base64').toString());
    }
    return json({ jwt }, 201);
  }

  async function takeUpload(request: Request): Promise<Version> {
    const sent = JSON.parse(String((await request.formData()).get('metadata'))) as Upload;
    return upload(sent, files.get(pageHash));
  }

  const workerExists = () => {
    if (deployed.length === 0) throw notThere();
  };

  /** What `cf` compares with if the dashboard made the last change. */
  function describeWorker(path: string): unknown {
    workerExists();
    const {
      upload: { bindings, compatibility_date, compatibility_flags, observability } = {
        bindings: [],
      },
    } = serving() ?? {};
    if (path.endsWith('/bindings')) {
      return bindings.map(({ database_id, ...one }) => {
        if (one.type === 'd1') return { ...one, id: database_id };
        const isSecret = one.type === 'secret_text' || one.type === 'inherit';
        return isSecret ? { name: one.name, type: 'secret_text' } : one;
      });
    }
    const script = { id: worker, tag: 'a-tag', tags: [], last_deployed_from: lastChangedBy };
    return {
      default_environment: {
        environment: 'production',
        script: { ...script, compatibility_date, compatibility_flags, observability },
      },
    };
  }

  const script = `/workers/scripts/${worker}`;
  const off = { enabled: false, previews_enabled: false };
  const domain = (hostname: string) => ({
    id: `domain-${hostname}`,
    hostname,
    zone_id: 'a-zone',
    zone_name: hostname,
    service: site.worker,
    environment: 'production',
    enabled: true,
    previews_enabled: false,
  });

  const domains = () => (site.worker ? site.hostnames.map(domain) : []);

  type Answer = (request: Request, url: URL) => unknown;
  const answers: Record<string, Answer> = {
    'GET /workers/domains': domains,
    [`GET /workers/services/${worker}`]: () => describeWorker(''),
    [`GET /workers/workers/${worker}`]: () => ({ id: worker, name: worker, subdomain: off }),
    [`GET ${script}/bindings`]: () => describeWorker('/bindings'),
    [`GET ${script}/secrets`]: () => [{ name: 'SETUP_TOKEN', type: 'secret_text' }],
    [`GET ${script}/subdomain`]: () => off,
    [`GET ${script}/schedules`]: () => ({ schedules: site.schedules }),
    [`GET ${script}/deployments`]: () => {
      workerExists();
      return {
        deployments: deployed.map((number) => ({
          id: `deployment-${number}`,
          versions: [{ version_id: uuidFor(number), percentage: 100 }],
        })),
      };
    },
    'GET /workers/domains/records': domains,
    [`POST ${script}/assets-upload-session`]: async (request) => {
      const { manifest } = (await request.json()) as { manifest: Record<string, { hash: string }> };
      pageHash = manifest['/index.html']?.hash ?? '';
      return { jwt, buckets: [Object.values(manifest).map(({ hash }) => hash)] };
    },
    [`PUT ${script}`]: async (request) => {
      const version = await takeUpload(request);
      release(version.id, false);
      return { id: worker, tag: 'a-tag', deployment_id: version.id.replaceAll('-', '') };
    },
    [`POST ${script}/versions`]: async (request) => {
      workerExists();
      return { id: (await takeUpload(request)).id, resources: { script: { etag: 'an-etag' } } };
    },
    [`POST ${script}/deployments`]: async (request, url) => {
      const { versions: asked } = (await request.json()) as { versions: { version_id: string }[] };
      release(asked[0]?.version_id ?? '', url.searchParams.get('force') === 'true');
      return { id: 'a-deployment', author_email: 'owner@stubs.example' };
    },
    [`PATCH ${script}/script-settings`]: () => {
      if (faults.otherSettings) throw new Refusal(400, 10000, 'Not possible');
      return {};
    },
    [`POST ${script}/subdomain`]: () => off,
    [`PUT ${script}/schedules`]: async (request) => {
      setSchedules((await request.json()) as { cron: string }[]);
      return { schedules: site.schedules };
    },
    [`POST ${script}/domains/changeset`]: () => ({
      ...{ added: [], removed: [], updated: [], conflicting: [] },
    }),
    [`PUT ${script}/domains/records`]: async (request) => {
      if (faults.deployStopsAt === 'hostname') {
        throw new Refusal(403, 10000, 'Authentication error');
      }
      const { origins } = (await request.json()) as { origins: { hostname: string }[] };
      setHostnames(origins.map(({ hostname }) => hostname));
      return domains();
    },
  };

  async function answerCloudflare(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/^(\/client\/v4)?\/accounts\/[^/]+/, '');
    requests.push(`${request.method} ${path}${url.search}`);
    try {
      // This one goes by what the session gave, and not by the token.
      if (path === '/workers/assets/upload') return await takeFiles(request);
      if (request.headers.get('Authorization') !== `Bearer ${token}`) {
        throw new Refusal(403, 10000, 'Authentication error');
      }
      if (faults.busy(path)) return json(null, 503);
      const databaseId = /^\/d1\/database\/([^/]+)(\/|$)/.exec(path)?.[1];
      if (
        databaseId &&
        (!resources.includes(databaseId) || faults.missingResources.has(databaseId))
      )
        throw new Refusal(404, 7404, 'The database was not found.');
      if (path === `/d1/database/${databaseId}`) {
        return json({ uuid: databaseId, name: databaseName });
      }
      if (path.endsWith('/query')) return await answerQuery(request);
      if (path.endsWith('/time_travel/bookmark')) return json({ bookmark });
      if (path.startsWith('/storage/kv/')) return await answerStorage(request, url, path);
      const version = path.startsWith(`${script}/versions/`)
        ? versions.find(({ id }) => path.endsWith(id))
        : undefined;
      if (version) {
        const { id, number, message } = version;
        return json({
          id,
          number,
          ...(message && { annotations: { 'workers/message': message } }),
          resources: { bindings: version.upload.bindings },
        });
      }
      const answer = answers[`${request.method} ${path}`];
      if (!answer) throw new Refusal(404, 7003, `Nothing answers to ${request.method} ${path}`);
      return json(await answer(request, url));
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      return json(null, error.status, [{ code: error.code, message: error.message }]);
    }
  }

  function answerSite(path: string): Response {
    const version = serving();
    const commit = version?.commit ?? '';
    const set = version?.upload.bindings.find(({ name }) => name === 'PUBLIC_ORIGIN')?.text;
    const self = set ?? origin;
    const headers = { ...securityHeaders } as Record<string, string>;
    if (path === '/health') {
      const broken = faults.brokenCommits.has(commit);
      return Response.json({ status: 'ok' }, { status: broken ? 503 : 200, headers });
    }
    if (path === '/api/passkeys') {
      return Response.json({ error: { code: 'not_signed_in' } }, { status: 401, headers });
    }
    if (path === '/mcp') {
      headers['WWW-Authenticate'] =
        `Bearer realm="OAuth", resource_metadata="${self}/.well-known/oauth-protected-resource/mcp"`;
      return new Response('{}', { status: 401, headers });
    }
    if (path.startsWith('/.well-known')) {
      return Response.json({ issuer: self, resource: `${self}/mcp` }, { headers });
    }
    // Only what was uploaded gives a static file its headers.
    return new Response(version?.page ?? 'Nothing here', {
      headers: headersIn(version?.upload.assets?.config?._headers),
    });
  }

  return {
    query,
    kv,
    versions,
    deployed,
    events,
    requests,
    site,
    faults,
    upload,
    release,
    setHostnames,
    setSchedules,
    addVersion,
    changeInDashboard,
    serving,
    answerCloudflare,
    answerSite,
    /** The same answers over HTTP on this computer, for a program of its own. */
    async listen(): Promise<{ address: string; close: () => void }> {
      const server = createServer(async (incoming, outgoing) => {
        const chunks: Buffer[] = [];
        for await (const chunk of incoming) chunks.push(chunk as Buffer);
        const body = Buffer.concat(chunks);
        const answer = await answerCloudflare(
          new Request(`http://stand-in${incoming.url}`, {
            method: incoming.method ?? 'GET',
            headers: Object.entries(incoming.headers).map(([name, value]) => [name, String(value)]),
            ...(body.length > 0 && { body }),
          }),
        ).catch((error: unknown) => json(null, 400, [{ code: 1, message: String(error) }]));
        outgoing.writeHead(answer.status, Object.fromEntries(answer.headers));
        outgoing.end(Buffer.from(await answer.arrayBuffer()));
      });
      await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
      const { port } = server.address() as AddressInfo;
      return { address: `http://127.0.0.1:${port}`, close: () => server.close() };
    },
  };
}

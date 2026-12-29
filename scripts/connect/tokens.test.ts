import { createHash } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { Authenticator } from '../sign-in/authenticator.ts';
import {
  createInstance,
  type Instance,
  newDevice,
  openDatabase,
  publicOrigin,
  seedPasskey,
} from '../sign-in/instance.ts';
import { watch } from '../storage/watched-d1.ts';
import {
  bothScopes,
  callMcp,
  claudeCallback,
  createApp,
  mcpUrl,
  postForm,
  registeredApp,
  tokensIn,
} from './app.ts';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const MINUTE = 60 * 1000;

let database: Awaited<ReturnType<typeof openDatabase>>;
let instance: Instance;
let owner: Authenticator;
let cookie: string;

beforeAll(async () => {
  database = await openDatabase();
}, 30_000);
afterAll(() => database.close());

beforeEach(async () => {
  await database.empty();
  instance = createInstance(database.d1);
  // The library reads the clock itself.
  vi.useFakeTimers({ toFake: ['Date'], now: instance.now() });
  owner = newDevice();
  ({ cookie } = await seedPasskey(database.d1, owner, { name: 'Phone', now: instance.now() }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function pass(milliseconds: number) {
  instance.pass(milliseconds);
  vi.setSystemTime(instance.now());
}

const errorIn = async (response: Response) => {
  const { error } = (await response.json()) as { error: string };
  return [response.status, error];
};
const statusWith = async (token: string) => (await callMcp(instance, token)).status;
const rowCount = () =>
  database.d1.prepare('SELECT count(*) AS n FROM connected_apps').first<number>('n');

test('an app finds its way from a refusal to its tokens, and renews them', async () => {
  const refused = await callMcp(instance);
  expect(refused.status).toBe(401);
  const challenge = refused.headers.get('WWW-Authenticate') ?? '';
  const metadataUrl = /resource_metadata="([^"]+)"/.exec(challenge)?.[1] ?? '';
  expect(challenge).toContain(`scope="${bothScopes}"`);

  const resource = await (await instance.request(metadataUrl)).json();
  expect(resource).toMatchObject({ resource: mcpUrl, authorization_servers: [publicOrigin] });
  const server = await instance.request('/.well-known/oauth-authorization-server');
  expect(await server.json()).toMatchObject({
    issuer: publicOrigin,
    authorization_endpoint: `${publicOrigin}/authorize`,
    token_endpoint: `${publicOrigin}/token`,
    registration_endpoint: `${publicOrigin}/register`,
    code_challenge_methods_supported: ['S256'],
    client_id_metadata_document_supported: true,
    token_endpoint_auth_methods_supported: expect.arrayContaining(['none']),
  });

  const app = await registeredApp(instance);
  const first = await app.connect(cookie, owner);
  expect(await statusWith(first.access_token)).toBe(200);
  expect(instance.callers).toEqual([
    {
      clientId: expect.any(String),
      clientName: 'Example assistant',
      scopes: ['library:read', 'library:write'],
      begunAt: expect.any(Date),
    },
  ]);

  pass(HOUR);
  expect(await statusWith(first.access_token)).toBe(401);
  const second = await tokensIn(await app.refresh(first.refresh_token));
  expect(second.refresh_token).not.toBe(first.refresh_token);
  expect(await statusWith(second.access_token)).toBe(200);
});

test('an app that publishes its details connects without registering', async () => {
  const clientId = 'https://app.example/client.json';
  const fetched = vi.fn(async () =>
    Response.json({
      client_id: clientId,
      client_name: 'Published assistant',
      redirect_uris: ['http://localhost/callback'],
      token_endpoint_auth_method: 'none',
    }),
  );
  vi.stubGlobal('fetch', fetched);
  // The port is whichever was free, so it is not in the document.
  const app = createApp(instance, clientId, 'http://localhost:3118/callback');

  const { access_token } = await app.connect(cookie, owner);

  expect(await statusWith(access_token)).toBe(200);
  expect(instance.callers).toMatchObject([{ clientName: 'Published assistant' }]);
  expect(instance.kvWrites.filter((key) => key.startsWith('client'))).toEqual([]);
});

test('the owner can grant read only, whatever the app asks for', async () => {
  const app = await registeredApp(instance);

  const tokens = await app.connect(cookie, owner, 'read');
  const renewed = await tokensIn(await app.refresh(tokens.refresh_token, { scope: bothScopes }));

  expect(tokens.scope).toBe('library:read');
  expect(renewed.scope).toBe('library:read');
  await callMcp(instance, renewed.access_token);
  expect(instance.callers).toMatchObject([{ scopes: ['library:read'] }]);
});

test('a token can be narrower than what was granted', async () => {
  const app = await registeredApp(instance);
  const { refresh_token } = await app.connect(cookie, owner);

  const { access_token } = await tokensIn(
    await app.refresh(refresh_token, { scope: 'library:read' }),
  );

  await callMcp(instance, access_token);
  expect(instance.callers).toMatchObject([{ scopes: ['library:read'] }]);
});

test('a code needs the verifier, the address and the app it was made for', async () => {
  for (const wrong of [
    { code_verifier: 'x'.repeat(43) },
    { code_verifier: undefined },
    { redirect_uri: 'http://localhost:1/callback' },
    { client_id: 'another' },
    { resource: 'https://other.example/mcp' },
  ]) {
    const app = await registeredApp(instance);
    const code = await app.approve(cookie, owner);

    expect((await app.exchange(code, wrong)).ok, JSON.stringify(wrong)).toBe(false);
  }
});

test('a code works once, and using it again ends the connection', async () => {
  const app = await registeredApp(instance);
  const code = await app.approve(cookie, owner);
  const { access_token } = await tokensIn(await app.exchange(code));

  expect(await errorIn(await app.exchange(code))).toEqual([400, 'invalid_grant']);

  expect(await statusWith(access_token)).toBe(401);
  expect(await rowCount()).toBe(0);
});

test('of two uses of a code at the same time, one at most gets tokens', async () => {
  const app = await registeredApp(instance);
  const code = await app.approve(cookie, owner);

  const statuses = await Promise.all([1, 2, 3].map(async () => (await app.exchange(code)).status));

  expect(statuses.filter((status) => status === 200).length).toBeLessThanOrEqual(1);
  expect(await rowCount()).toBe(0);
});

test('a code is of no use after ten minutes', async () => {
  const app = await registeredApp(instance);
  const code = await app.approve(cookie, owner);
  pass(10 * 60 * 1000);

  expect(await errorIn(await app.exchange(code))).toEqual([400, 'invalid_grant']);
});

test('an app that never got the answer to a renewal can ask again', async () => {
  const app = await registeredApp(instance);
  const { refresh_token } = await app.connect(cookie, owner);
  await app.refresh(refresh_token);

  const { access_token } = await tokensIn(await app.refresh(refresh_token));

  expect(await statusWith(access_token)).toBe(200);
});

test('a refresh token that has been replaced is refused, and ends the connection', async () => {
  const app = await registeredApp(instance);
  const first = await app.connect(cookie, owner);
  const second = await tokensIn(await app.refresh(first.refresh_token));
  const third = await tokensIn(await app.refresh(second.refresh_token));

  expect(await errorIn(await app.refresh(first.refresh_token))).toEqual([400, 'invalid_grant']);

  expect(await statusWith(third.access_token)).toBe(401);
  expect(await errorIn(await app.refresh(third.refresh_token))).toEqual([400, 'invalid_grant']);
});

test('while KV is behind, the latest refresh token is told to wait, and ends nothing', async () => {
  const app = await registeredApp(instance);
  const first = await app.connect(cookie, owner);
  const key = instance.kvKeys().find((name) => name.startsWith('grant:')) ?? '';
  const stale = (await instance.kv.get(key)) ?? '';
  const second = await tokensIn(await app.refresh(first.refresh_token));
  const third = await tokensIn(await app.refresh(second.refresh_token));
  const latest = (await instance.kv.get(key)) ?? '';

  for (const behind of [() => instance.kv.put(key, stale), () => instance.kv.delete(key)]) {
    await behind();
    const refused = await app.refresh(third.refresh_token);
    expect(await errorIn(refused)).toEqual([503, 'temporarily_unavailable']);
    expect(refused.headers.get('Retry-After')).toBe('60');
  }

  await instance.kv.put(key, latest);
  expect((await app.refresh(third.refresh_token)).status).toBe(200);
});

test('a connection that KV has lost ends once KV has had time to catch up', async () => {
  const app = await registeredApp(instance);
  const { refresh_token } = await app.connect(cookie, owner);
  const key = instance.kvKeys().find((name) => name.startsWith('grant:')) ?? '';
  await instance.kv.delete(key);
  pass(5 * MINUTE);

  expect(await errorIn(await app.refresh(refresh_token))).toEqual([400, 'invalid_grant']);
  expect(await rowCount()).toBe(0);
});

test('the refresh token before the latest works until the latest is used', async () => {
  const app = await registeredApp(instance);
  const { refresh_token } = await app.connect(cookie, owner);
  let latest = '';
  for (let time = 0; time < 5; time += 1) {
    pass(5 * HOUR);
    latest = (await tokensIn(await app.refresh(refresh_token))).refresh_token;
  }

  expect((await app.refresh(latest)).status).toBe(200);
  expect(await errorIn(await app.refresh(refresh_token))).toEqual([400, 'invalid_grant']);
});

test.for([
  ['each new token in turn', true],
  ['the stolen token every time', false],
] as const)('a thief who refreshes every four minutes with %s is found', async ([, takesNew]) => {
  const app = await registeredApp(instance);
  let { refresh_token: own } = await app.connect(cookie, owner);
  let stolen = own;
  let hours = 0;
  let isFound = false;

  while (!isFound && hours < 24) {
    for (let minute = 0; minute < 60; minute += 4) {
      const { refresh_token } = await tokensIn(await app.refresh(stolen));
      if (takesNew) stolen = refresh_token;
      pass(4 * MINUTE);
    }
    hours += 1;
    const response = await app.refresh(own);
    if (response.ok) own = (await tokensIn(response)).refresh_token;
    else isFound = (await errorIn(response))[1] === 'invalid_grant';
  }

  expect(hours).toBeLessThanOrEqual(2);
  expect(await errorIn(await app.refresh(stolen))).toEqual([400, 'invalid_grant']);
  expect(await rowCount()).toBe(0);
});

test('the first refresh token is told to wait while KV does not have it yet', async () => {
  const app = await registeredApp(instance);
  const { refresh_token } = await app.connect(cookie, owner);
  const key = instance.kvKeys().find((name) => name.startsWith('grant:')) ?? '';
  const grant = (await instance.kv.get(key)) ?? '';
  await instance.kv.delete(key);

  expect(await errorIn(await app.refresh(refresh_token))).toEqual([503, 'temporarily_unavailable']);

  await instance.kv.put(key, grant);
  expect((await app.refresh(refresh_token)).status).toBe(200);
});

/** Runs `meanwhile` once, the next time that the library reads or writes a connection in KV. */
function interruptKv(operation: 'get' | 'put', meanwhile: () => Promise<void>) {
  const original = instance.kv[operation] as (...values: unknown[]) => Promise<unknown>;
  Object.assign(instance.kv, {
    [operation]: async (...values: unknown[]) => {
      const result = await original(...values);
      if (!String(values[0]).startsWith('grant:')) return result;
      Object.assign(instance.kv, { [operation]: original });
      await meanwhile();
      return result;
    },
  });
}

test('of two refreshes at the same moment one waits, and its retry works', async () => {
  const app = await registeredApp(instance);
  const { refresh_token } = await app.connect(cookie, owner);
  let other = '';
  interruptKv('get', async () => {
    other = (await tokensIn(await app.refresh(refresh_token))).refresh_token;
  });

  const overtaken = await app.refresh(refresh_token);

  expect(await errorIn(overtaken)).toEqual([503, 'temporarily_unavailable']);
  expect(overtaken.headers.get('Retry-After')).toBe('1');
  const { refresh_token: kept } = await tokensIn(await app.refresh(refresh_token));
  expect((await app.refresh(kept)).status).toBe(200);
  // The other answer went to someone else, or to nobody.
  expect(await errorIn(await app.refresh(other))).toEqual([400, 'invalid_grant']);
});

test('a refresh that is overtaken while it writes gives out no token', async () => {
  const app = await registeredApp(instance);
  const { refresh_token } = await app.connect(cookie, owner);
  let winner = '';
  let stale = '';
  const key = instance.kvKeys().find((name) => name.startsWith('grant:')) ?? '';
  interruptKv('put', async () => {
    stale = (await instance.kv.get(key)) ?? '';
    winner = (await tokensIn(await app.refresh(refresh_token))).refresh_token;
  });

  const overtaken = await app.refresh(refresh_token);

  expect(await errorIn(overtaken)).toEqual([503, 'temporarily_unavailable']);
  // KV can end with the record of the one that was overtaken.
  await instance.kv.put(key, stale);
  expect(await errorIn(await app.refresh(winner))).toEqual([503, 'temporarily_unavailable']);
  expect((await app.refresh(refresh_token)).status).toBe(200);
});

test('when the database fails after KV was written, the app keeps its token and tries again', async () => {
  const watched = watch(database.d1);
  instance = createInstance(watched.d1);
  const app = await registeredApp(instance);
  const { refresh_token } = await app.connect(cookie, owner);
  interruptKv('put', async () => watched.failWith(new Error('private details')));

  expect(await errorIn(await app.refresh(refresh_token))).toEqual([500, 'server_error']);

  watched.failWith(undefined);
  expect((await app.refresh(refresh_token)).status).toBe(200);
});

test('when the database fails after a code was used, nobody gets in with it', async () => {
  const watched = watch(database.d1);
  instance = createInstance(watched.d1);
  const app = await registeredApp(instance);
  const code = await app.approve(cookie, owner);
  interruptKv('put', async () => watched.failWith(new Error('private details')));

  expect(await errorIn(await app.exchange(code))).toEqual([500, 'server_error']);

  watched.failWith(undefined);
  expect(await errorIn(await app.exchange(code))).toEqual([400, 'invalid_grant']);
  expect(await rowCount()).toBe(0);
});

test('only a hash of the refresh token is stored', async () => {
  const { refresh_token } = await (await registeredApp(instance)).connect(cookie, owner);

  const row = JSON.stringify(await database.d1.prepare('SELECT * FROM connected_apps').first());

  expect(row).toContain(createHash('sha256').update(refresh_token).digest('hex'));
  expect(row).not.toContain(refresh_token.split(':')[2]);
});

test('refusals are not written to the console', async () => {
  const written = vi.spyOn(console, 'warn');
  const app = await registeredApp(instance);
  const { access_token } = await app.connect(cookie, owner);

  await app.refresh(access_token);
  await app.exchange(access_token, { code_verifier: undefined });

  expect(written).not.toHaveBeenCalled();
});

test('a connection lasts for 30 days after its last renewal, and then stays ended', async () => {
  const app = await registeredApp(instance);
  let tokens = await app.connect(cookie, owner);
  for (let month = 0; month < 5; month += 1) {
    pass(29 * DAY);
    tokens = await tokensIn(await app.refresh(tokens.refresh_token));
  }
  expect(await statusWith(tokens.access_token)).toBe(200);

  pass(30 * DAY);
  expect(await errorIn(await app.refresh(tokens.refresh_token))).toEqual([400, 'invalid_grant']);
});

test('a token made for another audience is refused', async () => {
  // The same database, KV and secrets, at another address.
  const app = await registeredApp(instance);
  const { access_token } = await app.connect(cookie, owner);
  const [key = ''] = instance.kvKeys().filter((name) => name.startsWith('token:'));
  await instance.kv.put(
    key,
    JSON.stringify({
      ...((await instance.kv.get(key, { type: 'json' })) as object),
      audience: 'https://other.example/mcp',
    }),
  );

  expect(await statusWith(access_token)).toBe(401);
});

test('a revoked app is refused on its next request, and cannot renew', async () => {
  const app = await registeredApp(instance);
  const tokens = await app.connect(cookie, owner);
  expect(await statusWith(tokens.access_token)).toBe(200);
  const { connectedApps } = (await (
    await instance.send('GET', '/api/connected-apps', { cookie })
  ).json()) as { connectedApps: { id: string }[] };

  const revoked = await instance.send('DELETE', `/api/connected-apps/${connectedApps[0]?.id}`, {
    cookie,
  });

  expect(revoked.status).toBe(204);
  expect(await statusWith(tokens.access_token)).toBe(401);
  expect(await errorIn(await app.refresh(tokens.refresh_token))).toEqual([400, 'invalid_grant']);
});

test('an app can end its own connection', async () => {
  const app = await registeredApp(instance);
  const { access_token } = await app.connect(cookie, owner);

  expect((await postForm(instance, '/token', { token: access_token })).status).toBe(200);
  expect((await postForm(instance, '/token', { token: access_token })).status).toBe(200);

  expect(await statusWith(access_token)).toBe(401);
});

test('the owner sees which apps are connected, and can end one', async () => {
  const read = await registeredApp(instance, { client_name: 'Reader' });
  const write = await registeredApp(instance, { client_name: 'Writer' });
  const reading = await read.connect(cookie, owner, 'read');
  const writing = await write.connect(cookie, owner);
  await callMcp(instance, writing.access_token);

  const list = async () =>
    (
      (await (await instance.send('GET', '/api/connected-apps', { cookie })).json()) as {
        connectedApps: { id: string; clientName: string }[];
      }
    ).connectedApps;

  const both = await list();
  const at = new Date(instance.now()).toISOString();
  expect(both).toEqual([
    {
      id: expect.any(String),
      clientName: 'Writer',
      redirectHost: 'claude.ai',
      scopes: ['library:read', 'library:write'],
      connectedAt: at,
      lastUsedAt: at,
      expiresAt: new Date(instance.now() + 30 * DAY).toISOString(),
    },
    expect.objectContaining({ clientName: 'Reader', scopes: ['library:read'], lastUsedAt: null }),
  ]);

  await instance.send('DELETE', `/api/connected-apps/${both[1]?.id}`, { cookie });
  expect(await statusWith(reading.access_token)).toBe(401);
  expect(await statusWith(writing.access_token)).toBe(200);
  const again = await instance.send('DELETE', `/api/connected-apps/${both[1]?.id}`, { cookie });
  expect(again.status).toBe(404);
});

test('an app that was approved is listed before it connects, and ending it makes its code useless', async () => {
  const app = await registeredApp(instance);
  const code = await app.approve(cookie, owner);
  const list = async () =>
    (
      (await (await instance.send('GET', '/api/connected-apps', { cookie })).json()) as {
        connectedApps: { id: string }[];
      }
    ).connectedApps;
  const [waiting] = await list();
  expect(waiting).toMatchObject({
    connectedAt: null,
    expiresAt: new Date(instance.now() + 10 * MINUTE).toISOString(),
  });

  await instance.send('DELETE', `/api/connected-apps/${waiting?.id}`, { cookie });

  expect(await list()).toEqual([]);
  expect(await errorIn(await app.exchange(code))).toEqual([400, 'invalid_grant']);
  expect(await rowCount()).toBe(0);
});

test('an app that did not connect in time is no longer listed', async () => {
  await (await registeredApp(instance)).approve(cookie, owner);
  pass(10 * MINUTE);

  const response = await instance.send('GET', '/api/connected-apps', { cookie });

  expect(await response.json()).toEqual({ connectedApps: [] });
});

test('use is noted once an hour, and not on every request', async () => {
  const app = await registeredApp(instance);
  const { access_token, refresh_token } = await app.connect(cookie, owner);
  const lastUse = () =>
    database.d1.prepare('SELECT last_used_at AS at FROM connected_apps').first<number>('at');
  const start = instance.now();

  await callMcp(instance, access_token);
  pass(HOUR - 1000);
  await callMcp(instance, access_token);
  expect(await lastUse()).toBe(start);

  pass(1000);
  const renewed = await tokensIn(await app.refresh(refresh_token));
  await callMcp(instance, renewed.access_token);
  expect(await lastUse()).toBe(start + HOUR);
});

test('the MCP server does not know the session cookie, and the rest does not know tokens', async () => {
  const { access_token } = await (await registeredApp(instance)).connect(cookie, owner);
  const bearer = { Authorization: `Bearer ${access_token}` };

  expect((await callMcp(instance, undefined, { Cookie: cookie })).status).toBe(401);
  const session = cookie.split('=')[1] ?? '';
  expect(await statusWith(session)).toBe(401);
  for (const path of ['/api/sessions', '/api/passkeys', '/api/connected-apps'])
    expect((await instance.request(path, { headers: bearer })).status, path).toBe(401);
  const page = await instance.request('/authorize?x', { headers: bearer });
  expect(await page.text()).toContain('signed_out');
});

test('a token is taken from the header alone', async () => {
  const { access_token } = await (await registeredApp(instance)).connect(cookie, owner);

  expect((await instance.request(`/mcp?access_token=${access_token}`)).status).toBe(401);
});

test('connecting and renewing cost few writes', async () => {
  const watched = watch(database.d1);
  instance = createInstance(watched.d1);
  const databaseWrites = () => watched.ran.splice(0).filter(({ sql }) => !/^select/i.test(sql));
  const app = await registeredApp(instance);
  instance.kvWrites.length = 0;

  const code = await app.approve(cookie, owner);
  expect(instance.kvWrites.splice(0)).toHaveLength(1);
  databaseWrites();
  const { access_token, refresh_token } = await tokensIn(await app.exchange(code));
  expect(databaseWrites()).toHaveLength(2);
  // The third is the app's registration, which is now kept for longer.
  expect(instance.kvWrites.splice(0)).toHaveLength(3);
  await app.refresh(refresh_token);
  expect(databaseWrites()).toHaveLength(2);
  expect(instance.kvWrites.splice(0)).toHaveLength(2);
  await callMcp(instance, access_token);
  expect(instance.kvWrites).toEqual([]);
});

test.for([
  ['https://claude.ai/client.json', 3],
  ['https://app.example/client.json', 2],
] as const)('an hourly renewal by %s costs %i writes to KV', async ([clientId, writes]) => {
  vi.stubGlobal('fetch', async () =>
    Response.json({
      client_id: clientId,
      client_name: 'Published assistant',
      redirect_uris: [claudeCallback],
      token_endpoint_auth_method: 'none',
    }),
  );
  const app = createApp(instance, clientId);
  const { refresh_token } = await app.connect(cookie, owner);
  instance.kvWrites.length = 0;
  pass(HOUR);

  await tokensIn(await app.refresh(refresh_token));

  expect(instance.kvWrites).toHaveLength(writes);
});

test('Claude is sent back to its own address', async () => {
  const app = await registeredApp(instance);
  const query = app.queryWith();
  const response = await app.answer(cookie, {
    query,
    token: await app.tokenOn(cookie),
    access: 'write',
    proof: await app.prove(cookie, owner, 'write'),
    decision: 'connect',
  });

  const location = new URL(response.headers.get('Location') ?? '');
  expect(response.status).toBe(303);
  expect(location.origin + location.pathname).toBe(claudeCallback);
  expect(location.searchParams.get('state')).toBe(app.state);
  expect(location.searchParams.get('iss')).toBe(publicOrigin);
});

test('deleting everything refuses an app’s access token and its refresh token at once', async () => {
  const app = await registeredApp(instance);
  const tokens = await app.connect(cookie, owner);
  expect(await statusWith(tokens.access_token)).toBe(200);

  const options = await instance.askFor('/api/delete-everything/options', { cookie });
  const deleted = await instance.send('POST', '/api/delete-everything', {
    cookie,
    body: { proof: owner.prove(options) },
  });

  expect(deleted.status).toBe(204);
  expect(await statusWith(tokens.access_token)).toBe(401);
  expect(await errorIn(await app.refresh(tokens.refresh_token))).toEqual([400, 'invalid_grant']);
});

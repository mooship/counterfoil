import { createHash, randomUUID } from 'node:crypto';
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
  register,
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
/** The part of a refresh token that the OAuth library made, which is all of an older one. */
const libraryPart = (token: string) => token.split('.', 1)[0] ?? '';
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
/** The app's connection as it would be if it dated from before tokens carried a MAC. */
async function connectOlder(app: Awaited<ReturnType<typeof registeredApp>>) {
  const tokens = await app.connect(cookie, owner);
  const refresh_token = libraryPart(tokens.refresh_token);
  await database.d1
    .prepare('UPDATE connected_apps SET refresh_token_hash = ?1')
    .bind(sha256(refresh_token))
    .run();
  return { ...tokens, refresh_token };
}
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

test('a replaced refresh token is known, however many came after it', async () => {
  const app = await registeredApp(instance);
  const { refresh_token: own } = await app.connect(cookie, owner);
  let stolen = own;
  for (let time = 0; time < 5; time += 1)
    stolen = (await tokensIn(await app.refresh(stolen))).refresh_token;

  expect(await errorIn(await app.refresh(own))).toEqual([400, 'invalid_grant']);

  expect(await rowCount()).toBe(0);
  expect(await errorIn(await app.refresh(stolen))).toEqual([400, 'invalid_grant']);
});

test('what is kept of refresh tokens does not grow', async () => {
  const app = await registeredApp(instance);
  let { refresh_token } = await app.connect(cookie, owner);
  const size = () =>
    database.d1
      .prepare('SELECT length(refresh_token_hash) AS size FROM connected_apps')
      .first<number>('size');
  const before = await size();

  for (let time = 0; time < 3; time += 1)
    ({ refresh_token } = await tokensIn(await app.refresh(refresh_token)));

  expect(await size()).toBe(before);
});

test('an older connection goes on, with the latest refresh token and the one before', async () => {
  const app = await registeredApp(instance);
  const first = await connectOlder(app);

  const second = await tokensIn(await app.refresh(first.refresh_token));
  const third = await tokensIn(await app.refresh(first.refresh_token));

  expect(await statusWith(third.access_token)).toBe(200);
  expect((await app.refresh(third.refresh_token)).status).toBe(200);
  expect(second.refresh_token).toBe(libraryPart(second.refresh_token));
});

test('a replaced refresh token of an older connection ends it', async () => {
  const app = await registeredApp(instance);
  const first = await connectOlder(app);
  const second = await tokensIn(await app.refresh(first.refresh_token));
  const third = await tokensIn(await app.refresh(second.refresh_token));

  expect(await errorIn(await app.refresh(first.refresh_token))).toEqual([400, 'invalid_grant']);

  expect(await statusWith(third.access_token)).toBe(401);
  expect(await rowCount()).toBe(0);
});

test('while KV is behind, the latest refresh token of an older connection is told to wait', async () => {
  const app = await registeredApp(instance);
  const { refresh_token } = await connectOlder(app);
  await instance.kv.delete(instance.kvKeys().find((name) => name.startsWith('grant:')) ?? '');

  expect(await errorIn(await app.refresh(refresh_token))).toEqual([503, 'temporarily_unavailable']);
  expect(await rowCount()).toBe(1);
});

test('knowing the ID of an older connection does not end it, and its app can', async () => {
  const app = await registeredApp(instance);
  const { access_token, refresh_token } = await connectOlder(app);
  const { id, grantId } = namesInKv();
  pass(5 * MINUTE);

  for (const token of [id, `${id}:x:y`]) {
    await app.refresh(token);
    await postForm(instance, '/token', { token, client_id: app.clientId });
  }
  await postForm(instance, '/token', { token: `${id}:${grantId}:y`, client_id: app.clientId });
  expect(await statusWith(access_token)).toBe(200);

  await postForm(instance, '/token', { token: refresh_token, client_id: app.clientId });
  expect(await rowCount()).toBe(0);
});

test('only a hash of the refresh token is stored', async () => {
  const { refresh_token } = await (await registeredApp(instance)).connect(cookie, owner);

  const row = JSON.stringify(await database.d1.prepare('SELECT * FROM connected_apps').first());

  expect(row).toContain(sha256(libraryPart(refresh_token)));
  expect(row).not.toContain(refresh_token.split(':')[2]?.split('.')[0]);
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
  const revoke = () =>
    postForm(instance, '/token', { token: access_token, client_id: app.clientId });

  expect((await revoke()).status).toBe(200);
  expect((await revoke()).status).toBe(200);

  expect(await statusWith(access_token)).toBe(401);
});

test.for(['the latest', 'the one before it'])(
  'an app can end its own connection with a refresh token, %s',
  async (which) => {
    const app = await registeredApp(instance);
    const first = await app.connect(cookie, owner);
    const second = await tokensIn(await app.refresh(first.refresh_token));
    const token = which === 'the latest' ? second.refresh_token : first.refresh_token;

    await postForm(instance, '/token', { token, client_id: app.clientId });

    expect(await statusWith(second.access_token)).toBe(401);
    expect(await rowCount()).toBe(0);
  },
);

test('an app with a secret ends its connection only with that secret', async () => {
  const registered = (await (
    await register(instance, { token_endpoint_auth_method: 'client_secret_basic' })
  ).json()) as { client_id: string; client_secret: string };
  const app = createApp(instance, registered.client_id);
  const escaped = (text: string) =>
    [...text].map((letter) => `%${letter.charCodeAt(0).toString(16)}`).join('');
  const basic = (secret: string) => ({
    // As RFC 6749 has it, with escapes that a client may use for any character.
    Authorization: `Basic ${btoa(`${escaped(app.clientId)}:${escaped(secret)}`)}`,
  });
  const code = await app.approve(cookie, owner);
  const { access_token } = await tokensIn(
    await postForm(
      instance,
      '/token',
      {
        grant_type: 'authorization_code',
        redirect_uri: claudeCallback,
        code_verifier: app.verifier,
        code,
      },
      basic(registered.client_secret),
    ),
  );
  const revoke = (headers: object) =>
    postForm(instance, '/token', { token: access_token }, headers);

  expect(await errorIn(await revoke(basic('wrong')))).toEqual([401, 'invalid_client']);
  expect(await statusWith(access_token)).toBe(200);

  expect((await revoke(basic(registered.client_secret))).status).toBe(200);
  expect(await statusWith(access_token)).toBe(401);
});

test.for([
  ['nothing', {}],
  ['a Bearer header', { Authorization: 'Bearer x' }],
  ['the word Basic', { Authorization: 'Basic' }],
  ['no Base64', { Authorization: 'Basic %' }],
  ['no colon', { Authorization: `Basic ${btoa('app')}` }],
  ['a broken escape', { Authorization: `Basic ${btoa('%:secret')}` }],
] as const)('a revocation that names no app is told so: %s', async ([, headers]) => {
  const { access_token } = await (await registeredApp(instance)).connect(cookie, owner);

  const response = await postForm(instance, '/token', { token: access_token }, headers);

  expect(await errorIn(response)).toEqual([401, 'invalid_client']);
  expect(response.headers.has('WWW-Authenticate')).toBe(
    'Authorization' in headers && headers.Authorization.startsWith('Basic'),
  );
  expect(await statusWith(access_token)).toBe(200);
});

test('an app that names itself beside a Bearer header can end its connection', async () => {
  const app = await registeredApp(instance);
  const { access_token } = await app.connect(cookie, owner);

  await postForm(
    instance,
    '/token',
    { token: access_token, client_id: app.clientId },
    { Authorization: `Bearer ${access_token}` },
  );

  expect(await statusWith(access_token)).toBe(401);
});

/** The ID of the one connection, and of its grant. Neither is a secret. */
function namesInKv() {
  const key = instance.kvKeys().find((name) => name.startsWith('grant:')) ?? '';
  const [, id = '', grantId = ''] = key.split(':');
  return { id, grantId };
}

test.for([
  ['revoking the ID', (id: string) => ({ token: id })],
  ['revoking a made-up token', (id: string) => ({ token: `${id}:x:y` })],
  [
    'revoking a made-up token of the right grant',
    (id: string, grantId: string) => ({ token: `${id}:${grantId}:y` }),
  ],
  ['the ID as a code', (id: string) => ({ grant_type: 'authorization_code', code: id })],
  [
    'a made-up code',
    (id: string, grantId: string) => ({
      grant_type: 'authorization_code',
      code: `${id}:${grantId}:y`,
    }),
  ],
  [
    'a made-up refresh token',
    (id: string) => ({ grant_type: 'refresh_token', refresh_token: `${id}:x:y` }),
  ],
  [
    'a made-up refresh token of the right grant',
    (id: string, grantId: string) => ({
      grant_type: 'refresh_token',
      refresh_token: `${id}:${grantId}:y`,
    }),
  ],
] as const)('knowing what names a connection does not end it: %s', async ([, request]) => {
  const app = await registeredApp(instance);
  const tokens = await app.connect(cookie, owner);
  const { id, grantId } = namesInKv();
  pass(5 * MINUTE);
  instance.kvWrites.length = 0;

  await postForm(instance, '/token', request(id, grantId));
  await postForm(instance, '/token', { client_id: app.clientId, ...request(id, grantId) });

  expect(instance.kvWrites).toEqual([]);
  expect(await statusWith(tokens.access_token)).toBe(200);
  expect((await app.refresh(tokens.refresh_token)).status).toBe(200);
});

test('a refresh token without its own MAC changes nothing', async () => {
  const app = await registeredApp(instance);
  const tokens = await app.connect(cookie, owner);
  const other = await (await registeredApp(instance)).connect(cookie, owner);
  const [, mac = ''] = tokens.refresh_token.split('.');
  const [, macOfOther = ''] = other.refresh_token.split('.');
  const own = libraryPart(tokens.refresh_token);
  pass(5 * MINUTE);

  for (const token of [own, `${own}.`, `${own}.${macOfOther}`, `${own.slice(0, -1)}.${mac}`]) {
    expect(await errorIn(await app.refresh(token)), token).toEqual([400, 'invalid_grant']);
    await postForm(instance, '/token', { token, client_id: app.clientId });
  }

  expect(await statusWith(tokens.access_token)).toBe(200);
  expect((await app.refresh(tokens.refresh_token)).status).toBe(200);
});

test('nothing that is sent as a refresh token ends a connection before it has one', async () => {
  const app = await registeredApp(instance);
  const code = await app.approve(cookie, owner);
  const { id, grantId } = namesInKv();

  for (const token of [code, `${id}:${grantId}:y`])
    expect(await errorIn(await app.refresh(token))).toEqual([400, 'invalid_grant']);

  expect((await app.exchange(code)).status).toBe(200);
});

/** An app that publishes a key and signs its requests with it, as `private_key_jwt`. */
async function signingApp() {
  const algorithm = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' };
  const { privateKey, publicKey } = await crypto.subtle.generateKey(algorithm, true, [
    'sign',
    'verify',
  ]);
  const clientId = 'https://app.example/client.json';
  const key = { ...(await crypto.subtle.exportKey('jwk', publicKey)), kid: 'one', alg: 'ES256' };
  vi.stubGlobal('fetch', async () =>
    Response.json({
      client_id: clientId,
      client_name: 'Signing assistant',
      redirect_uris: [claudeCallback],
      token_endpoint_auth_method: 'private_key_jwt',
      token_endpoint_auth_signing_alg: 'ES256',
      jwks: { keys: [key] },
    }),
  );
  const encode = (part: object) => Buffer.from(JSON.stringify(part)).toString('base64url');
  const sign = async (iss: unknown = clientId) => {
    const now = Math.floor(instance.now() / 1000);
    const claims = { iss, sub: clientId, aud: publicOrigin, jti: randomUUID(), iat: now };
    const signed = `${encode({ alg: 'ES256', kid: 'one' })}.${encode({ ...claims, exp: now + 60 })}`;
    const signature = await crypto.subtle.sign(algorithm, privateKey, Buffer.from(signed));
    return `${signed}.${Buffer.from(signature).toString('base64url')}`;
  };
  const signedWith = (client_assertion: string) => ({
    client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
    client_assertion,
    // It says who the app is.
    client_id: undefined,
  });
  return { app: createApp(instance, clientId), sign, signedWith };
}

test('an app that signs its requests ends its connection by its signature alone', async () => {
  const { app, sign, signedWith } = await signingApp();
  const code = await app.approve(cookie, owner);
  const { access_token: token } = await tokensIn(
    await app.exchange(code, signedWith(await sign())),
  );
  const revoke = (assertion: string) =>
    postForm(instance, '/token', { token, ...signedWith(assertion) });
  const forged = `${(await sign()).split('.', 2).join('.')}.${'A'.repeat(86)}`;

  for (const assertion of [forged, 'x', 'x.y.z', await sign(1)])
    expect(await errorIn(await revoke(assertion))).toEqual([401, 'invalid_client']);
  expect(await statusWith(token)).toBe(200);

  expect((await revoke(await sign())).status).toBe(200);
  expect(await statusWith(token)).toBe(401);
});

test('only the app that holds a token can revoke it, and the answer does not say', async () => {
  const app = await registeredApp(instance);
  const other = await registeredApp(instance);
  const tokens = await app.connect(cookie, owner);

  for (const token of [tokens.access_token, tokens.refresh_token]) {
    expect((await postForm(instance, '/token', { token, client_id: other.clientId })).status).toBe(
      200,
    );
  }

  expect(await statusWith(tokens.access_token)).toBe(200);
  expect((await app.refresh(tokens.refresh_token)).status).toBe(200);
});

/** Two connections, the first of which has had its token replaced twice. */
async function twoConnections() {
  const a = await registeredApp(instance, { client_name: 'A' });
  const replaced = await a.connect(cookie, owner);
  const previous = await tokensIn(await a.refresh(replaced.refresh_token));
  const latest = await tokensIn(await a.refresh(previous.refresh_token));
  const b = await registeredApp(instance, { client_name: 'B' });
  const tokensOfB = await b.connect(cookie, owner);
  const rows = () =>
    database.d1
      .prepare('SELECT * FROM connected_apps ORDER BY id')
      .all()
      .then(({ results }) => results);
  const idOfB = (await rows())[1]?.['id'] as string;
  return { a, b, replaced, previous, latest, tokensOfB, rows, idOfB };
}

test.for(['replaced', 'previous', 'latest'] as const)(
  'a request that carries a %s refresh token and a code changes nothing',
  async (which) => {
    const connections = await twoConnections();
    const { a, b, latest, tokensOfB, rows, idOfB } = connections;
    const before = await rows();
    instance.kvWrites.length = 0;

    const response = await a.refresh(connections[which].refresh_token, { code: idOfB });

    expect(await errorIn(response)).toEqual([400, 'invalid_request']);
    expect(await rows()).toEqual(before);
    expect(instance.kvWrites).toEqual([]);
    expect((await a.refresh(latest.refresh_token)).status).toBe(200);
    expect((await b.refresh(tokensOfB.refresh_token)).status).toBe(200);
  },
);

test('a connection that the owner ended gets no tokens, whatever else the request carries', async () => {
  const { a, latest, rows, idOfB } = await twoConnections();
  const idOfA = (await rows())[0]?.['id'] as string;
  await instance.send('DELETE', `/api/connected-apps/${idOfA}`, { cookie });

  const response = await a.refresh(latest.refresh_token, { code: idOfB });

  expect(await errorIn(response)).toEqual([400, 'invalid_request']);
  expect(await rowCount()).toBe(1);
});

test.for([
  'grant_type=refresh_token&grant_type=authorization_code&refresh_token=a',
  'grant_type=refresh_token&refresh_token=a&refresh_token=b',
  'grant_type=refresh_token&refresh_token=a&client_id=a&client_id=b',
  'grant_type=refresh_token&refresh_token=a&token=b',
  'grant_type=authorization_code&code=a&refresh_token=b',
  'token=a&code=b',
  'token=a&token=b',
  'grant_type=&token=a&refresh_token=b',
])('a request to /token that says too much is refused: %s', async (body) => {
  const response = await instance.request('/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  expect(await errorIn(response)).toEqual([400, 'invalid_request']);
});

test('a connection ends a year after its approval, however often it is renewed', async () => {
  const app = await registeredApp(instance);
  const approved = instance.now();
  let tokens = await app.connect(cookie, owner);
  const ends = approved + 365 * DAY;
  while (instance.now() + 29 * DAY < ends) {
    pass(29 * DAY);
    tokens = await tokensIn(await app.refresh(tokens.refresh_token));
  }
  pass(ends - instance.now() - MINUTE);
  tokens = await tokensIn(await app.refresh(tokens.refresh_token));
  expect(await statusWith(tokens.access_token)).toBe(200);
  const listed = await instance.send('GET', '/api/connected-apps', {
    cookie: await instance.signIn(owner),
  });
  expect(await listed.json()).toMatchObject({
    connectedApps: [{ expiresAt: new Date(ends).toISOString() }],
  });

  pass(MINUTE);

  expect(await statusWith(tokens.access_token)).toBe(401);
  expect(await errorIn(await app.refresh(tokens.refresh_token))).toEqual([400, 'invalid_grant']);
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

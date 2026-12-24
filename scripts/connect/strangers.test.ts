import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { createApi } from '#api/api.ts';
import { securityHeaders } from '#api/security-headers.ts';
import {
  createInstance,
  errorCode,
  type Instance,
  newDevice,
  openDatabase,
  seedPasskey,
} from '../sign-in/instance.ts';
import { watch } from '../storage/watched-d1.ts';
import { callMcp, createApp, postForm, register, registeredApp } from './app.ts';

const HOUR = 60 * 60 * 1000;

let database: Awaited<ReturnType<typeof openDatabase>>;
let watched: ReturnType<typeof watch>;
let instance: Instance;
const fetched = vi.fn();

beforeAll(async () => {
  database = await openDatabase();
}, 30_000);
afterAll(() => database.close());

beforeEach(async () => {
  await database.empty();
  watched = watch(database.d1);
  instance = createInstance(watched.d1);
  vi.useFakeTimers({ toFake: ['Date'], now: instance.now() });
  fetched.mockReset();
  vi.stubGlobal('fetch', fetched);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function pass(milliseconds: number) {
  instance.pass(milliseconds);
  vi.setSystemTime(instance.now());
}

const oauthPaths = [
  '/token',
  '/register',
  '/mcp',
  '/.well-known/oauth-authorization-server',
  '/.well-known/oauth-protected-resource/mcp',
];

test.for(oauthPaths)('%s has the security headers and is logged by its route', async (path) => {
  const response = await instance.request(path);

  for (const [name, value] of Object.entries(securityHeaders))
    expect(response.headers.get(name), name).toBe(value);
  expect(response.headers.get('Cache-Control')).toMatch(/no-store|max-age/);
  expect(instance.logs).toEqual([expect.objectContaining({ route: path })]);
});

test.for(oauthPaths)('%s refuses everything while the configuration is wrong', async (path) => {
  const api = createApi({
    instance: undefined,
    log: () => {},
    now: () => 0,
    newRequestId: () => 'request-1',
  });

  expect((await api.request(path)).status).toBe(503);
});

test.for(['/token', '/register', '/mcp', '/authorize'])(
  '%s refuses a body that is too large, whether or not it says how large',
  async (path) => {
    const large = 'a='.padEnd(101 * 1024, 'x');
    const headers = {
      Origin: 'https://stubs.example',
      'Content-Type': 'application/x-www-form-urlencoded',
    };
    const told = await instance.request(path, {
      method: 'POST',
      headers: { ...headers, 'Content-Length': String(large.length) },
      body: large,
    });
    const untold = await instance.request(path, {
      method: 'POST',
      headers,
      body: new Blob([large]).stream(),
      duplex: 'half',
    } as RequestInit);

    expect(told.status).toBe(413);
    expect(untold.status).toBe(413);
    expect(await errorCode(untold)).toBe('too_large');
  },
);

test.for(['/token', '/register', '/mcp', '/authorize'])(
  '%s is limited for each network, apart from signing in',
  async (path) => {
    instance.limitWith(async () => false);

    const response = await instance.request(path, {
      method: 'POST',
      headers: { Origin: 'https://stubs.example', 'CF-Connecting-IP': '192.0.2.1' },
    });

    expect(response.status).toBe(429);
    expect(instance.attempts).toEqual([`${path.slice(1)} 192.0.2.1`]);
  },
);

test('whoever holds nothing causes no write and no request to another site', async () => {
  const url = 'https://evil.example/client.json';
  const made = 'someone:something:secret';
  const asked = [
    { grant_type: 'authorization_code', code: made, client_id: url, redirect_uri: url },
    { grant_type: 'refresh_token', refresh_token: made, client_id: url },
    { grant_type: 'client_credentials', client_id: url },
    { grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange', client_id: url },
    { grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: 'a', client_id: url },
    { client_id: url },
    { token: made, client_id: url },
    {},
  ];
  for (const fields of asked) await postForm(instance, '/token', fields);
  await instance.request('/token', { method: 'POST', body: JSON.stringify({ client_id: url }) });
  await callMcp(instance, made);
  await callMcp(instance);
  await createApp(instance, url).open('');
  await createApp(instance, url).answer('', { query: 'x', token: 'x', decision: 'cancel' });

  expect(fetched).not.toHaveBeenCalled();
  expect(instance.kvWrites).toEqual([]);
  expect(watched.ran.filter(({ sql }) => !/^select/i.test(sql))).toEqual([]);
});

test('ten apps can register in an hour, and the rest are refused without a write', async () => {
  const statuses = async (count: number) => {
    const all = [];
    while (all.length < count) all.push((await register(instance)).status);
    return all;
  };

  expect(await statuses(12)).toEqual([...Array(10).fill(201), 429, 429]);
  expect(instance.kvWrites).toHaveLength(10);

  pass(HOUR);
  expect(await statuses(11)).toEqual([...Array(10).fill(201), 429]);
});

test('an app that could never be let in is not registered', async () => {
  for (const redirect_uris of [
    ['https://evil.example/callback'],
    ['http://127.0.0.1@evil.example/callback'],
    [],
    undefined,
    'text',
  ]) {
    expect((await register(instance, { redirect_uris })).status).toBe(400);
  }

  expect(instance.kvWrites).toEqual([]);
  expect(watched.ran).toEqual([]);
});

test('a registration is forgotten after an hour, unless the owner lets the app in', async () => {
  const owner = newDevice();
  const { cookie } = await seedPasskey(database.d1, owner, { name: 'Phone', now: instance.now() });
  const forgotten = await registeredApp(instance);
  const kept = await registeredApp(instance);
  const { refresh_token } = await kept.connect(cookie, owner);

  pass(HOUR);
  expect((await forgotten.open(cookie)).status).toBe(400);

  pass(29 * 24 * HOUR);
  expect((await kept.refresh(refresh_token)).status).toBe(200);
});

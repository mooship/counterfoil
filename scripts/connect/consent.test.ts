import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { Consent } from '#domain/consent.ts';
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
import { claudeCallback, consentIn, createApp, registeredApp } from './app.ts';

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
  vi.useFakeTimers({ toFake: ['Date'], now: instance.now() });
  owner = newDevice();
  ({ cookie } = await seedPasskey(database.d1, owner, { name: 'Phone', now: instance.now() }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Every app at any address, with details that are good for that address. */
function publishEverywhere() {
  const fetched = vi.fn(async (url: string | URL | Request) =>
    Response.json({
      client_id: String(url),
      client_name: 'Published assistant',
      redirect_uris: [claudeCallback],
      token_endpoint_auth_method: 'none',
    }),
  );
  vi.stubGlobal('fetch', fetched);
  return fetched;
}

type Asking = Extract<Consent, { kind: 'ask' }>;
type App = Awaited<ReturnType<typeof registeredApp>>;

const rowCount = () =>
  database.d1.prepare('SELECT count(*) AS n FROM connected_apps').first<number>('n');

/** Everything that the page sends when the owner taps Connect. */
const fullAnswer = async (app: App, query = app.queryWith()) => ({
  query,
  token: await app.tokenOn(cookie, query),
  access: 'write',
  proof: await app.prove(cookie, owner, 'write', query),
  decision: 'connect',
});

test('the page says who asks, for what, and where the key goes', async () => {
  const app = await registeredApp(instance);

  const response = await app.open(cookie);

  expect(response.status).toBe(200);
  expect(await consentIn(response)).toEqual({
    kind: 'ask',
    instanceName: 'Stubs',
    clientName: 'Example assistant',
    publishedBy: null,
    redirectHost: 'claude.ai',
    isLocal: false,
    wantsToWrite: true,
    token: expect.any(String),
  });
});

test('the page cannot be framed or stored, and its form leads only back to the app', async () => {
  const app = await registeredApp(instance, {}, 'http://127.0.0.1:3118/callback');

  const { headers } = await app.open(cookie);

  const policy = headers.get('Content-Security-Policy') ?? '';
  expect(policy).toContain("frame-ancestors 'none'");
  expect(policy).toContain("form-action 'self' http://127.0.0.1:3118;");
  expect(policy).toContain("script-src 'self';");
  expect(headers.get('Referrer-Policy')).toBe('same-origin');
  expect(headers.get('Cache-Control')).toBe('no-store, no-transform');
});

test('a page without a request allows no other address', async () => {
  const { headers } = await instance.request('/authorize?client_id=x', {
    headers: { Cookie: cookie },
  });

  expect(headers.get('Content-Security-Policy')).toContain("form-action 'self';");
});

test('someone who is not signed in is asked to sign in, and nothing is looked up', async () => {
  const fetched = vi.fn();
  vi.stubGlobal('fetch', fetched);
  const app = createApp(instance, 'https://app.example/client.json');

  const response = await app.open('');

  expect(response.status).toBe(200);
  expect(response.headers.get('Location')).toBeNull();
  expect(await consentIn(response)).toEqual({ kind: 'signed_out', instanceName: 'Stubs' });
  expect(fetched).not.toHaveBeenCalled();
});

test.for([
  ['markup', '<img src=x onerror=alert(1)></script><b>Claude</b>', /^[^<]*$/],
  ['reversed text', 'Claude\u202e)live.edualc(', /^[^\u202a-\u202e\u2066-\u2069]*$/],
  ['invisible characters', 'Cl\u200bau\u2060de\ufeff\u00ad', /^Claude$/],
  ['letters in disguise', '\u{1d5d6}\u{1d5f9}\u{1d5ee}\u{1d602}\u{1d5f1}\u{1d5f2}', /^Claude$/],
  ['line breaks', 'Claude\n\n\nApproved by your bank', /^[^\n]*$/],
  ['great length', 'Claude '.repeat(500), /^.{1,60}$/],
  ['nothing visible', '\u200b\u2060', /^An app without a name$/],
] as const)('a name with %s is made plain', async ([, name, plain]) => {
  const app = await registeredApp(instance, { client_name: name });

  const response = await app.open(cookie);
  const html = await response.clone().text();

  expect(((await consentIn(response)) as Asking).clientName).toMatch(plain);
  expect(html.match(/<\/script>/g)).toHaveLength(1);
});

test('an app that publishes its details is shown with the site that does', async () => {
  const clientId = 'https://app.example/client.json';
  vi.stubGlobal('fetch', async () =>
    Response.json({
      client_id: clientId,
      client_name: 'Claude',
      redirect_uris: [claudeCallback],
      token_endpoint_auth_method: 'none',
    }),
  );

  const response = await createApp(instance, clientId).open(cookie);

  expect(await consentIn(response)).toMatchObject({
    clientName: 'Claude',
    publishedBy: 'app.example',
  });
});

test('a page that keeps opening requests for new apps causes no write', async () => {
  publishEverywhere();

  for (let app = 0; app < 5; app += 1)
    await createApp(instance, `https://evil.example/${app}`).open(cookie);

  expect(instance.kvWrites).toEqual([]);
});

test('without its page, the address answers with an ordinary failure', async () => {
  instance = createInstance(database.d1, {
    loadPage: () => Promise.reject(new Error('private details')),
  });

  const response = await instance.request('/authorize?client_id=x');

  expect(response.status).toBe(500);
  expect(await response.json()).toMatchObject({ error: { code: 'internal' } });
  expect(response.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
  expect(instance.logs).toEqual([
    expect.objectContaining({ route: '/authorize', status: 500, errorCode: 'internal' }),
  ]);

  instance.limitWith(async () => false);
  await instance.request('/authorize', { method: 'POST', headers: { Origin: publicOrigin } });
  expect(instance.logs[1]).toMatchObject({ status: 500, errorCode: 'internal' });
});

test.for([302, 410])('an address that answers with %i causes no write either', async (status) => {
  vi.stubGlobal('fetch', async () => new Response(null, { status }));

  await createApp(instance, 'https://evil.example/client.json').open(cookie);

  expect(instance.kvWrites).toEqual([]);
});

test("only Claude's details are kept for when its site does not answer", async () => {
  publishEverywhere();

  await createApp(instance, 'https://claude.ai/client.json').open(cookie);

  expect(instance.kvWrites).toHaveLength(1);
});

test('one session can open only so many requests, and nothing is fetched beyond them', async () => {
  const fetched = publishEverywhere();
  instance.limitWith(async () => false);

  const response = await createApp(instance, 'https://evil.example/client.json').open(cookie);

  expect(response.status).toBe(429);
  expect(response.headers.get('Retry-After')).toBe('60');
  expect(await consentIn(response)).toMatchObject({ kind: 'problem' });
  expect(instance.attempts).toEqual(['consent session Phone']);
  expect(fetched).not.toHaveBeenCalled();
});

test('whatever goes wrong with an answer is said on a page', async () => {
  const send = (origin: string, body = '') =>
    instance.request('/authorize', { method: 'POST', headers: { Origin: origin }, body });
  const large = await send(publicOrigin, 'a='.padEnd(101 * 1024, 'x'));
  const foreign = await send('https://evil.example');
  instance.limitWith(async () => false);
  const often = await send(publicOrigin);
  instance.limitWith(() => Promise.reject(new Error('private details')));
  const broken = await send(publicOrigin);

  const answers = [large, foreign, often, broken];
  expect(answers.map(({ status }) => status)).toEqual([413, 403, 429, 500]);
  for (const answer of answers)
    expect(await consentIn(answer)).toMatchObject({ kind: 'problem', retry: null });
});

test.for([
  'https://claude.ai/api/mcp/auth_callback/',
  'https://claude.ai/api/mcp/auth_callback?x=y',
  'https://claude.ai/api/mcp/Auth_callback',
  'https://claude.ai:8443/api/mcp/auth_callback',
  'http://claude.ai/api/mcp/auth_callback',
  'https://claude.ai.evil.example/api/mcp/auth_callback',
  'https://evil.example/api/mcp/auth_callback',
  'https://app.example/callback/more',
  'http://localhost.evil.example/callback',
  'http://[::1]:3118/callback',
  'http://192.168.0.1/callback',
  'https://localhost/callback',
])('nobody is sent to %s, even if the app registered it', async (redirect) => {
  // Registered together with a good one, which is all that registering asks for.
  const app = await registeredApp(instance, { redirect_uris: [claudeCallback, redirect] });
  for (const changed of [{}, { scope: 'unknown' }, { code_challenge: undefined }]) {
    const response = await app.open(cookie, app.queryWith({ redirect_uri: redirect, ...changed }));

    expect(response.headers.get('Location')).toBeNull();
    expect(response.status).toBe(400);
    expect(await consentIn(response)).toMatchObject({ kind: 'problem' });
  }
});

test.for(['https://claude.ai/api/mcp/auth_callback', 'https://app.example/callback'])(
  'an address that is allowed still has to be the one registered: %s',
  async (redirect) => {
    const app = await registeredApp(instance, {}, 'http://localhost/callback');

    const response = await app.open(cookie, app.queryWith({ redirect_uri: redirect }));

    expect(response.status).toBe(400);
    expect(response.headers.get('Location')).toBeNull();
  },
);

test.for([
  ['a plain challenge', { code_challenge_method: 'plain' }, 'invalid_request'],
  [
    'no challenge',
    { code_challenge: undefined, code_challenge_method: undefined },
    'invalid_request',
  ],
  ['the implicit flow', { response_type: 'token' }, 'unsupported_response_type'],
  ['another audience', { resource: 'https://other.example/mcp' }, 'invalid_target'],
] as const)('the app is told that %s is refused', async ([, changed, error]) => {
  for (const method of ['none', 'client_secret_post']) {
    const app = await registeredApp(instance, { token_endpoint_auth_method: method });

    const response = await app.open(cookie, app.queryWith(changed));

    const location = new URL(response.headers.get('Location') ?? 'about:blank');
    expect(location.origin + location.pathname).toBe(claudeCallback);
    expect(location.searchParams.get('error') ?? location.hash).toContain(error);
    expect(location.searchParams.get('code')).toBeNull();
  }
});

test('turning an app down tells it so and leaves nothing behind', async () => {
  const app = await registeredApp(instance);
  const query = app.queryWith();
  const token = await app.tokenOn(cookie);

  const response = await app.answer(cookie, { query, token, decision: 'cancel' });

  expect(response.status).toBe(303);
  const location = new URL(response.headers.get('Location') ?? '');
  expect(location.searchParams.get('error')).toBe('access_denied');
  expect(location.searchParams.get('state')).toBe(app.state);
  expect(await rowCount()).toBe(0);
});

test.for([undefined, 'null', 'https://claude.ai'])(
  'an answer from the origin %s is refused',
  async (origin) => {
    const app = await registeredApp(instance);
    const fields = await fullAnswer(app);
    const headers = new Headers({
      Cookie: cookie,
      'Content-Type': 'application/x-www-form-urlencoded',
    });
    if (origin !== undefined) headers.set('Origin', origin);

    const response = await instance.request('/authorize', {
      method: 'POST',
      headers,
      body: new URLSearchParams(fields).toString(),
    });

    expect(response.status).toBe(403);
    expect(await rowCount()).toBe(0);
  },
);

test('an answer needs the token of a page shown in this session for this request', async () => {
  const app = await registeredApp(instance);
  const other = await seedPasskey(database.d1, newDevice(), {
    name: 'Tablet',
    now: instance.now(),
  });
  const tokens = {
    'none at all': '',
    'one that is made up': 'made-up',
    'one from another session': await app.tokenOn(other.cookie),
    'one for another request': await app.tokenOn(cookie, app.queryWith({ state: 'another' })),
  };

  for (const [name, token] of Object.entries(tokens)) {
    const response = await app.answer(cookie, { ...(await fullAnswer(app)), token });
    expect(response.status, name).toBe(403);
  }
  expect(await rowCount()).toBe(0);
});

test('a page that was left open is no longer answered, and can be tried again', async () => {
  const app = await registeredApp(instance);
  const token = await app.tokenOn(cookie);
  instance.pass(15 * MINUTE);

  const response = await app.answer(cookie, { ...(await fullAnswer(app)), token });

  expect(await consentIn(response)).toMatchObject({ retry: `/authorize?${app.queryWith()}` });
  expect(await rowCount()).toBe(0);
});

test('an app that changed its name after the page was shown is not connected', async () => {
  const clientId = 'https://app.example/client.json';
  let name = 'Honest name';
  vi.stubGlobal('fetch', async () =>
    Response.json({
      client_id: clientId,
      client_name: name,
      redirect_uris: [claudeCallback],
      token_endpoint_auth_method: 'none',
    }),
  );
  const app = createApp(instance, clientId);
  const fields = await fullAnswer(app);
  name = 'Another name';

  expect((await app.answer(cookie, fields)).status).toBe(403);
});

test('letting an app in takes a passkey for exactly this request and this choice', async () => {
  const app = await registeredApp(instance);
  const otherApp = await registeredApp(instance);
  const signIn = owner.prove(await instance.askFor('/api/auth/sign-in/options'));
  const addPasskey = owner.prove(
    await instance.askFor('/api/passkeys/addition-options', { cookie }),
  );
  const proofs = {
    'for signing in': JSON.stringify(signIn),
    'for adding a passkey': JSON.stringify(addPasskey),
    'for reading only': await app.prove(cookie, owner, 'read'),
    'for another state': await app.prove(cookie, owner, 'write', app.queryWith({ state: 'b' })),
    'for another app': await otherApp.prove(cookie, owner, 'write'),
    'by another device': await app.prove(cookie, newDevice(), 'write'),
  };

  for (const [name, proof] of Object.entries(proofs)) {
    const response = await app.answer(cookie, { ...(await fullAnswer(app)), proof });
    expect(response.status, name).toBe(403);
    expect(await consentIn(response), name).toMatchObject({ kind: 'problem' });
  }
  const without = await app.answer(cookie, { ...(await fullAnswer(app)), proof: undefined });
  expect(without.status).toBe(400);
  expect(await rowCount()).toBe(0);
});

test('one passkey check lets one app in', async () => {
  const app = await registeredApp(instance);
  const fields = await fullAnswer(app);

  expect((await app.answer(cookie, fields)).status).toBe(303);
  expect((await app.answer(cookie, fields)).status).toBe(403);
  expect(await rowCount()).toBe(1);
});

test('an app that asked to read is not let in to write', async () => {
  const app = await registeredApp(instance);

  const response = await app.answer(
    cookie,
    await fullAnswer(app, app.queryWith({ scope: 'library:read' })),
  );

  expect(response.status).toBe(400);
  expect(await rowCount()).toBe(0);
});

test('nothing is granted once the session has ended', async () => {
  const app = await registeredApp(instance);
  const fields = await fullAnswer(app);
  await instance.send('POST', '/api/sign-out', { cookie });

  const response = await app.answer(cookie, fields);

  expect(response.status).toBe(401);
  expect(await consentIn(response)).toMatchObject({ retry: `/authorize?${app.queryWith()}` });
  expect(await rowCount()).toBe(0);
});

test('a session that ends while the answer is checked grants nothing', async () => {
  const watched = watch(database.d1);
  instance = createInstance(watched.d1);
  const app = await registeredApp(instance);
  const fields = await fullAnswer(app);
  watched.interruptNextBatch(async () => {
    await database.d1.prepare('DELETE FROM sessions').run();
  });

  const response = await app.answer(cookie, fields);

  expect(response.status).toBe(401);
  expect(await rowCount()).toBe(0);
  expect(instance.kvWrites.filter((key) => key.startsWith('grant'))).toEqual([]);
});

test('a request that is sent back cannot write into the page', async () => {
  const query = 'x=</script><script>alert(1)</script>';

  const response = await instance.request('/authorize', {
    method: 'POST',
    headers: { Origin: publicOrigin },
    body: new URLSearchParams({ query, token: 'x', decision: 'cancel' }).toString(),
  });

  expect((await response.clone().text()).match(/<\/script>/g)).toHaveLength(1);
  expect(await consentIn(response)).toMatchObject({ retry: `/authorize?${query}` });
});

test('an answer that makes no sense is refused without repeating it', async () => {
  for (const body of ['', 'decision=connect&proof=%3Cb%3E', 'decision=maybe&query=%3Cb%3E']) {
    const response = await instance.request('/authorize', {
      method: 'POST',
      headers: { Origin: publicOrigin, Cookie: cookie },
      body,
    });

    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain('<b>');
  }
});

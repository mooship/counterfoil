import { generateKeyPairSync } from 'node:crypto';
import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { watch } from '../storage/watched-d1.ts';
import type { Authenticator } from './authenticator.ts';
import {
  cookieFrom,
  createInstance,
  errorCode,
  type Instance,
  newDevice,
  openDatabase,
  rotatedToken,
  setupToken,
} from './instance.ts';

const wrongToken = 'a+wrong+setup+token+that+nobody+chose+00003=';
const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

let database: Awaited<ReturnType<typeof openDatabase>>;
let instance: Instance;
let device: Authenticator;

beforeAll(async () => {
  database = await openDatabase();
}, 30_000);

afterAll(() => database.close());

beforeEach(async () => {
  await database.empty();
  instance = createInstance(database.d1);
  device = newDevice();
  await instance.setUp(device);
});

const ask = () => instance.askFor('/api/auth/sign-in/options');
const answerWith = (proof: unknown) =>
  instance.send('POST', '/api/auth/sign-in', { body: { proof } });
const statusWith = async (cookie: string) =>
  (await instance.send('GET', '/api/sessions', { cookie })).status;
const count = (table: string) =>
  database.d1.prepare(`SELECT count(*) AS n FROM ${table}`).first<number>('n');

test('asking to sign in names no passkeys and requires user verification', async () => {
  const options = await ask();

  expect(options).toMatchObject({ rpId: 'stubs.example', userVerification: 'required' });
  expect(options).not.toHaveProperty('allowCredentials');
});

test('a challenge works once, and not again with a new signature', async () => {
  const asked = await ask();
  const proof = device.prove(asked);

  expect((await answerWith(proof)).status).toBe(204);

  expect(await errorCode(await answerWith(proof))).toBe('passkey_refused');
  expect(await errorCode(await answerWith(device.prove(asked)))).toBe('passkey_refused');
});

test('of simultaneous answers to one challenge, one wins', async () => {
  const asked = await ask();
  // Each is properly signed with a counter that moves on, so only the challenge is shared.
  const proofs = Array.from({ length: 3 }, () => device.prove(asked));

  const responses = await Promise.all(proofs.map(answerWith));

  expect(responses.map(({ status }) => status).toSorted()).toEqual([204, 403, 403]);
  expect(await count('sessions')).toBe(1);
});

test.for([
  [5 * MINUTE - 1, 204],
  [5 * MINUTE, 403],
] as const)('a challenge answered after %i ms gets %i', async ([wait, status]) => {
  const asked = await ask();
  instance.pass(wait);

  expect((await answerWith(device.prove(asked))).status).toBe(status);
});

test('a used challenge stays used when it expires during the request', async () => {
  const asked = await ask();
  instance.pass(5 * MINUTE - 1);
  expect((await answerWith(device.prove(asked))).status).toBe(204);

  // Time passes as the passkey is looked up, once the challenge has been found to be in time.
  let lookedUp = 0;
  const slow = {
    prepare: (sql: string) => {
      if (/^select .* from "passkeys"/i.test(sql)) {
        lookedUp += 1;
        late.pass(1);
      }
      return database.d1.prepare(sql);
    },
    batch: (statements: D1PreparedStatement[]) => database.d1.batch(statements),
  } as unknown as D1Database;
  const late = createInstance(slow);
  late.pass(instance.now() - late.now());
  const again = await late.send('POST', '/api/auth/sign-in', {
    body: { proof: device.prove(asked) },
  });

  expect(lookedUp).toBe(1);
  expect(await errorCode(again)).toBe('passkey_refused');
});

test('used challenges are cleared away once they have expired', async () => {
  await instance.signIn(device);
  instance.pass(5 * MINUTE);
  await instance.signIn(device);

  expect(await count('used_challenges')).toBe(1);
});

test('nothing is written for anyone who has not proved who they are', async () => {
  const watched = watch(database.d1);
  const on = createInstance(watched.d1);
  const proof = device.prove(await on.askFor('/api/auth/sign-in/options'));
  const finish = (path: string, body: object) => on.send('POST', `/api/auth/${path}`, { body });
  const wrong = { token: wrongToken, name: 'Phone' };
  const madeUp = newDevice().make({ challenge: 'bm90LWdpdmVu' });

  const responses = [
    await finish('sign-in', { proof: { ...proof, id: 'unknown', rawId: 'unknown' } }),
    await finish('sign-in', { proof: newDevice().prove({ challenge: 'bm90LWdpdmVu' }) }),
    await finish('sign-in', {
      proof: device.prove(await on.askFor('/api/auth/sign-in/options'), { key: otherKey }),
    }),
    await finish('setup/options', wrong),
    await finish('setup', { ...wrong, answer: madeUp }),
    await finish('setup/options', { token: setupToken, name: 'Phone' }),
    await on.send('GET', '/api/sessions', { cookie: '__Host-session=made-up' }),
  ];

  expect(responses.map(({ status }) => status)).toEqual([403, 403, 403, 403, 403, 403, 401]);
  expect(watched.ran.length).toBeGreaterThan(0);
  expect(watched.ran.map(({ sql }) => sql).filter((sql) => !/^select/i.test(sql))).toEqual([]);
});

test('a challenge changed in any part is refused', async () => {
  const { challenge } = await ask();
  for (const place of [0, 20, 40, challenge.length - 3]) {
    const other = challenge[place] === 'A' ? 'B' : 'A';
    const changed = challenge.slice(0, place) + other + challenge.slice(place + 1);
    const response = await answerWith(device.prove({ challenge: changed }));
    expect(await errorCode(response), `${place}`).toBe('passkey_refused');
  }
});

test('a used challenge is not new again when it is spelled another way', async () => {
  const { challenge } = await ask();
  expect((await answerWith(device.prove({ challenge }))).status).toBe(204);

  // Its last character carries two bits that decoding throws away.
  const bytes = Buffer.from(challenge, 'base64url');
  const alphabet = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'];
  const spellings = alphabet
    .map((last) => challenge.slice(0, -1) + last)
    .filter((other) => other !== challenge && Buffer.from(other, 'base64url').equals(bytes));
  expect(spellings).toHaveLength(3);
  for (const other of [...spellings, `${challenge}=`]) {
    const response = await answerWith(device.prove({ challenge: other }));
    expect(await errorCode(response), other).toBe('passkey_refused');
  }
});

test('rotating the setup token leaves sessions open, and only voids unanswered challenges', async () => {
  const cookie = await instance.signIn(device);
  const asked = await ask();
  const rotated = createInstance(database.d1, { token: rotatedToken });

  const late = await rotated.send('POST', '/api/auth/sign-in', {
    body: { proof: device.prove(asked) },
  });

  expect(await errorCode(late)).toBe('passkey_refused');
  expect((await rotated.send('GET', '/api/sessions', { cookie })).status).toBe(200);
  expect(await rotated.signIn(device)).not.toBe('');
});

const { privateKey: otherKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });

test.for([
  ['another origin', { origin: 'https://evil.example' }],
  ['the same host over HTTP', { origin: 'http://stubs.example' }],
  ['another relying party', { rpId: 'example' }],
  ['no user verification', { isVerified: false }],
  ['a challenge never given', { challenge: 'bm90LWdpdmVu' }],
  ['the wrong type', { type: 'webauthn.create' }],
  ['a frame on another site', { crossOrigin: true }],
  ['another key', { key: otherKey }],
] as const)('refuses an answer with %s', async ([, wrong]) => {
  const response = await answerWith(device.prove(await ask(), wrong));

  expect(await errorCode(response)).toBe('passkey_refused');
  expect(response.headers.get('Set-Cookie')).toBeNull();
  expect(await count('sessions')).toBe(0);
});

test('a new passkey is checked as strictly', async () => {
  await database.empty();
  const wrongs = [
    { origin: 'https://evil.example' },
    { rpId: 'example' },
    { isVerified: false },
    { challenge: 'bm90LWdpdmVu' },
    { type: 'webauthn.get' },
    { crossOrigin: true },
  ];
  for (const wrong of wrongs) {
    const body = { token: setupToken, name: 'Phone' };
    const asked = await instance.askFor('/api/auth/setup/options', { body });
    const response = await instance.send('POST', '/api/auth/setup', {
      body: { ...body, answer: newDevice().make(asked, wrong) },
    });
    expect(await errorCode(response), JSON.stringify(wrong)).toBe('setup_refused');
  }
  expect(await count('passkeys')).toBe(0);
});

test('an unknown passkey is refused just as a known one that fails', async () => {
  const unknown = await answerWith(newDevice().prove(await ask()));
  const failed = await answerWith(device.prove(await ask(), { key: otherKey }));

  expect(unknown.status).toBe(failed.status);
  expect([...unknown.headers]).toEqual([...failed.headers]);
  expect(await unknown.text()).toBe(await failed.text());
});

test('a counter that does not move on is refused, unless the device never counts', async () => {
  expect((await answerWith(device.prove(await ask(), { counter: 0 }))).status).toBe(204);
  expect((await answerWith(device.prove(await ask(), { counter: 0 }))).status).toBe(204);
  expect((await answerWith(device.prove(await ask(), { counter: 8 }))).status).toBe(204);
  expect((await answerWith(device.prove(await ask(), { counter: 8 }))).status).toBe(403);
  expect((await answerWith(device.prove(await ask(), { counter: 0 }))).status).toBe(403);
  expect((await answerWith(device.prove(await ask(), { counter: 9 }))).status).toBe(204);
});

test('of simultaneous answers with one counter, one wins', async () => {
  const proofs = [];
  for (let place = 0; place < 3; place += 1) {
    proofs.push(device.prove(await ask(), { counter: 3 }));
  }

  const responses = await Promise.all(proofs.map(answerWith));

  expect(responses.map(({ status }) => status).toSorted()).toEqual([204, 403, 403]);
});

test('a challenge is good only for what it was made for', async () => {
  const cookie = await instance.signIn(device);
  const forSignIn = await ask();
  const forDeletion = await instance.askFor('/api/passkeys/deletion-options', {
    cookie,
    body: { id: 'any' },
  });

  const signIn = await answerWith(device.prove(forDeletion));
  const deletion = await instance.send('DELETE', '/api/passkeys/any', {
    cookie,
    body: { proof: device.prove(forSignIn) },
  });

  expect(await errorCode(signIn)).toBe('passkey_refused');
  expect(await errorCode(deletion)).toBe('passkey_refused');
});

test('the cookie has every attribute it should, and the database only the hash of its token', async () => {
  const response = await answerWith(device.prove(await ask()));

  const [cookie = '', ...attributes] = (response.headers.get('Set-Cookie') ?? '').split('; ');
  expect(cookie).toMatch(/^__Host-session=[\w-]{43}$/);
  expect(attributes.toSorted()).toEqual([
    'HttpOnly',
    `Max-Age=${(30 * DAY) / 1000}`,
    'Path=/',
    'SameSite=Lax',
    'Secure',
  ]);
  const { results } = await database.d1.prepare('SELECT * FROM sessions').all();
  expect(JSON.stringify(results)).not.toContain(cookie.split('=')[1]);
});

test('only http://localhost gets the plain cookie that Safari needs there', async () => {
  const origin = 'http://localhost:5173';
  await database.empty();
  const local = createInstance(database.d1, { origin });
  const localDevice = newDevice();
  const body = { token: setupToken, name: 'Phone' };
  const site = { origin, rpId: 'localhost' };
  const asked = await local.askFor('/api/auth/setup/options', { body });
  await local.send('POST', '/api/auth/setup', {
    body: { ...body, answer: localDevice.make(asked, site) },
  });
  const proof = localDevice.prove(await local.askFor('/api/auth/sign-in/options'), site);
  const response = await local.send('POST', '/api/auth/sign-in', { body: { proof } });

  expect(response.headers.get('Set-Cookie')).toMatch(
    /^session=[\w-]{43}; Max-Age=2592000; Path=\/; HttpOnly; SameSite=Lax$/,
  );
  // A real instance takes no notice of that name.
  expect(await statusWith(cookieFrom(response))).toBe(401);
});

test('a session left alone ends after 30 days', async () => {
  const cookie = await instance.signIn(device);

  instance.pass(30 * DAY);

  expect(await statusWith(cookie)).toBe(401);
});

test('a session in use is renewed once a day, and ends at 90 days all the same', async () => {
  const cookie = await instance.signIn(device);
  const expiry = () =>
    database.d1.prepare('SELECT expires_at FROM sessions').first<number>('expires_at');
  const start = instance.now();
  const use = () => instance.send('GET', '/api/sessions', { cookie });

  instance.pass(DAY - 1);
  expect((await use()).headers.get('Set-Cookie')).toBeNull();
  expect(await expiry()).toBe(start + 30 * DAY);

  instance.pass(1);
  expect((await use()).headers.get('Set-Cookie')).toContain(`${cookie}; Max-Age=2592000`);
  expect(await expiry()).toBe(start + 31 * DAY);

  for (let day = 20; day <= 80; day += 20) {
    instance.pass(20 * DAY - (day === 20 ? DAY : 0));
    expect((await use()).status).toBe(200);
  }
  expect(await expiry()).toBe(start + 90 * DAY);

  instance.pass(10 * DAY - 1);
  expect((await use()).status).toBe(200);
  instance.pass(1);
  expect((await use()).status).toBe(401);
});

test('signing in again ends the session that the browser already had, and no other', async () => {
  const old = await instance.signIn(device);
  const elsewhere = await instance.signIn(device);
  const proof = device.prove(await ask());

  const response = await instance.send('POST', '/api/auth/sign-in', {
    cookie: old,
    body: { proof },
  });

  expect(response.status).toBe(204);
  const next = (response.headers.get('Set-Cookie') ?? '').split(';')[0] ?? '';
  const statusOf = async (cookie: string) =>
    (await instance.send('GET', '/api/sessions', { cookie })).status;
  expect(await statusOf(old)).toBe(401);
  expect(await statusOf(elsewhere)).toBe(200);
  expect(await statusOf(next)).toBe(200);
});

test('a sign-in that fails leaves the session that the browser had', async () => {
  const cookie = await instance.signIn(device);

  await instance.send('POST', '/api/auth/sign-in', {
    cookie,
    body: { proof: newDevice().prove(await ask()) },
  });

  expect((await instance.send('GET', '/api/sessions', { cookie })).status).toBe(200);
});

test('signing out ends the session itself, not only the cookie', async () => {
  const cookie = await instance.signIn(device);
  // Also due for renewal, whose cookie must not outlive the sign-out.
  instance.pass(2 * DAY);

  const response = await instance.send('POST', '/api/sign-out', { cookie });

  expect(response.status).toBe(204);
  expect(response.headers.getSetCookie().at(-1)).toMatch(/^__Host-session=; Max-Age=0;.*Secure/);
  expect(await statusWith(cookie)).toBe(401);
});

test('a made-up session is refused just as no session is', async () => {
  const none = await instance.send('GET', '/api/sessions');
  const invented = await instance.send('GET', '/api/sessions', {
    cookie: '__Host-session=made-up',
  });

  expect(none.status).toBe(401);
  expect([...invented.headers]).toEqual([...none.headers]);
  expect(await invented.text()).toBe(await none.text());
});

test('everything under /api is private unless it is for signing in, even what does not exist', async () => {
  for (const path of ['/api', '/api/missing', '/api/passkeys', '/api/auth', '/api//auth/sign-in']) {
    expect((await instance.send('GET', path)).status, path).toBe(401);
  }
  expect((await instance.send('GET', '/api/auth/missing')).status).toBe(404);
});

test.for([
  ['another site', 'https://evil.example'],
  ['a page that hides its origin', 'null'],
  ['a subdomain', 'https://a.stubs.example'],
  ['nowhere', ''],
] as const)('a write from %s is refused', async ([, origin]) => {
  const cookie = await instance.signIn(device);

  for (const [method, path] of [
    ['POST', '/api/sign-out'],
    ['DELETE', '/api/sessions/any'],
    ['POST', '/api/auth/sign-in/options'],
  ] as const) {
    const response = await instance.send(method, path, {
      cookie,
      headers: { Origin: origin },
    });
    expect(await errorCode(response)).toBe('wrong_origin');
  }
  expect(await statusWith(cookie)).toBe(200);
});

test('attempts are counted by network, and refused before anything is looked up', async () => {
  instance.limitWith(async () => false);
  const headers = { 'CF-Connecting-IP': '2001:db8:1:2:3:4:5:6' };

  const response = await instance.send('POST', '/api/auth/sign-in/options', { headers });

  expect(response.status).toBe(429);
  expect(await errorCode(response)).toBe('too_many_attempts');
  expect(instance.attempts.at(-1)).toBe('sign-in 2001:db8:1:2');
});

test('reading does not count as an attempt, or another site could use them all up', async () => {
  instance.attempts.length = 0;

  for (const path of ['sign-in', 'sign-in/options', 'setup', 'missing']) {
    await instance.send('GET', `/api/auth/${path}`, {
      headers: { Origin: 'https://evil.example' },
    });
  }

  expect(instance.attempts).toEqual([]);
});

test('signing in stops if attempts cannot be counted, and an open session goes on', async () => {
  const cookie = await instance.signIn(device);
  instance.limitWith(() => Promise.reject(new Error('private details')));

  const response = await instance.send('POST', '/api/auth/sign-in/options');

  expect(response.status).toBe(500);
  expect(await response.text()).not.toContain('private');
  expect(await statusWith(cookie)).toBe(200);
});

test('the log holds nothing that identifies or lets anyone in', async () => {
  const cookie = await instance.signIn(device);
  await answerWith(newDevice().prove(await ask()));
  await instance.send('DELETE', '/api/sessions/private-id', {
    cookie,
    headers: { 'CF-Connecting-IP': '192.0.2.1' },
  });

  const names = new Set(instance.logs.flatMap((entry) => Object.keys(entry)));
  expect([...names].toSorted()).toEqual([
    'durationMs',
    'errorCode',
    'requestId',
    'route',
    'status',
  ]);
  expect(new Set(instance.logs.map(({ route }) => route))).toEqual(
    new Set([
      '/api/auth/setup/options',
      '/api/auth/setup',
      '/api/auth/sign-in/options',
      '/api/auth/sign-in',
      '/api/sessions/:id',
    ]),
  );
});

test('signing in clears the connections that have lapsed, and no other', async () => {
  const add = (id: string, expiresAt: number) =>
    database.d1
      .prepare(
        `INSERT INTO connected_apps (id, client_id, client_name, redirect_host, scopes, expires_at, created_at, updated_at)
        VALUES (?, ?, 'An app', 'app.example', '[]', ?, 0, 0)`,
      )
      .bind(id, id, expiresAt)
      .run();
  const kept = async () => {
    const { results } = await database.d1
      .prepare('SELECT id FROM connected_apps ORDER BY id')
      .all<{ id: string }>();
    return results.map(({ id }) => id);
  };
  await add('lapsed', instance.now());
  await add('working', instance.now() + 1);

  await instance.signIn(device);

  expect(await kept()).toEqual(['working']);
  instance.pass(1);
  await instance.signIn(device);
  expect(await kept()).toEqual([]);
});

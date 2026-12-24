import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import {
  createInstance,
  errorCode,
  type Instance,
  newDevice,
  openDatabase,
  reopenSetup,
  setupToken,
} from './instance.ts';

const MINUTE = 60 * 1000;

let database: Awaited<ReturnType<typeof openDatabase>>;
let instance: Instance;

beforeAll(async () => {
  database = await openDatabase();
}, 30_000);

afterAll(() => database.close());

beforeEach(async () => {
  await database.empty();
  instance = createInstance(database.d1);
});

const askWith = async (token: string, on = instance) =>
  on.send('POST', '/api/auth/setup/options', { body: { token } });

const countPasskeys = () =>
  database.d1.prepare('SELECT count(*) AS n FROM passkeys').first<number>('n');

test('the setup token enrols the first passkey, which can then sign in', async () => {
  const device = newDevice();

  const response = await instance.setUp(device);

  expect(response.status).toBe(204);
  expect(response.headers.get('Set-Cookie')).toBeNull();
  expect(await instance.signIn(device)).toMatch(/^__Host-session=/);
});

test('asks for a passkey that is kept on the device and checks who is there', async () => {
  expect(
    await instance.askFor('/api/auth/setup/options', { body: { token: setupToken } }),
  ).toMatchObject({
    rp: { id: 'stubs.example', name: 'Stubs' },
    attestation: 'none',
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  });
});

test('a wrong token, a used one and a closed setup all look the same', async () => {
  const wrong = await askWith('another-token-that-is-long-enough');
  await instance.setUp(newDevice());
  const used = await askWith(setupToken);
  const closed = await askWith('a-new-token-while-setup-is-closed', createInstance(database.d1));
  const rotated = await askWith(
    'a-rotated-token-without-reopening',
    createInstance(database.d1, { token: 'a-rotated-token-without-reopening' }),
  );

  const answers = await Promise.all(
    [wrong, used, closed, rotated].map(async (response) => ({
      status: response.status,
      headers: [...response.headers],
      body: await response.text(),
    })),
  );
  expect(answers[0]).toMatchObject({ status: 403, body: expect.stringContaining('setup_refused') });
  expect(new Set(answers.map((answer) => JSON.stringify(answer))).size).toBe(1);
});

test('setup that began before another finished cannot finish too', async () => {
  const body = { token: setupToken };
  const late = await instance.askFor('/api/auth/setup/options', { body });
  await instance.setUp(newDevice());

  const response = await instance.send('POST', '/api/auth/setup', {
    body: { ...body, name: 'Late', answer: newDevice().make(late) },
  });

  expect(await errorCode(response)).toBe('setup_refused');
  expect(await countPasskeys()).toBe(1);
});

test.for(['first run', 'reopened'])(
  'of simultaneous uses of one setup token, one wins: %s',
  async (state) => {
    let on = instance;
    let token = setupToken;
    let before = 0;
    if (state === 'reopened') {
      await instance.setUp(newDevice());
      token = 'a-rotated-token-of-32-characters';
      on = createInstance(database.d1, { token });
      await reopenSetup(database.d1, on.now());
      before = 1;
    }
    // Each has a good challenge and a passkey of its own, so only the token is shared.
    const bodies = [];
    for (let place = 0; place < 10; place += 1) {
      const asked = await on.askFor('/api/auth/setup/options', { body: { token } });
      bodies.push({ token, name: `Device ${place}`, answer: newDevice().make(asked) });
    }

    const responses = await Promise.all(
      bodies.map((body) => on.send('POST', '/api/auth/setup', { body })),
    );

    expect(responses.map(({ status }) => status).toSorted()).toEqual([204, ...Array(9).fill(403)]);
    expect(await countPasskeys()).toBe(before + 1);
  },
);

test('a rotated token reopens setup for 15 minutes, for one passkey', async () => {
  const lost = newDevice();
  const found = newDevice();
  await instance.setUp(lost);
  const token = 'a-rotated-token-of-32-characters';
  const rotated = createInstance(database.d1, { token });
  await reopenSetup(database.d1, rotated.now());

  rotated.pass(15 * MINUTE - 1);
  expect((await rotated.setUp(found)).status).toBe(204);

  expect(await errorCode(await askWith(token, rotated))).toBe('setup_refused');
  expect(await rotated.signIn(found)).not.toBe('');
});

test('reopening ends after 15 minutes, even for setup that has begun', async () => {
  await instance.setUp(newDevice());
  const token = 'a-rotated-token-of-32-characters';
  const rotated = createInstance(database.d1, { token });
  await reopenSetup(database.d1, rotated.now());
  rotated.pass(14 * MINUTE);
  const asked = await rotated.askFor('/api/auth/setup/options', { body: { token } });

  rotated.pass(MINUTE);

  expect(await errorCode(await askWith(token, rotated))).toBe('setup_refused');
  const finished = await rotated.send('POST', '/api/auth/setup', {
    body: { token, name: 'Late', answer: newDevice().make(asked) },
  });
  expect(await errorCode(finished)).toBe('setup_refused');
});

test('reopening without rotating the token does nothing', async () => {
  await instance.setUp(newDevice());
  await reopenSetup(database.d1, instance.now());

  expect(await errorCode(await askWith(setupToken))).toBe('setup_refused');
});

test('the documented statement reopens setup', async () => {
  const [statement = ''] =
    /INSERT OR REPLACE INTO setup_reopenings[^;]+;/.exec(
      readFileSync('docs/recovering-access.md', 'utf8'),
    ) ?? [];

  await database.d1.prepare(statement).run();
  await database.d1.prepare(statement).run();

  const { results } = await database.d1
    .prepare('SELECT abs(created_at - unixepoch() * 1000) < 60000 AS is_now FROM setup_reopenings')
    .all();
  expect(results).toEqual([{ is_now: 1 }]);
});

test('the setup token is not stored', async () => {
  await instance.setUp(newDevice());

  const { results } = await database.d1.prepare('SELECT * FROM passkeys').all();

  expect(results).toHaveLength(1);
  expect(JSON.stringify(results)).not.toContain(setupToken);
});

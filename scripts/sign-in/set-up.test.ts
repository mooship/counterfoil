import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import {
  createInstance,
  errorCode,
  type Instance,
  newDevice,
  openDatabase,
  reopenSetup,
  rotatedToken,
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
  on.send('POST', '/api/auth/setup/options', { body: { token, name: 'Phone' } });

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
    await instance.askFor('/api/auth/setup/options', {
      body: { token: setupToken, name: 'Phone' },
    }),
  ).toMatchObject({
    rp: { id: 'stubs.example', name: 'Stubs' },
    attestation: 'none',
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  });
});

test('a wrong token, a used one and a closed setup all look the same', async () => {
  const wrong = await askWith('a+wrong+setup+token+that+nobody+chose+00003=');
  await instance.setUp(newDevice());
  const used = await askWith(setupToken);
  const closed = await askWith(
    'a+wrong+setup+token+that+nobody+chose+00003=',
    createInstance(database.d1),
  );
  const rotated = await askWith(rotatedToken, createInstance(database.d1, { token: rotatedToken }));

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
  const body = { token: setupToken, name: 'Late' };
  const late = await instance.askFor('/api/auth/setup/options', { body });
  await instance.setUp(newDevice());

  const response = await instance.send('POST', '/api/auth/setup', {
    body: { ...body, answer: newDevice().make(late) },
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
      token = rotatedToken;
      on = createInstance(database.d1, { token });
      await reopenSetup(database.d1, on.now());
      before = 1;
    }
    // Each has a good challenge and a passkey of its own, so only the token is shared.
    const bodies = [];
    for (let place = 0; place < 10; place += 1) {
      const asked = await on.askFor('/api/auth/setup/options', { body: { token, name: 'Phone' } });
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
  const token = rotatedToken;
  const rotated = createInstance(database.d1, { token });
  await reopenSetup(database.d1, rotated.now());

  rotated.pass(15 * MINUTE - 1);
  expect((await rotated.setUp(found)).status).toBe(204);

  expect(await errorCode(await askWith(token, rotated))).toBe('setup_refused');
  expect(await rotated.signIn(found)).not.toBe('');
});

test('reopening ends after 15 minutes, even for setup that has begun', async () => {
  await instance.setUp(newDevice());
  const token = rotatedToken;
  const rotated = createInstance(database.d1, { token });
  await reopenSetup(database.d1, rotated.now());
  rotated.pass(14 * MINUTE);
  const asked = await rotated.askFor('/api/auth/setup/options', { body: { token, name: 'Phone' } });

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

test('a used token stays used, even once its passkey is deleted', async () => {
  const phone = newDevice();
  await instance.setUp(phone);
  await instance.addPasskey(await instance.signIn(phone), phone, newDevice(), 'Laptop');
  await database.d1.batch(
    ['DELETE FROM sessions', "DELETE FROM passkeys WHERE name = 'Phone'"].map((sql) =>
      database.d1.prepare(sql),
    ),
  );
  await reopenSetup(database.d1, instance.now());
  expect(await errorCode(await askWith(setupToken))).toBe('setup_refused');

  await database.d1.prepare('DELETE FROM passkeys').run();
  expect(await errorCode(await askWith(setupToken))).toBe('setup_refused');
});

test('a reopening dated in the future is not open yet', async () => {
  await instance.setUp(newDevice());
  const rotated = createInstance(database.d1, { token: rotatedToken });
  await reopenSetup(database.d1, rotated.now() + 365 * 24 * 60 * MINUTE);

  expect(await errorCode(await askWith(rotatedToken, rotated))).toBe('setup_refused');
});

test('using a reopening clears it away', async () => {
  await instance.setUp(newDevice());
  const rotated = createInstance(database.d1, { token: rotatedToken });
  await reopenSetup(database.d1, rotated.now());

  await rotated.setUp(newDevice());

  const left = await database.d1
    .prepare('SELECT count(*) AS n FROM setup_reopenings')
    .first<number>('n');
  expect(left).toBe(0);
});

test('a name that would be refused is refused before a device is asked for a passkey', async () => {
  for (const name of [' ', 'x'.repeat(61)]) {
    const response = await instance.send('POST', '/api/auth/setup/options', {
      body: { token: setupToken, name },
    });
    expect(await errorCode(response)).toBe('invalid_input');
  }
});

test('the setup token is not stored', async () => {
  await instance.setUp(newDevice());

  const { results } = await database.d1.prepare('SELECT * FROM used_setup_tokens').all();

  expect(results).toHaveLength(1);
  expect(JSON.stringify(results)).not.toContain(setupToken);
});

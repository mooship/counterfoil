import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { createInstance, type Instance, newDevice, openDatabase, seedPasskey } from './instance.ts';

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

type Answer = { sessionId: string; library: string; expiresAt: string; now: string };

async function whoIs(cookie: string): Promise<Answer> {
  const response = await instance.send('GET', '/api/auth/session', { cookie });
  expect(response.status).toBe(200);
  return (await response.json()) as Answer;
}

/** As setting up leaves it, which is where an instance's own mark comes from. */
async function setUp() {
  const device = newDevice();
  await instance.setUp(device);
  return { device, cookie: await instance.signIn(device) };
}

test('the session says which session it is, until when, and what time the server has', async () => {
  const { cookie } = await setUp();
  const id = await database.d1.prepare('SELECT id FROM sessions').first<string>('id');

  const answer = await whoIs(cookie);

  expect(answer.sessionId).toBe(id);
  expect(answer.now).toBe(new Date(instance.now()).toISOString());
  expect(Date.parse(answer.expiresAt) - Date.parse(answer.now)).toBe(30 * 24 * 60 * 60 * 1000);
  // A digest, which gives nothing of the setup token away.
  expect(answer.library).toMatch(/^[\w-]{43}$/);
});

test('the library is the same for every session and passkey of an instance', async () => {
  const { device, cookie } = await setUp();
  const { library } = await whoIs(cookie);
  const other = await seedPasskey(database.d1, newDevice(), {
    name: 'Laptop',
    now: instance.now(),
  });

  expect((await whoIs(await instance.signIn(device))).library).toBe(library);
  expect((await whoIs(other.cookie)).library).toBe(library);
});

test('it is another library once everything has been deleted', async () => {
  const { device, cookie } = await setUp();
  const { library } = await whoIs(cookie);
  const proof = device.prove(await instance.askFor('/api/delete-everything/options', { cookie }));
  await instance.send('POST', '/api/delete-everything', { cookie, body: { proof } });

  expect((await whoIs(await instance.signIn(device))).library).not.toBe(library);
});

test('it is another library on another database, set up at another time', async () => {
  const first = await whoIs((await setUp()).cookie);
  await database.empty();
  instance = createInstance(database.d1);
  instance.pass(1000);

  expect((await whoIs((await setUp()).cookie)).library).not.toBe(first.library);
});

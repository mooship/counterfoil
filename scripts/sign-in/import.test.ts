import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import type { Authenticator } from './authenticator.ts';
import {
  createInstance,
  errorCode,
  type Instance,
  newDevice,
  openDatabase,
  seedPasskey,
} from './instance.ts';

let database: Awaited<ReturnType<typeof openDatabase>>;
let instance: Instance;
let phone: Authenticator;
let cookie: string;

beforeAll(async () => {
  database = await openDatabase();
}, 30_000);
afterAll(() => database.close());

beforeEach(async () => {
  await database.empty();
  for (const table of ['taste_rules', 'import_parts', 'preferences']) {
    await database.d1.prepare(`DELETE FROM ${table}`).run();
  }
  instance = createInstance(database.d1);
  phone = newDevice();
  ({ cookie } = await seedPasskey(database.d1, phone, { name: 'Phone', now: instance.now() }));
});

const at = '2026-12-01T00:00:00.000Z';
const rule = {
  id: '019ad72a-0000-7000-8000-000000000001',
  kind: 'avoid',
  text: 'private words',
  active: true,
  createdAt: at,
  updatedAt: at,
};
const about = {
  format: 'counterfoil-library',
  version: 1,
  exportedAt: at,
  preferences: { timeZone: 'Pacific/Auckland' },
};
const counts = { titles: 0, stubs: 0, viewings: 0, suggestions: 0, tasteRules: 1, changes: 0 };

const post = (path: string, body: unknown, as = cookie) =>
  instance.send('POST', `/api/import${path}`, { cookie: as, body });
const state = async () =>
  (await instance.send('GET', '/api/import', { cookie })).json() as Promise<object>;
const rules = () =>
  database.d1.prepare('SELECT count(*) AS held FROM taste_rules').first<number>('held');

/** Everything that comes before the owner's yes. */
async function sendFile() {
  const started = await post('', { about, counts });
  const { id } = (await started.json()) as { id: string };
  expect((await post('/part', { id, number: 1, list: 'tasteRules', records: [rule] })).status).toBe(
    204,
  );
  return id;
}

async function check(id: string) {
  const response = await post('/check', { id });
  expect(response.status).toBe(200);
  return response.json();
}

const ask = (id: string, as = cookie) =>
  instance.askFor('/api/import/options', { cookie: as, body: { id } });

test('a file is checked, agreed to with a passkey, and then the library', async () => {
  expect(await state()).toEqual({ isLibraryEmpty: true, waiting: null, finished: null });
  const id = await sendFile();

  expect(await check(id)).toEqual({
    counts,
    exportedAt: at,
    timeZone: 'Pacific/Auckland',
    isOverDailyWrites: false,
  });
  expect(await state()).toEqual({ isLibraryEmpty: true, waiting: id, finished: null });
  expect(await rules()).toBe(0);

  const done = await post('/finish', { id, proof: phone.prove(await ask(id)) });
  expect(done.status).toBe(204);
  expect(await rules()).toBe(1);
  expect(await state()).toEqual({ isLibraryEmpty: false, waiting: null, finished: id });
});

test('a session alone brings nothing into the library', async () => {
  const id = await sendFile();
  await check(id);
  const proof = newDevice().prove(await ask(id));

  expect(await errorCode(await post('/finish', { id }))).toBe('invalid_input');
  expect(await errorCode(await post('/finish', { id, proof }))).toBe('passkey_refused');
  expect(await rules()).toBe(0);
});

test('a check is for one file, one session and one time', async () => {
  const other = await instance.signIn(phone);
  const old = phone.prove(await ask(await sendFile()));
  const id = await sendFile();
  await check(id);
  const elsewhere = phone.prove(await ask(id, other));
  const adding = phone.prove(await instance.askFor('/api/passkeys/addition-options', { cookie }));
  const taking = phone.prove(
    await instance.askFor('/api/export/options', { cookie, body: { kind: 'library' } }),
  );

  for (const proof of [old, elsewhere, adding, taking]) {
    expect(await errorCode(await post('/finish', { id, proof }))).toBe('passkey_refused');
  }
  const proof = phone.prove(await ask(id));
  expect((await post('/finish', { id, proof })).status).toBe(204);
  expect(await errorCode(await post('/finish', { id, proof }))).toBe('passkey_refused');
});

test('a check to import does nothing else', async () => {
  const proof = phone.prove(await ask(await sendFile()));

  expect(await errorCode(await post('/../passkeys/options', { proof }))).toBe('passkey_refused');
  const exporting = await instance.send('POST', '/api/export', {
    cookie,
    body: { kind: 'library', proof },
  });
  expect(await errorCode(exporting)).toBe('passkey_refused');
});

test('what was not checked as a whole is not imported, even with a passkey', async () => {
  const id = await sendFile();
  const proof = phone.prove(await ask(id));

  expect(await errorCode(await post('/finish', { id, proof }))).toBe('import_gone');
  expect(await rules()).toBe(0);
});

test('a library that is no longer empty is left as it is', async () => {
  const id = await sendFile();
  await check(id);
  const proof = phone.prove(await ask(id));
  await database.d1
    .prepare("INSERT INTO taste_rules VALUES ('mine', 'avoid', 'mine', 1, 1, 1)")
    .run();

  expect(await errorCode(await post('/finish', { id, proof }))).toBe('library_not_empty');
  expect(await rules()).toBe(1);
  expect(await errorCode(await post('', { about, counts }))).toBe('library_not_empty');
});

test('an import that is done is known as such when it is asked for again', async () => {
  const id = await sendFile();
  await check(id);
  const [first, second] = [phone.prove(await ask(id)), phone.prove(await ask(id))];

  expect((await post('/finish', { id, proof: first })).status).toBe(204);
  expect((await post('/finish', { id, proof: second })).status).toBe(204);
  expect(await rules()).toBe(1);
});

test('one tab does not forget the file of another', async () => {
  const id = await sendFile();
  const other = '019ad72a-0000-7000-8000-000000000009';

  for (const body of [{}, { id: other }]) {
    await instance.send('DELETE', '/api/import', { cookie, body });
  }

  expect(await state()).toMatchObject({ waiting: id });
});

test('giving up forgets the file', async () => {
  const id = await sendFile();

  const given = await instance.send('DELETE', '/api/import', { cookie, body: { id } });
  expect(given.status).toBe(204);
  expect(await state()).toEqual({ isLibraryEmpty: true, waiting: null, finished: null });
  expect(await errorCode(await post('/check', { id }))).toBe('import_gone');
});

const routes = [
  ['GET', ''],
  ['POST', ''],
  ['POST', '/part'],
  ['POST', '/check'],
  ['POST', '/options'],
  ['POST', '/finish'],
  ['DELETE', ''],
] as const;

test.for(routes)(
  '%s /api/import%s takes a session, and not the token of an app',
  async ([method, path]) => {
    const response = await instance.request(`/api/import${path}`, {
      method,
      headers: { Origin: 'https://stubs.example', Authorization: 'Bearer an-invented-token' },
    });

    expect(response.status).toBe(401);
  },
);

test.for([
  ['an unknown field', { ...rule, mood: 'wistful' }],
  ['a missing one', { ...rule, kind: undefined }],
  ['a value that is not allowed', { ...rule, kind: 'adore' }],
] as const)('a record with %s is refused', async ([, record]) => {
  const { id } = (await (await post('', { about, counts })).json()) as { id: string };
  const part = { id, number: 1, list: 'tasteRules', records: [record] };

  expect(await errorCode(await post('/part', part))).toBe('import_damaged');
});

test('one record may be longer than a request may otherwise be, up to a limit', async () => {
  const { id } = (await (await post('', { about, counts })).json()) as { id: string };
  const part = (text: string) => ({
    id,
    number: 1,
    list: 'tasteRules',
    records: [{ ...rule, text }],
  });

  // Refused for what it says, so it was read.
  expect(await errorCode(await post('/part', part('x'.repeat(500_000))))).toBe('import_damaged');
  expect(await errorCode(await post('/part', part('x'.repeat(1024 * 1024))))).toBe('too_large');
  expect(await errorCode(await post('/check', part('x'.repeat(500_000))))).toBe('too_large');
});

test('the logs hold nothing of the file', async () => {
  const id = await sendFile();
  await check(id);

  expect(JSON.stringify(instance.logs)).not.toMatch(/private|Auckland/);
  expect(JSON.stringify(instance.logs)).not.toContain(id);
});

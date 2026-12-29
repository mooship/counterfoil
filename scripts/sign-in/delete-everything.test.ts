import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { applySql } from '../migrations/library.ts';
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

const rule = { id: '019ad72a-0000-7000-8000-000000000001' };

beforeEach(async () => {
  await database.empty();
  instance = createInstance(database.d1);
  phone = newDevice();
  ({ cookie } = await seedPasskey(database.d1, phone, { name: 'Phone', now: instance.now() }));
  await applySql(
    database.d1,
    `DELETE FROM taste_rules;
    INSERT INTO taste_rules VALUES ('${rule.id}', 'avoid', 'private words', 1, 1, 1)`,
  );
});

const ask = (as = cookie) => instance.askFor('/api/delete-everything/options', { cookie: as });
const remove = (body: unknown, as = cookie) =>
  instance.send('POST', '/api/delete-everything', { cookie: as, body });
const held = () => database.d1.prepare('SELECT count(*) AS n FROM taste_rules').first<number>('n');
const recorded = () =>
  database.d1.prepare('SELECT count(*) AS n FROM deletions').first<number>('n');

test('a passkey check made for it deletes everything, and signs this browser out', async () => {
  const before = (await recorded()) ?? 0;

  const response = await remove({ proof: phone.prove(await ask()) });

  expect(response.status).toBe(204);
  expect(response.headers.get('Set-Cookie')).toMatch(/^__Host-session=;.*Max-Age=0/);
  // The browser's own cache, and not its storage, which would remove the service worker.
  expect(response.headers.get('Clear-Site-Data')).toBe('"cache"');
  expect(await held()).toBe(0);
  expect(await recorded()).toBe(before + 1);
  expect(await errorCode(await instance.send('GET', '/api/sessions', { cookie }))).toBe(
    'not_signed_in',
  );
});

test('a session alone, or a check made for something else, deletes nothing', async () => {
  const other = await instance.signIn(phone);
  const stranger = newDevice().prove(await ask());
  const elsewhere = phone.prove(await ask(other));
  const exporting = phone.prove(
    await instance.askFor('/api/export/options', { cookie, body: { kind: 'library' } }),
  );
  const adding = phone.prove(await instance.askFor('/api/passkeys/addition-options', { cookie }));
  const late = phone.prove(await ask());
  const before = await recorded();

  expect(await errorCode(await remove({}))).toBe('invalid_input');
  for (const proof of [stranger, elsewhere, exporting, adding]) {
    expect(await errorCode(await remove({ proof }))).toBe('passkey_refused');
  }
  instance.pass(5 * 60 * 1000);
  expect(await errorCode(await remove({ proof: late }))).toBe('passkey_refused');

  expect(await held()).toBe(1);
  expect(await recorded()).toBe(before);
});

test('a check works once', async () => {
  const first = phone.prove(await ask());
  expect((await remove({ proof: first })).status).toBe(204);
  const again = await instance.signIn(phone);

  expect(await errorCode(await remove({ proof: first }, again))).toBe('passkey_refused');
});

test('it takes a session, from this app’s own pages, and no app’s token', async () => {
  for (const path of ['/api/delete-everything/options', '/api/delete-everything']) {
    const token = await instance.request(path, {
      method: 'POST',
      headers: { Origin: 'https://stubs.example', Authorization: 'Bearer an-invented-token' },
    });
    expect(token.status).toBe(401);
    const elsewhere = await instance.send('POST', path, {
      cookie,
      headers: { Origin: 'https://elsewhere.example' },
    });
    expect(await errorCode(elsewhere)).toBe('wrong_origin');
  }
  expect(await held()).toBe(1);
});

test('afterwards a passkey signs in to an empty app, which takes an export file back', async () => {
  const post = (path: string, body: unknown, as: string) =>
    instance.send('POST', path, { cookie: as, body });
  const exportLibrary = async (as: string) => {
    const options = await instance.askFor('/api/export/options', {
      cookie: as,
      body: { kind: 'library' },
    });
    const started = await post('/api/export', { kind: 'library', proof: phone.prove(options) }, as);
    const { ticket } = (await started.json()) as { ticket: string };
    const part = await post('/api/export/part', { kind: 'library', ticket }, as);
    return JSON.parse(await part.text()) as Record<string, unknown>;
  };
  const file = await exportLibrary(cookie);

  expect((await remove({ proof: phone.prove(await ask()) })).status).toBe(204);
  // The database keeps the true time, and the requests of this test go by another.
  await database.d1.prepare('UPDATE deletions SET deleted_at = ?').bind(instance.now()).run();
  instance.pass(1000);
  const again = await instance.signIn(phone);

  const listed = await post('/api/stubs/search', {}, again);
  expect(await listed.json()).toMatchObject({ items: [] });
  const state = await instance.send('GET', '/api/import', { cookie: again });
  expect(await state.json()).toEqual({ isLibraryEmpty: true, waiting: null, finished: null });

  const { format, version, exportedAt, preferences } = file;
  const counts = { titles: 0, stubs: 0, viewings: 0, suggestions: 0, tasteRules: 1, changes: 0 };
  const about = { format, version, exportedAt, preferences };
  const started = await post('/api/import', { about, counts }, again);
  const { id } = (await started.json()) as { id: string };
  await post(
    '/api/import/part',
    { id, number: 1, list: 'tasteRules', records: file['tasteRules'] },
    again,
  );
  expect((await post('/api/import/check', { id }, again)).status).toBe(200);
  const proof = phone.prove(
    await instance.askFor('/api/import/options', { cookie: again, body: { id } }),
  );
  expect((await post('/api/import/finish', { id, proof }, again)).status).toBe(204);
  expect(await held()).toBe(1);
});

test('the logs hold nothing of what was deleted', async () => {
  await remove({ proof: phone.prove(await ask()) });

  expect(JSON.stringify(instance.logs)).not.toMatch(/private/);
});

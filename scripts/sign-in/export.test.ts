import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { exportKindSchema } from '#domain/library-export.ts';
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
  await database.d1.prepare('DELETE FROM taste_rules').run();
  await database.d1.prepare('DELETE FROM preferences').run();
  await database.d1
    .prepare("INSERT INTO taste_rules VALUES ('rule', 'avoid', 'private words', 1, 1, 1)")
    .run();
  instance = createInstance(database.d1);
  phone = newDevice();
  ({ cookie } = await seedPasskey(database.d1, phone, { name: 'Phone', now: instance.now() }));
});

type Kind = 'library' | 'viewings';

const ask = (kind: Kind, as = cookie) =>
  instance.askFor('/api/export/options', { cookie: as, body: { kind } });
const start = (body: object, as = cookie) =>
  instance.send('POST', '/api/export', { cookie: as, body });
const readPart = (body: object, as = cookie) =>
  instance.send('POST', '/api/export/part', { cookie: as, body });

async function begin(kind: Kind, as = cookie) {
  const response = await start({ kind, proof: phone.prove(await ask(kind, as)) }, as);
  expect(response.status).toBe(200);
  return (await response.json()) as { ticket: string; fileName: string };
}

test('a fresh check opens the library, which is not stored on its way', async () => {
  const { ticket, fileName } = await begin('library');
  const response = await readPart({ kind: 'library', ticket });

  expect(fileName).toBe('counterfoil-library-2026-12-24.json');
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(response.headers.get('Content-Type')).toBe('text/plain; charset=utf-8');
  expect(response.headers.has('Next-Part')).toBe(false);
  expect(await response.json()).toMatchObject({ tasteRules: [{ text: 'private words' }] });
});

test('the table comes with the mark that says it is UTF-8', async () => {
  const { ticket, fileName } = await begin('viewings');
  const response = await readPart({ kind: 'viewings', ticket });

  expect(fileName).toBe('counterfoil-viewings-2026-12-24.csv');
  const bytes = new Uint8Array(await response.arrayBuffer());
  expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
});

test('the file is named by the day it is where the owner is', async () => {
  await database.d1
    .prepare("INSERT INTO preferences VALUES ('owner', 'Pacific/Auckland', 1, 1)")
    .run();
  instance.pass(12 * 60 * 60 * 1000);

  expect((await begin('library')).fileName).toBe('counterfoil-library-2026-12-25.json');
});

test('a session alone gets nothing', async () => {
  const proof = newDevice().prove(await ask('library'));

  expect(await errorCode(await start({ kind: 'library' }))).toBe('invalid_input');
  expect(await errorCode(await start({ kind: 'library', proof }))).toBe('passkey_refused');
  expect(await errorCode(await readPart({ kind: 'library' }))).toBe('invalid_input');
  for (const ticket of ['AAAA', 'passkey Phone.AAAA', '.']) {
    expect(await errorCode(await readPart({ kind: 'library', ticket }))).toBe('export_expired');
  }
});

test.for(['/api/export/options', '/api/export', '/api/export/part'])(
  '%s takes a session, and not the token of an app',
  async (path) => {
    const response = await instance.request(path, {
      method: 'POST',
      headers: {
        Origin: 'https://stubs.example',
        Authorization: 'Bearer an-invented-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ kind: 'library' }),
    });

    expect(response.status).toBe(401);
  },
);

test('a check is good once', async () => {
  const proof = phone.prove(await ask('library'));

  expect((await start({ kind: 'library', proof })).status).toBe(200);
  expect(await errorCode(await start({ kind: 'library', proof }))).toBe('passkey_refused');
});

test('a check for something else does not export, nor one for the other file', async () => {
  const adding = await instance.askFor('/api/passkeys/addition-options', { cookie });
  const signingIn = await instance.askFor('/api/auth/sign-in/options');
  const viewings = await ask('viewings');

  for (const asked of [adding, signingIn, viewings]) {
    const response = await start({ kind: 'library', proof: phone.prove(asked) });
    expect(await errorCode(response)).toBe('passkey_refused');
  }
});

test('a check to export does nothing else', async () => {
  const response = await instance.send('POST', '/api/passkeys/options', {
    cookie,
    body: { proof: phone.prove(await ask('library')) },
  });

  expect(await errorCode(response)).toBe('passkey_refused');
});

test('a check or a ticket of one session is of no use in another', async () => {
  const other = await instance.signIn(phone);
  const { ticket } = await begin('library', other);
  const proof = phone.prove(await ask('library', other));

  expect(await errorCode(await start({ kind: 'library', proof }))).toBe('passkey_refused');
  expect(await errorCode(await readPart({ kind: 'library', ticket }))).toBe('export_expired');
  expect((await readPart({ kind: 'library', ticket }, other)).status).toBe(200);
});

test('a ticket is for one kind of file and ten minutes, and ends with the session', async () => {
  const { ticket } = await begin('viewings');
  const part = { kind: 'viewings', ticket };

  expect(await errorCode(await readPart({ kind: 'library', ticket }))).toBe('export_expired');
  instance.pass(10 * 60 * 1000 - 1);
  expect((await readPart(part)).status).toBe(200);
  instance.pass(1);
  expect(await errorCode(await readPart(part))).toBe('export_expired');

  const { ticket: later } = await begin('viewings');
  await instance.send('POST', '/api/sign-out', { cookie, body: {} });
  expect((await readPart({ kind: 'viewings', ticket: later })).status).toBe(401);
});

test('removing the passkey ends its tickets, in a session of another one too', async () => {
  const laptop = newDevice();
  const { id } = await seedPasskey(database.d1, laptop, { name: 'Laptop', now: instance.now() });
  const started = await start({ kind: 'library', proof: laptop.prove(await ask('library')) });
  const { ticket } = (await started.json()) as { ticket: string };
  const { ticket: other } = await begin('library');
  expect((await readPart({ kind: 'library', ticket })).status).toBe(200);

  const asked = await instance.askFor('/api/passkeys/deletion-options', { cookie, body: { id } });
  const removed = await instance.send('DELETE', `/api/passkeys/${id}`, {
    cookie,
    body: { proof: phone.prove(asked) },
  });
  expect(removed.status).toBe(204);

  expect(await errorCode(await readPart({ kind: 'library', ticket }))).toBe('export_expired');
  // Nor does it help to name the passkey that is left.
  const renamed = ticket.replace(id, 'passkey Phone');
  expect(await errorCode(await readPart({ kind: 'library', ticket: renamed }))).toBe(
    'export_expired',
  );
  expect((await readPart({ kind: 'library', ticket: other })).status).toBe(200);
});

test('a ticket cannot stand in for the challenge of a check', async () => {
  const { ticket } = await begin('library');
  const challenge = ticket.slice(ticket.lastIndexOf('.') + 1);
  const proof = phone.prove({ challenge });

  expect(await errorCode(await start({ kind: 'library', proof }))).toBe('passkey_refused');
});

test('a part says if the library has changed since the first', async () => {
  const { ticket } = await begin('library');
  const from = { mark: 'another', section: 5, after: '' };
  const response = await readPart({ kind: 'library', ticket, from });

  expect(response.status).toBe(409);
  expect(await errorCode(response)).toBe('library_changed');
});

test.for([
  { kind: 'everything' },
  { kind: 'library', extra: 1 },
  { kind: 'library', from: { mark: '', section: -1, after: '' } },
  { kind: 'library', from: { mark: '', section: 0, after: '', sql: '' } },
])('%j is refused', async (body) => {
  const { ticket } = await begin('library');
  expect(await errorCode(await readPart({ ticket, ...body }))).toBe('invalid_input');
});

test('the logs hold no words, names or tickets', async () => {
  for (const kind of exportKindSchema.options) {
    const { ticket } = await begin(kind);
    await readPart({ kind, ticket });
    expect(JSON.stringify(instance.logs)).not.toContain(ticket);
  }
  expect(instance.logs.at(-1)).toEqual({
    requestId: 'request-1',
    route: '/api/export/part',
    status: 200,
    durationMs: 0,
  });
  expect(JSON.stringify(instance.logs)).not.toMatch(/private|counterfoil-/);
});

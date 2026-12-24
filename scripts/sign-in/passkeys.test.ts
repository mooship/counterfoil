import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { createD1SignInStore } from '#infrastructure/d1/sign-in-store.ts';
import { watch } from '../storage/watched-d1.ts';
import type { Authenticator } from './authenticator.ts';
import { createInstance, errorCode, type Instance, newDevice, openDatabase } from './instance.ts';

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
  instance = createInstance(database.d1);
  phone = newDevice();
  await instance.setUp(phone, 'Phone');
  cookie = await instance.signIn(phone);
});

const add = (device: Authenticator, name: string) =>
  instance.addPasskey(cookie, phone, device, name);

/** The options for a new passkey, after confirming with the phone. */
async function askToAdd(as: string) {
  const proof = phone.prove(
    await instance.askFor('/api/passkeys/addition-options', { cookie: as }),
  );
  return instance.askFor('/api/passkeys/options', { cookie: as, body: { proof } });
}

type Listed = { id: string; name: string; lastUsedAt: string | null };

async function list(): Promise<Listed[]> {
  const response = await instance.send('GET', '/api/passkeys', { cookie });
  return ((await response.json()) as { passkeys: Listed[] }).passkeys;
}

const idOf = async (name: string) => (await list()).find((each) => each.name === name)?.id ?? '';

async function remove(id: string, confirmWith = phone, as = cookie) {
  const asked = await instance.askFor('/api/passkeys/deletion-options', { cookie: as });
  return instance.send('DELETE', `/api/passkeys/${id}`, {
    cookie: as,
    body: { proof: confirmWith.prove(asked) },
  });
}

test('another passkey can be added while signed in, and signs in too', async () => {
  const laptop = newDevice();

  expect((await add(laptop, 'Laptop')).status).toBe(204);

  expect(await instance.signIn(laptop)).not.toBe('');
  const passkeys = await list();
  expect(passkeys.map(({ name }) => name).toSorted()).toEqual(['Laptop', 'Phone']);
  expect(Object.keys(passkeys[0] ?? {}).toSorted()).toEqual([
    'createdAt',
    'id',
    'lastUsedAt',
    'name',
  ]);
});

test('a passkey cannot be added twice, or in the name of another session', async () => {
  expect(await errorCode(await add(phone, 'Again'))).toBe('passkey_refused');

  const other = await instance.signIn(phone);
  const asked = await askToAdd(other);
  const response = await instance.send('POST', '/api/passkeys', {
    cookie,
    body: { name: 'Swapped', answer: newDevice().make(asked) },
  });
  expect(await errorCode(response)).toBe('passkey_refused');
  expect(await list()).toHaveLength(1);
});

test('a name that is empty or a field that is unknown is refused', async () => {
  const asked = await askToAdd(cookie);
  const answer = newDevice().make(asked);
  for (const body of [{ name: ' ', answer }, { name: 'Laptop', answer, extra: 1 }, { answer }]) {
    const response = await instance.send('POST', '/api/passkeys', { cookie, body });
    expect(await errorCode(response)).toBe('invalid_input');
  }
});

test('deleting a passkey needs a fresh check, and ends its sessions', async () => {
  const laptop = newDevice();
  await add(laptop, 'Laptop');
  const laptopCookie = await instance.signIn(laptop);
  const id = await idOf('Laptop');

  const unconfirmed = await instance.send('DELETE', `/api/passkeys/${id}`, { cookie, body: {} });
  expect(await errorCode(unconfirmed)).toBe('invalid_input');
  expect(await errorCode(await remove(id, newDevice()))).toBe('passkey_refused');
  expect(await list()).toHaveLength(2);

  expect((await remove(id)).status).toBe(204);

  expect((await list()).map(({ name }) => name)).toEqual(['Phone']);
  const after = await instance.send('GET', '/api/passkeys', { cookie: laptopCookie });
  expect(after.status).toBe(401);
  const asked = await instance.askFor('/api/auth/sign-in/options');
  const signIn = await instance.send('POST', '/api/auth/sign-in', {
    body: { proof: laptop.prove(asked) },
  });
  expect(await errorCode(signIn)).toBe('passkey_refused');
});

test('a check asked for in one session does not confirm in another', async () => {
  await add(newDevice(), 'Laptop');
  const other = await instance.signIn(phone);
  const asked = await instance.askFor('/api/passkeys/deletion-options', { cookie: other });

  const response = await instance.send('DELETE', `/api/passkeys/${await idOf('Laptop')}`, {
    cookie,
    body: { proof: phone.prove(asked) },
  });

  expect(await errorCode(response)).toBe('passkey_refused');
});

test('the last passkey stays, even when two are deleted at once', async () => {
  expect(await errorCode(await remove(await idOf('Phone')))).toBe('last_passkey');
  expect(await errorCode(await remove('unknown'))).toBe('not_found');

  const laptop = newDevice();
  await add(laptop, 'Laptop');
  const laptopCookie = await instance.signIn(laptop);
  const [phoneId, laptopId] = [await idOf('Phone'), await idOf('Laptop')];
  const responses = await Promise.all([
    remove(laptopId, phone, cookie),
    remove(phoneId, laptop, laptopCookie),
  ]);

  expect(responses.filter(({ status }) => status === 204)).toHaveLength(1);
  const left = await database.d1.prepare('SELECT count(*) AS n FROM passkeys').first<number>('n');
  expect(left).toBe(1);
});

test('sessions can be listed and revoked', async () => {
  const other = await instance.signIn(phone);
  const read = async () => {
    const response = await instance.send('GET', '/api/sessions', { cookie });
    return (
      (await response.json()) as {
        sessions: { id: string; isCurrent: boolean }[];
      }
    ).sessions;
  };
  const sessions = await read();
  expect(sessions.map(({ isCurrent }) => isCurrent).toSorted()).toEqual([false, true]);
  const otherId = sessions.find(({ isCurrent }) => !isCurrent)?.id;

  const revoked = await instance.send('DELETE', `/api/sessions/${otherId}`, { cookie });
  const again = await instance.send('DELETE', `/api/sessions/${otherId}`, { cookie });

  expect([revoked.status, again.status]).toEqual([204, 404]);
  expect(await read()).toHaveLength(1);
  expect((await instance.send('GET', '/api/sessions', { cookie: other })).status).toBe(401);
});

test('nothing about signing in reaches the audit trail', async () => {
  await add(newDevice(), 'Laptop');
  await remove(await idOf('Laptop'));

  const changes = await database.d1.prepare('SELECT count(*) AS n FROM changes').first<number>('n');
  expect(changes).toBe(0);
});

test('a borrowed session cannot add a passkey without the owner', async () => {
  const thief = newDevice();
  const ask = (path: string) => instance.askFor(path, { cookie });
  const request = (proof?: unknown) =>
    instance.send('POST', '/api/passkeys/options', { cookie, body: { proof } });

  expect(await errorCode(await request())).toBe('invalid_input');
  const own = thief.prove(await ask('/api/passkeys/addition-options'));
  expect(await errorCode(await request(own))).toBe('passkey_refused');
  // Not even an answer that the owner gave for something else will do.
  const forDeletion = phone.prove(await ask('/api/passkeys/deletion-options'));
  expect(await errorCode(await request(forDeletion))).toBe('passkey_refused');
  const forSignIn = phone.prove(await instance.askFor('/api/auth/sign-in/options'));
  expect(await errorCode(await request(forSignIn))).toBe('passkey_refused');

  // Nor is the challenge for one step good for the other.
  const answer = thief.make(await ask('/api/passkeys/addition-options'));
  const added = await instance.send('POST', '/api/passkeys', {
    cookie,
    body: { name: 'Thief', answer },
  });
  expect(await errorCode(added)).toBe('passkey_refused');
  expect(await list()).toHaveLength(1);
});

test('a session that has expired is not listed', async () => {
  await instance.signIn(phone);
  await database.d1
    .prepare('UPDATE sessions SET expires_at = ? WHERE id = (SELECT max(id) FROM sessions)')
    .bind(instance.now())
    .run();

  const response = await instance.send('GET', '/api/sessions', { cookie });

  expect(((await response.json()) as { sessions: unknown[] }).sessions).toHaveLength(1);
});

test.for([
  ['is revoked', 'DELETE FROM sessions'],
  ['expires', 'UPDATE sessions SET expires_at = 1'],
] as const)(
  'nothing more is done for a session that %s while it is being served',
  async ([, end]) => {
    await add(newDevice(), 'Laptop');
    const laptopId = await idOf('Laptop');
    const names = async () => {
      const { results } = await database.d1.prepare('SELECT name FROM passkeys ORDER BY id').all();
      return results.map((row) => row['name']);
    };
    const watched = watch(database.d1);
    const on = createInstance(watched.d1);
    // The first batch records the use of a challenge, which is after the session was looked up.
    const endFirst = () =>
      watched.interruptNextBatch(async () => {
        await database.d1.prepare(end).run();
      });

    const asked = await askToAdd(cookie);
    endFirst();
    const added = await on.send('POST', '/api/passkeys', {
      cookie,
      body: { name: 'Too late', answer: newDevice().make(asked) },
    });
    expect(added.status).toBe(403);

    cookie = await instance.signIn(phone);
    const proof = phone.prove(await instance.askFor('/api/passkeys/deletion-options', { cookie }));
    endFirst();
    const deleted = await on.send('DELETE', `/api/passkeys/${laptopId}`, {
      cookie,
      body: { proof },
    });
    expect(await errorCode(deleted)).toBe('not_signed_in');

    expect(await names()).toEqual(['Phone', 'Laptop']);
  },
);

test('a session that has ended can neither end another nor be renewed', async () => {
  await instance.signIn(phone);
  const store = createD1SignInStore(database.d1);
  const now = new Date(instance.now());
  const [other, ended] = await store.listSessions(now);
  if (!other || !ended) throw new Error('There are not two sessions');
  const late = ended.expiresAt;
  await database.d1
    .prepare('UPDATE sessions SET expires_at = ? WHERE id = ?')
    .bind(late.getTime() + 1, other.id)
    .run();

  expect(await store.deleteSession(other.id, { sessionId: ended.id, now: late })).toBe(false);
  await store.renewSession({ ...ended, updatedAt: late, expiresAt: new Date(late.getTime() + 9) });

  expect((await store.listSessions(late)).map(({ id }) => id)).toEqual([other.id]);
});

test('a passkey can be deleted from its own session, which ends', async () => {
  await add(newDevice(), 'Laptop');

  expect((await remove(await idOf('Phone'))).status).toBe(204);

  expect((await instance.send('GET', '/api/passkeys', { cookie })).status).toBe(401);
});

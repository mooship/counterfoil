import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { CONNECTION_LIFE_MS } from '#application/ports/connected-apps.ts';
import { createD1ConnectedAppStore } from '#infrastructure/d1/connected-app-store.ts';
import { newDevice, openDatabase, seedPasskey } from '../sign-in/instance.ts';

const start = 1000;
const at = (time: number) => new Date(time);

let database: Awaited<ReturnType<typeof openDatabase>>;

beforeAll(async () => {
  database = await openDatabase();
}, 30_000);
afterAll(() => database.close());
beforeEach(() => database.empty());

async function addTo(store: ReturnType<typeof createD1ConnectedAppStore>, id: string, now: number) {
  return store.add(
    {
      id,
      clientId: 'client',
      clientName: 'Example assistant',
      redirectHost: 'claude.ai',
      scopes: ['library:read'],
      refreshTokenHash: null,
      refreshTokenKey: null,
      connectedAt: null,
      lastUsedAt: null,
      expiresAt: at(now + 10),
      createdAt: at(now),
    },
    { sessionId: 'session Phone', now: at(now) },
  );
}

test('adding an app clears away those that have expired, and no others', async () => {
  const store = createD1ConnectedAppStore(database.d1);
  await seedPasskey(database.d1, newDevice(), { name: 'Phone', now: start });
  await addTo(store, 'expired', start);
  await addTo(store, 'live', start + 5);

  expect(await addTo(store, 'new', start + 10)).toBe(true);

  const { results } = await database.d1.prepare('SELECT id FROM connected_apps ORDER BY id').all();
  expect(results).toEqual([{ id: 'live' }, { id: 'new' }]);
});

test('an app that never collected its tokens has nothing to renew', async () => {
  const store = createD1ConnectedAppStore(database.d1);
  await seedPasskey(database.d1, newDevice(), { name: 'Phone', now: start });
  await addTo(store, 'app', start);
  const renewal = { now: at(start + 1), expiresAt: at(start + 100) };

  expect(await store.renew('app', at(start + 10), renewal)).toBe(false);
  expect(await store.connect('app', renewal)).toBe(true);
  expect(await store.renew('app', at(start + 100), renewal)).toBe(true);
});

test('the hash of the latest refresh token is kept with the key, where there is one', async () => {
  const store = createD1ConnectedAppStore(database.d1);
  await seedPasskey(database.d1, newDevice(), { name: 'Phone', now: start });
  await addTo(store, 'app', start);

  for (const kept of [
    { refreshTokenHash: 'first', refreshTokenKey: null },
    { refreshTokenHash: 'second', refreshTokenKey: 'key' },
  ]) {
    expect(await store.keepRefreshToken('app', at(start + 10), kept)).toBe(true);
    expect(await store.find('app', at(start))).toMatchObject(kept);
  }
});

test('an app approved a year ago is gone, and cleared away when another is added', async () => {
  const store = createD1ConnectedAppStore(database.d1);
  await seedPasskey(database.d1, newDevice(), { name: 'Phone', now: start });
  await addTo(store, 'old', start);
  const later = start + CONNECTION_LIFE_MS;
  // As if it had been renewed all year.
  await database.d1
    .prepare('UPDATE connected_apps SET expires_at = ?1')
    .bind(later + 1000)
    .run();
  await database.d1
    .prepare('UPDATE sessions SET expires_at = ?1')
    .bind(later + 1000)
    .run();

  expect(await store.find('old', at(later - 1))).not.toBeNull();
  expect(await store.find('old', at(later))).toBeNull();
  expect(await store.list(at(later))).toEqual([]);
  await addTo(store, 'new', later);

  const { results } = await database.d1.prepare('SELECT id FROM connected_apps').all();
  expect(results).toEqual([{ id: 'new' }]);
});

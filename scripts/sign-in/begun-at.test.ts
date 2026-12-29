import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { callMcp, register, registeredApp } from '../connect/app.ts';
import type { Authenticator } from './authenticator.ts';
import {
  createInstance,
  type Instance,
  newDevice,
  openDatabase,
  publicOrigin,
  seedPasskey,
} from './instance.ts';

/*
 * A write that a deletion overtakes is refused by the time at which its request began. So
 * every way in has to say when that was, however long it takes to read what was sent.
 */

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
  instance = createInstance(database.d1);
  phone = newDevice();
  ({ cookie } = await seedPasskey(database.d1, phone, { name: 'Phone', now: instance.now() }));
});

/** A request whose body takes a second to arrive. */
function slow(method: string, body: unknown, headers: Record<string, string>): RequestInit {
  const stream = new ReadableStream(
    {
      pull(controller) {
        instance.pass(1000);
        controller.enqueue(new TextEncoder().encode(JSON.stringify(body)));
        controller.close();
      },
    },
    { highWaterMark: 0 },
  );
  return {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: stream,
    duplex: 'half',
  } as RequestInit;
}

const own = () => ({ Origin: publicOrigin, Cookie: cookie });

// First, as only an empty library takes a file.
test('the time zone and a file being imported go by the same time', async () => {
  const begunAt = instance.now();
  await instance.request('/api/preferences', slow('PUT', { timeZone: 'Europe/London' }, own()));
  const chosen = 'SELECT updated_at FROM preferences';
  expect(await database.d1.prepare(chosen).first('updated_at')).toBe(begunAt);

  const later = instance.now();
  const about = {
    format: 'counterfoil-library',
    version: 1,
    exportedAt: '2026-05-01T00:00:00.000Z',
    preferences: null,
  };
  const counts = { titles: 0, stubs: 0, viewings: 0, suggestions: 0, tasteRules: 1, changes: 0 };
  const started = await instance.request('/api/import', slow('POST', { about, counts }, own()));
  expect(started.status).toBe(200);
  const waiting = 'SELECT created_at FROM import_parts WHERE number = 0';
  expect(await database.d1.prepare(waiting).first('created_at')).toBe(later);
});

test('a write of this app says when its request began', async () => {
  const save = vi.spyOn(instance.library, 'save');
  const begunAt = new Date(instance.now());

  const response = await instance.request(
    '/api/taste-rules',
    slow('POST', { kind: 'avoid', text: 'fog' }, { ...own(), 'Idempotency-Key': 'begun-at-1' }),
  );

  expect(response.status).toBe(200);
  expect(instance.now()).toBeGreaterThan(begunAt.getTime());
  expect(save).toHaveBeenCalledExactlyOnceWith(expect.anything(), expect.anything(), begunAt);
});

test('a write of a connected app does too', async () => {
  await register(instance);
  const app = await registeredApp(instance);
  const { access_token } = await app.connect(cookie, phone);
  const save = vi.spyOn(instance.library, 'save');
  const begunAt = new Date(instance.now());
  const call = {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: {
      name: 'set_taste_rule',
      arguments: { idempotencyKey: 'begun-at-2', kind: 'avoid', text: 'mist' },
    },
  };

  const response = await instance.request(
    '/mcp',
    slow('POST', call, {
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${access_token}`,
    }),
  );

  expect(await response.text()).not.toContain('"isError":true');
  expect(instance.now()).toBeGreaterThan(begunAt.getTime());
  expect(save).toHaveBeenCalledExactlyOnceWith(expect.anything(), expect.anything(), begunAt);
  expect((await callMcp(instance, access_token)).status).toBe(200);
});

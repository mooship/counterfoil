import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, expect, onTestFinished, test, vi } from 'vitest';
import { callMcp, registeredApp } from '../connect/app.ts';
import type { Authenticator } from './authenticator.ts';
import {
  createInstance,
  errorCode,
  type Instance,
  newDevice,
  openDatabase,
  rotatedToken,
  seedPasskey,
} from './instance.ts';

const guide = readFileSync('docs/recovering-access.md', 'utf8');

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

/** The statements that the guide gives under a heading, exactly as its reader would copy them. */
function documentedSql(heading: string): string[] {
  const [, section = ''] = guide.split(`## ${heading}\n`);
  const [own = ''] = section.split(/^## /m);
  const blocks = [...own.matchAll(/```sql\n([\s\S]*?)```/g)].map(([, sql = '']) => sql);
  const statements = blocks.flatMap((sql) => sql.split(/(?<=;)\s*/)).map((sql) => sql.trim());
  return statements.filter((sql) => sql !== '');
}

const seed = (device: Authenticator, name: string) =>
  seedPasskey(database.d1, device, { name, now: instance.now() });

const statusWith = async (cookie: string) =>
  (await instance.send('GET', '/api/sessions', { cookie })).status;

async function trySigningIn(device: Authenticator) {
  const asked = await instance.askFor('/api/auth/sign-in/options');
  return instance.send('POST', '/api/auth/sign-in', { body: { proof: device.prove(asked) } });
}

test('the documented statement reopens setup, and can be run twice', async () => {
  const [statement = '', ...others] = documentedSql('Every device is lost');
  expect(others).toEqual([]);

  await database.d1.prepare(statement).run();
  await database.d1.prepare(statement).run();

  const { results } = await database.d1
    .prepare('SELECT abs(created_at - unixepoch() * 1000) < 60000 AS is_now FROM setup_reopenings')
    .all();
  expect(results).toEqual([{ is_now: 1 }]);
});

test('the documented statements sign one lost device out and keep the others', async () => {
  const lost = newDevice();
  const kept = newDevice();
  const { cookie: lostCookie } = await seed(lost, 'Lost phone');
  const { cookie: keptCookie } = await seed(kept, 'Kept laptop');
  const [list = '', ...deletions] = documentedSql('One device is lost');
  expect(deletions).toHaveLength(2);

  const { results } = await database.d1.prepare(list).all<{ id: string; name: string }>();
  expect(results.map(({ name }) => name)).toEqual(['Kept laptop', 'Lost phone']);
  for (const sql of deletions) {
    expect(sql).toContain("'PASTE-THE-ID'");
    await database.d1
      .prepare(
        sql.replace('PASTE-THE-ID', results.find(({ name }) => name === 'Lost phone')?.id ?? ''),
      )
      .run();
  }

  expect(await statusWith(lostCookie)).toBe(401);
  expect(await statusWith(keptCookie)).toBe(200);
  expect(await errorCode(await trySigningIn(lost))).toBe('passkey_refused');
});

test('the documented statements evict everyone, and only the new token enrols again', async () => {
  // The OAuth library reads the clock itself.
  vi.useFakeTimers({ toFake: ['Date'], now: instance.now() });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const intruder = newDevice();
  const owner = newDevice();
  await instance.setUp(intruder);
  const cookie = await instance.signIn(intruder);
  const app = await registeredApp(instance);
  const { access_token, refresh_token } = await app.connect(cookie, intruder);
  expect((await callMcp(instance, access_token)).status).toBe(200);

  for (const sql of documentedSql('Someone else got in')) await database.d1.prepare(sql).run();

  expect(await statusWith(cookie)).toBe(401);
  expect((await callMcp(instance, access_token)).status).toBe(401);
  expect((await app.refresh(refresh_token)).status).toBe(400);
  expect(await errorCode(await trySigningIn(intruder))).toBe('passkey_refused');
  await expect(instance.setUp(intruder)).rejects.toThrow('403');
  const rotated = createInstance(database.d1, { token: rotatedToken });
  expect((await rotated.setUp(owner)).status).toBe(204);
  expect(await rotated.signIn(owner)).not.toBe('');
});

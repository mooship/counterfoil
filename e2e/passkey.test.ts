/*
 * The journeys that use a passkey of the browser's own. Only Chromium can be given an
 * authenticator for a test, so these run there alone.
 */
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Page } from '@playwright/test';
import { owner } from '#application/in-memory/use-cases.ts';
import { libraryExportSchema } from '#domain/library-export.ts';
import { addVirtualAuthenticator } from '../scripts/sign-in/virtual-authenticator.ts';
import { appName, connectApp } from './mcp/test-setup.ts';
import {
  expect,
  type Instance,
  setUpPasskey,
  signIn,
  startSecureInstance,
  test,
  watch,
} from './test-setup.ts';

const FILM = 'Invented Lantern';

test.beforeEach(async ({ page }) => {
  await addVirtualAuthenticator(page);
});

async function setUpAndSignIn(page: Page, instance: Pick<Instance, 'origin' | 'setupToken'>) {
  await setUpPasskey(page, instance);
  await page.getByRole('link', { name: 'Go to sign in' }).click();
  await signIn(page);
}

async function seedViewing({ library, database }: Instance) {
  await library.add({ kind: 'film', name: FILM, year: 1998 }, owner);
  const titleId = await database.prepare('SELECT id FROM titles').first<string>('id');
  await library.log([{ titleId, rating: 7, reaction: 'Slow, and worth it.' }], owner);
}

/** Asking whether anyone is signed in is answered with 401, which Chromium reports as an error. */
const unexpected = (errors: string[]) => errors.filter((error) => !error.includes('401'));

test('adds the first passkey, after which setup is closed to the next browser', async ({
  page,
  instance,
  browser,
}) => {
  await setUpPasskey(page, instance);
  const context = await browser.newContext();
  const watched = await watch(context);
  const next = await context.newPage();
  await addVirtualAuthenticator(next);

  await next.goto(`${instance.origin}/setup`);
  await next.getByLabel('Setup token').fill(instance.setupToken);
  await next.getByLabel('Name for this passkey').fill('Another device');
  await next.getByRole('button', { name: 'Add passkey' }).click();

  await expect(next.getByRole('alert')).toContainText(
    'Setup is closed, or the token is not right.',
  );
  await expect(next.getByRole('link', { name: 'Go to sign in' })).toBeVisible();
  await context.close();
  expect(watched).toEqual({ problems: [], outside: [] });
});

test('signs in with a passkey, stays signed in, and again after signing out', async ({
  page,
  context,
  secure,
}) => {
  await setUpAndSignIn(page, secure);
  await page.getByRole('link', { name: 'Settings' }).click();
  const signOut = page.getByRole('button', { name: 'Sign out' });
  await expect(signOut).toBeVisible();
  expect(await context.cookies()).toEqual([
    expect.objectContaining({
      name: '__Host-session',
      domain: 'stubs.example',
      path: '/',
      httpOnly: true,
      secure: true,
      sameSite: 'Lax',
    }),
  ]);

  await page.reload();
  await signOut.click();
  const signInAgain = page.getByRole('button', { name: 'Sign in' });
  await expect(signInAgain).toBeVisible();
  expect(await context.cookies()).toEqual([]);

  await signInAgain.click();

  await expect(signOut).toBeVisible();
  const asked = secure.addresses.join(' ');
  expect(asked).not.toContain(secure.setupToken);
  expect(asked).not.toContain(encodeURIComponent(secure.setupToken));
  await expect.poll(secure.log).toContain('/api/sign-out');
  expect(secure.log()).not.toContain(secure.setupToken);
  expect(secure.log()).not.toContain('stubs.example');
  expect(unexpected(secure.errors)).toEqual([]);
});

test('connects an MCP client that the owner lets in', async ({ page, instance }) => {
  await setUpAndSignIn(page, instance);
  await seedViewing(instance);
  // Where a program on the owner's computer waits to be sent back to.
  const listener = createServer((_request, reply) => reply.end('You can close this.'));
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const callback = `http://127.0.0.1:${(listener.address() as AddressInfo).port}/callback`;

  const client = await connectApp(instance, callback, async (url) => {
    await page.goto(url.href);
    await expect(page.getByText(appName)).toBeVisible();
    await page.getByRole('radio', { name: /^Read and change/ }).check();
    await page.getByRole('button', { name: 'Connect with passkey' }).click();
    await page.waitForURL(`${callback}?**`);
    return page.url();
  });
  const found = await client.callTool({ name: 'search_library', arguments: {} });

  expect(JSON.stringify(found)).toContain(FILM);
  await client.close();
  listener.closeAllConnections();
  listener.close();
  await page.goto('/settings/apps');
  await expect(page.getByRole('heading', { level: 3, name: new RegExp(appName) })).toBeVisible();
});

test('takes a copy of the library away, and puts it into an empty instance', async ({
  page,
  secure,
  browser,
}) => {
  await setUpAndSignIn(page, secure);
  const { database, library } = secure;
  const name = '=Invented “Lantern”';
  await library.add({ kind: 'film', name, year: 1998, isDifferent: true }, owner);
  const titleId = await database.prepare('SELECT id FROM titles').first<string>('id');
  // More than one part takes, in letters that take two bytes each.
  const reaction = 'é'.repeat(4_000);
  const days = Array.from({ length: 20 }, (_, index) => `1999-01-${index + 10}`);
  await library.log(
    days.map((watchedOn) => ({ titleId, watchedOn, datePrecision: 'day', rating: 7, reaction })),
    owner,
  );

  async function take(action: string, saving: string) {
    await page.getByRole('button', { name: action }).click();
    const save = page.getByRole('button', { name: saving });
    const saved = page.waitForEvent('download');
    await save.click();
    const download = await saved;
    return {
      name: download.suggestedFilename(),
      text: await readFile(await download.path(), 'utf8'),
    };
  }
  await page.goto(`${secure.origin}/settings/export`);
  const taken = await take('Export everything', 'Save library file');
  await page.reload();
  const viewings = await take('Export viewings', 'Save viewings file');

  expect(taken.name).toMatch(/^counterfoil-library-\d{4}-\d\d-\d\d\.json$/);
  const copy = libraryExportSchema.parse(JSON.parse(taken.text));
  expect(copy.titles).toMatchObject([{ name, year: 1998 }]);
  expect(copy.viewings).toMatchObject(
    days.map((watchedOn) => ({ watchedOn, rating: 7, reaction })),
  );
  expect(secure.addresses.filter((address) => address.endsWith('/part')).length).toBeGreaterThan(2);
  expect(viewings.name).toMatch(/^counterfoil-viewings-.*\.csv$/);
  expect(viewings.text).toMatch(/^\uFEFF"Title",/);
  expect(viewings.text).toContain(`\r\n"'${name}","film",1998,,"1999-01-10","day","yes",`);
  expect(secure.addresses.join()).not.toMatch(/Invented|ticket/);
  expect(await page.evaluate('caches.keys()')).toEqual([]);
  expect(unexpected(secure.errors)).toEqual([]);
  await expect.poll(secure.log).toMatch(/"?\/api\/export\/part/);
  expect(secure.log()).not.toMatch(/Invented|counterfoil-/);

  // A browser of its own, as both instances have one address and would share passkeys.
  const context = await browser.newContext();
  const watched = await watch(context);
  const empty = await startSecureInstance(context);
  const other = await context.newPage();
  await addVirtualAuthenticator(other);
  await setUpAndSignIn(other, empty);
  // Listened for before the page is there, as the browser has to be told to.
  const choosing = other.waitForEvent('filechooser');
  await other.goto(`${empty.origin}/settings/import`);
  await other.getByRole('button', { name: 'Choose file' }).click();
  await (await choosing).setFiles({
    name: taken.name,
    mimeType: 'application/json',
    buffer: Buffer.from(taken.text),
  });
  await expect(other.getByRole('heading', { name: 'What is in the file' })).toBeVisible();
  await other.getByRole('button', { name: 'Import library' }).click();
  await expect(other.getByText('All that was in the file is now in your library.')).toBeVisible();
  await other.getByRole('link', { name: 'See your stubs' }).click();
  await expect(other.getByRole('link', { name })).toBeVisible();
  // Afresh, or a press while one screen changes into the next can be lost (#96).
  await other.goto(`${empty.origin}/`);
  await other.getByRole('link', { name }).click();

  const shown = other.getByRole('region', { name: 'Viewings' });
  await expect(shown).toContainText('Rated 7 out of 10');
  await expect(shown).toContainText(reaction);
  const kept = 'SELECT id, stub_id, reaction, watched_on, created_at FROM viewings ORDER BY id';
  expect((await empty.database.prepare(kept).all()).results).toEqual(
    (await database.prepare(kept).all()).results,
  );
  expect(empty.addresses.join()).not.toMatch(/Invented/);
  expect(unexpected(empty.errors)).toEqual([]);
  expect(empty.log()).not.toMatch(/Invented|counterfoil-/);
  await empty.close();
  await context.close();
  expect(watched).toEqual({ problems: [], outside: [] });
});

test('lets an app in, undoes what it did in Activity, and disconnects it', async ({
  page,
  secure,
}) => {
  const callback = 'http://127.0.0.1:3118/callback';
  const verifier = 'an-invented-verifier-that-is-long-enough-for-the-rule';
  const registered = await secure.fetch('/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Example <b>assistant</b>',
      redirect_uris: [callback],
      token_endpoint_auth_method: 'none',
    }),
  });
  const { client_id } = (await registered.json()) as { client_id: string };
  const query = new URLSearchParams({
    response_type: 'code',
    client_id,
    redirect_uri: callback,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    scope: 'library:read library:write',
    state: 'invented-state',
  });
  await setUpPasskey(page, secure);

  await page.goto(`${secure.origin}/authorize?${query}`);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Example assistant')).toBeVisible();
  // The library writes about an address like this one, and must not get to the log.
  await page.goto(`${secure.origin}/authorize?client_id=https://invented@app.example/client.json`);
  await expect(page.getByRole('heading', { name: 'The app was not connected' })).toBeVisible();
  await expect.poll(secure.log).toContain('unexpectedLog');
  await page.goto(`${secure.origin}/authorize?${query}`);
  await page.getByText('Read only').click();
  const returned = page.waitForRequest((request) => request.url().startsWith(callback));
  await page.getByRole('button', { name: 'Connect with passkey' }).click();

  const answer = new URL((await returned).url()).searchParams;
  expect(answer.get('state')).toBe('invented-state');
  const exchanged = await secure.fetch('/token', {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id,
      code: answer.get('code') ?? '',
      redirect_uri: callback,
      code_verifier: verifier,
    }),
  });
  const { access_token } = (await exchanged.json()) as { access_token: string };
  const reached = await secure.fetch('/mcp', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${access_token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'search_library', arguments: { text: 'invented words' } },
    }),
  });
  expect(await reached.text()).toContain('Nothing in the library fits.');

  // The app writes, and the owner undoes that and then ends the connection.
  const connected = await secure.database
    .prepare('SELECT id, client_name AS name FROM connected_apps')
    .first<{ id: string; name: string }>();
  await secure.library.add(
    { kind: 'film', name: FILM, year: 1998, isDifferent: true },
    {
      actor: 'assistant',
      clientId: connected?.id ?? '',
      clientName: connected?.name ?? '',
      begunAt: new Date(0),
    },
  );
  await page.goto(`${secure.origin}/settings/activity`);
  await expect(page.getByText(/^The app .*Example assistant/)).toBeVisible();
  await page.getByRole('button', { name: /^Undo this change to .*Invented Lantern/ }).click();
  await expect(page.getByText('Undone', { exact: true })).toBeVisible();
  expect(await secure.database.prepare('SELECT count(*) AS left FROM titles').first('left')).toBe(
    0,
  );
  await page.goto(`${secure.origin}/settings/apps`);
  await page.getByRole('button', { name: /^Disconnect .*Example assistant/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).click();
  await expect(page.getByText(/is disconnected\.$/)).toBeVisible();
  const refused = await secure.fetch('/mcp', {
    method: 'POST',
    headers: { Authorization: `Bearer ${access_token}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  expect(refused.status).toBe(401);

  // Nothing listens at the app's address here.
  expect(secure.errors.filter((error) => !error.includes('Failed to load'))).toEqual([]);
  expect(secure.log()).not.toMatch(
    new RegExp(`invented|assistant|${client_id}|${answer.get('code')}|${access_token}`),
  );
});

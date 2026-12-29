/*
 * The journeys that use a passkey of the browser's own. Only Chromium can be given an
 * authenticator for a test, so these run there alone.
 */
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Page } from '@playwright/test';
import { owner } from '#application/in-memory/use-cases.ts';
import { addVirtualAuthenticator } from '../scripts/sign-in/virtual-authenticator.ts';
import { appName, connectApp } from './mcp/test-setup.ts';
import {
  expect,
  type Instance,
  setUpPasskey,
  signIn,
  startInstance,
  test,
  watch,
} from './test-setup.ts';

const FILM = 'Invented Lantern';

test.beforeEach(async ({ page }) => {
  await addVirtualAuthenticator(page);
});

async function setUpAndSignIn(page: Page, instance: Instance) {
  await setUpPasskey(page, instance);
  await page.getByRole('link', { name: 'Go to sign in' }).click();
  await signIn(page);
}

async function seedViewing({ library, database }: Instance) {
  await library.add({ kind: 'film', name: FILM, year: 1998 }, owner);
  const titleId = await database.prepare('SELECT id FROM titles').first<string>('id');
  await library.log([{ titleId, rating: 7, reaction: 'Slow, and worth it.' }], owner);
}

async function exportLibrary(page: Page, instance: Instance): Promise<string> {
  await page.goto(`${instance.origin}/settings/export`);
  await page.getByRole('button', { name: 'Export everything' }).click();
  const downloading = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save library file' }).click();
  return (await downloading).path();
}

test('adds the first passkey, after which setup is closed', async ({ page, instance }) => {
  await setUpPasskey(page, instance);

  await page.goto('/setup');
  await page.getByLabel('Setup token').fill(instance.setupToken);
  await page.getByLabel('Name for this passkey').fill('Another device');
  await page.getByRole('button', { name: 'Add passkey' }).click();

  await expect(page.getByRole('link', { name: 'Go to sign in' })).toBeVisible();
  await expect(page.getByRole('alert')).not.toBeEmpty();
});

test('signs in with a passkey, and again after signing out', async ({ page, instance }) => {
  await setUpAndSignIn(page, instance);
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Counterfoil' })).toBeVisible();

  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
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

test('exports everything to a file', async ({ page, instance }) => {
  await setUpAndSignIn(page, instance);
  await seedViewing(instance);

  const file = JSON.parse(await readFile(await exportLibrary(page, instance), 'utf8'));

  expect(file).toMatchObject({
    titles: [{ name: FILM, year: 1998 }],
    viewings: [{ rating: 7, reaction: 'Slow, and worth it.' }],
  });
});

test('imports an export into an empty instance', async ({ page, instance, browser }) => {
  await setUpAndSignIn(page, instance);
  await seedViewing(instance);
  const file = await exportLibrary(page, instance);
  const empty = await startInstance();
  // A browser of its own, as both instances are on localhost and would share passkeys.
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const watched = await watch(context);
  const other = await context.newPage();
  await addVirtualAuthenticator(other);
  await setUpAndSignIn(other, empty);
  await other.goto(`${empty.origin}/settings/import`);

  const choosing = other.waitForEvent('filechooser');
  await other.getByRole('button', { name: 'Choose file' }).click();
  await (await choosing).setFiles(file);
  await expect(other.getByRole('heading', { name: 'What is in the file' })).toBeVisible();
  await other.getByRole('button', { name: 'Import library' }).click();
  await expect(other.getByText('All that was in the file is now in your library.')).toBeVisible();
  await other.getByRole('link', { name: 'See your stubs' }).click();
  await other.getByRole('link', { name: FILM }).click();

  const viewings = other.getByRole('region', { name: 'Viewings' });
  await expect(viewings).toContainText('Rated 7 out of 10');
  await expect(viewings).toContainText('Slow, and worth it.');
  await context.close();
  await empty.close();
  expect(watched).toEqual({ problems: [], outside: [] });
});

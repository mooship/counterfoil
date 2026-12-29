/* The journeys that need no passkey in the browser, which run in every engine. */
import { UnauthorizedError } from '@modelcontextprotocol/client';
import type { Page } from '@playwright/test';
import { owner } from '#application/in-memory/use-cases.ts';
import { appName, connectWithoutBrowser } from './mcp/test-setup.ts';
import { expect, type Instance, seedSession, test } from './test-setup.ts';

const FILM = 'Invented Lantern';
const SERIES = 'Invented Harbour';

/** A title typed by hand in the form that the Add tab opens, up to what was made of it. */
async function addByHand(page: Page, name: string, kind: 'Film' | 'Series') {
  await page.goto('/add');
  const form = page.getByRole('dialog', { name: 'Add a title' });
  await form.getByLabel('Title').fill(name);
  await form.getByRole('button', { name: `Add “${name}” by hand` }).click();
  await form.getByRole('radiogroup', { name: 'Film or series' }).getByText(kind).click();
  await form.getByRole('button', { name: 'I’ve seen it' }).click();
  return form;
}

async function openTitle(page: Page, name: string) {
  await page.goto('/');
  await page.getByRole('link', { name }).click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
}

const viewings = (page: Page) => page.getByRole('region', { name: 'Viewings' });

async function seedFilm({ library, database }: Instance) {
  await library.add({ kind: 'film', name: FILM, year: 1998 }, owner);
  const titleId = await database.prepare('SELECT id FROM titles').first<string>('id');
  if (!titleId) throw new Error('There is no title');
  return titleId;
}

test('logs a film with what was thought of it', async ({ page, context, instance }) => {
  await seedSession(context, instance);
  const form = await addByHand(page, FILM, 'Film');
  await form.getByRole('radiogroup', { name: 'Rating' }).getByText('8', { exact: true }).click();
  await form.getByRole('button', { name: 'Add a note' }).click();
  await form.getByLabel('What you thought').fill('Slow, and worth it.');
  await form.getByRole('button', { name: 'Log viewing' }).click();
  await expect(page.getByText(`Logged a viewing of ${FILM}.`)).toBeVisible();

  await openTitle(page, FILM);

  await expect(viewings(page).getByRole('listitem')).toHaveCount(1);
  await expect(viewings(page)).toContainText('Rated 8 out of 10');
  await expect(viewings(page)).toContainText('Slow, and worth it.');
});

test('logs a season of a series', async ({ page, context, instance }) => {
  await seedSession(context, instance);
  const form = await addByHand(page, SERIES, 'Series');
  await form.getByLabel('Season').selectOption({ label: 'Season 2' });
  await form.getByRole('button', { name: 'Log viewing' }).click();
  await expect(page.getByText(`Logged a viewing of ${SERIES}.`)).toBeVisible();

  await openTitle(page, SERIES);

  await expect(viewings(page).getByRole('listitem')).toHaveCount(1);
  await expect(viewings(page)).toContainText('Season 2');
});

test('corrects a viewing that was logged wrongly', async ({ page, context, instance }) => {
  await seedSession(context, instance);
  const titleId = await seedFilm(instance);
  await instance.library.log([{ titleId, rating: 3 }], owner);
  await openTitle(page, FILM);
  await expect(viewings(page)).toContainText('Rated 3 out of 10');

  await viewings(page).getByRole('button', { name: 'Edit the viewing with no date' }).click();
  const form = page.getByRole('dialog', { name: 'Correct this viewing' });
  await form.getByRole('radiogroup', { name: 'Rating' }).getByText('9', { exact: true }).click();
  await form.getByRole('button', { name: 'Save changes' }).click();
  await expect(form).toBeHidden();
  await page.reload();

  await expect(viewings(page).getByRole('listitem')).toHaveCount(1);
  await expect(viewings(page)).toContainText('Rated 9 out of 10');
  await expect(viewings(page)).not.toContainText('Rated 3 out of 10');
});

test('undoes what an assistant wrote', async ({ page, context, instance }) => {
  const titleId = await seedFilm(instance);
  await instance.library.update([{ titleId, status: 'want' }], owner);
  // Before the session, as setup is closed once there is a passkey.
  const client = await connectWithoutBrowser(instance);
  await seedSession(context, instance);
  const written = await client.callTool({
    name: 'log_viewings',
    arguments: { idempotencyKey: crypto.randomUUID(), viewings: [{ titleId, rating: 4 }] },
  });
  expect(written.isError).toBeFalsy();
  await client.close();
  await openTitle(page, FILM);
  await expect(viewings(page)).toContainText('Rated 4 out of 10');

  await page.goto('/settings/activity');
  const write = page.getByRole('listitem').filter({ hasText: appName });
  await write.getByRole('button', { name: /^Undo/ }).click();
  await expect(write.getByRole('status')).toHaveText('Undone');
  // Back on the list of what to watch, so no longer among the stubs.
  await page.goto(`/titles/${titleId}`);

  await expect(viewings(page)).toContainText('No viewings are logged yet.');
});

test('shuts an app out as soon as it is disconnected', async ({ page, context, instance }) => {
  // Before the session, as setup is closed once there is a passkey.
  const client = await connectWithoutBrowser(instance);
  await seedSession(context, instance);
  expect((await client.listTools()).tools.map(({ name }) => name)).toContain('search_library');
  await page.goto('/settings/apps');

  await page.getByRole('button', { name: /^Disconnect/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Disconnect', exact: true }).click();

  await expect(page.getByRole('heading', { name: 'No app is connected' })).toBeVisible();
  await expect(client.callTool({ name: 'search_library', arguments: {} })).rejects.toThrow(
    UnauthorizedError,
  );
  await client.close();
});

test('offers to install where the browser asked before the app was drawn', async ({
  page,
  context,
  instance,
}) => {
  await seedSession(context, instance);
  const held = Promise.withResolvers<void>();
  // The part of the app that draws it, without which nothing is mounted.
  await page.route(/\/assets\/signed-in-app-[^/]+\.js$/, async (route) => {
    await held.promise;
    await route.fallback();
  });
  // Once this is done the first script has run, which is all that can have begun to listen.
  await page.goto('/settings', { waitUntil: 'domcontentloaded' });
  const offered = await page.evaluate(`(() => {
    const event = new Event('beforeinstallprompt', { cancelable: true });
    event.prompt = async () => {};
    event.userChoice = Promise.resolve({ outcome: 'accepted' });
    const isKept = !dispatchEvent(event);
    return { isKept, drawn: document.getElementById('root').childElementCount };
  })()`);
  expect(offered).toEqual({ isKept: true, drawn: 0 });
  held.resolve();

  await page.getByRole('button', { name: 'Install', exact: true }).click();

  await expect(page.getByText('Your browser is installing it.')).toBeVisible();
});

test('keeps the Worker off the network', async ({ page, context, instance }) => {
  await seedSession(context, instance);
  await page.goto('/add');
  await page.getByRole('dialog').getByLabel('Title').fill(FILM);

  await expect(page.getByText('The catalogues could not be reached.')).toBeVisible();

  // Both catalogues were asked, and by way of what refuses them.
  const asked = new Set(instance.outbound.map((url) => new URL(url).hostname));
  expect([...asked].toSorted()).toEqual(['api.tvmaze.com', 'www.wikidata.org']);
});

test('keeps the browser off the network', async ({ page, watched }) => {
  // An address set aside for documentation, which leads nowhere either way.
  await expect(page.goto('http://192.0.2.1/')).rejects.toThrow();

  expect(watched.outside).toEqual(['http://192.0.2.1/']);
  watched.outside.length = 0;
  watched.problems.length = 0;
});

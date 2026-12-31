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
  // Never today, which a browser ahead of the instance's time zone may reach first.
  await form.getByText('Yesterday', { exact: true }).click();
  await form.getByRole('button', { name: 'Log viewing' }).click();
  await expect(form).toBeHidden();
  const said = page.getByRole('region', { name: 'Last change' });
  await expect(said).toContainText(`Logged a viewing of ${FILM}.`);

  await openTitle(page, FILM);

  await expect(viewings(page).getByRole('listitem')).toHaveCount(1);
  await expect(viewings(page)).toContainText('Rated 8 out of 10');
  await expect(viewings(page)).toContainText('Slow, and worth it.');

  // What the library can be narrowed by is counted by the server, only once it is asked for.
  await page.goto('/');
  const counted = page.waitForResponse('**/api/stubs/labels');
  await page.getByRole('button', { name: 'Filters' }).click();
  expect((await counted).status()).toBe(200);
});

// WebKit on a computer draws today in an empty date field, faintly, which looks chosen.
test.describe('a date field', () => {
  // To take its picture WebKit adds a style, which the content security policy refuses.
  test.use({ bypassCSP: true });

  test('shows an empty date as empty in WebKit, and a half-typed one everywhere', async ({
    page,
    context,
    instance,
    browserName,
  }) => {
    await seedSession(context, instance);
    const form = await addByHand(page, FILM, 'Film');
    await form.getByText('Pick a date').click();
    const date = form.getByLabel('Date watched');
    const picture = () => date.screenshot({ animations: 'disabled' });
    await date.blur();
    const empty = await picture();
    // Without the mark of an empty field nothing hides what the browser draws.
    await date.evaluate((field) => field.removeAttribute('data-empty'));
    expect(empty.equals(await picture())).toBe(browserName !== 'webkit');
    await date.evaluate((field) => field.setAttribute('data-empty', 'true'));

    await date.focus();
    await page.keyboard.type('05');
    await date.blur();

    expect((await picture()).equals(empty)).toBe(false);
  });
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

test('logs a series as its first season unless told otherwise', async ({
  page,
  context,
  instance,
}) => {
  await seedSession(context, instance);
  const form = await addByHand(page, SERIES, 'Series');
  await form.getByText('Yesterday', { exact: true }).click();
  await form.getByRole('button', { name: 'Log viewing' }).click();
  await expect(form).toBeHidden();

  await openTitle(page, SERIES);

  await expect(viewings(page)).toContainText('Season 1');
});

test('logs nothing twice when the answer is lost', async ({ page, context, instance }) => {
  await seedSession(context, instance);
  const titleId = await seedFilm(instance);
  // Dated, or one more with no date would be taken for the same viewing.
  await instance.library.log([{ titleId, watchedOn: '2000-01-01', datePrecision: 'day' }], owner);
  await openTitle(page, FILM);
  let isLost = false;
  await page.route('**/api/viewings', async (route) => {
    if (isLost) return route.fallback();
    isLost = true;
    // The server does it, and the answer never arrives.
    await route.fetch();
    return route.abort();
  });

  await page.getByRole('button', { name: 'Watched it again' }).click();
  const form = page.getByRole('dialog');
  await form.getByText('Don’t remember').click();
  await form.getByRole('button', { name: 'Log viewing' }).click();
  await expect(form).toContainText('The server could not be reached.');
  await form.getByRole('button', { name: 'Log viewing' }).click();
  await expect(form).toBeHidden();

  await expect(viewings(page).getByRole('listitem')).toHaveCount(2);
  await page.reload();
  await expect(viewings(page).getByRole('listitem')).toHaveCount(2);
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

  // And a correction can be taken back from where it was made.
  await viewings(page).getByRole('button', { name: 'Edit the viewing with no date' }).click();
  await form.getByRole('radiogroup', { name: 'Rating' }).getByText('5', { exact: true }).click();
  await form.getByRole('button', { name: 'Save changes' }).click();
  await expect(viewings(page)).toContainText('Rated 5 out of 10');
  const said = page.getByRole('region', { name: 'Last change' });
  await said.getByRole('button', { name: 'Undo' }).click();
  await expect(viewings(page)).toContainText('Rated 9 out of 10');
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
  await page.goto('/up-next');
  await expect(page.getByRole('link', { name: FILM })).toBeVisible();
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

for (const mark of ['with', 'without']) {
  test(`asks for the library before the app is there, and once, ${mark} the mark of a device that was signed in`, async ({
    page,
    context,
    instance,
  }) => {
    await seedSession(context, instance);
    await instance.library.log([{ titleId: await seedFilm(instance), rating: 7 }], owner);
    if (mark === 'with') {
      await page.addInitScript(() => localStorage.setItem('signed-in', 'yes'));
    }
    const asked: string[] = [];
    page.on('request', (request) => {
      const { pathname } = new URL(request.url());
      if (pathname.startsWith('/api/')) asked.push(`${pathname}${request.postData() ?? ''}`);
    });
    const firstScreen = [
      '/api/auth/session',
      '/api/stubs/search{"statuses":["watched"],"order":"latest"}',
      '/api/stubs/search{"statuses":["watching","paused"]}',
    ];
    const { promise: released, resolve: release } = Promise.withResolvers<void>();
    await page.route('**/assets/signed-in-app-*.js', async (route) => {
      await released;
      await route.continue();
    });

    await page.goto('/', { waitUntil: 'commit' });
    await expect.poll(() => asked.toSorted()).toEqual(firstScreen);
    release();

    await expect(page.getByRole('link', { name: FILM })).toBeVisible();
    expect(asked.filter((each) => firstScreen.includes(each))).toHaveLength(3);
  });
}

test('a tab that is still loading takes nothing with it that another has signed out of', async ({
  page,
  context,
  instance,
}) => {
  await seedSession(context, instance);
  await instance.library.log([{ titleId: await seedFilm(instance), rating: 7 }], owner);
  await page.goto('/');
  await expect(page.getByRole('link', { name: FILM })).toBeVisible();
  const { promise: released, resolve: release } = Promise.withResolvers<void>();
  await page.route('**/assets/signed-in-app-*.js', async (route) => {
    await released;
    await route.continue();
  });
  const answered: string[] = [];
  page.on('response', (response) => {
    if (response.url().includes('/api/')) answered.push(new URL(response.url()).pathname);
  });
  await page.reload({ waitUntil: 'commit' });
  await expect.poll(() => answered.length).toBeGreaterThanOrEqual(3);

  const other = await context.newPage();
  await other.goto('/settings');
  await other.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(other.getByRole('button', { name: 'Sign in' })).toBeVisible();
  release();

  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  // Signed out as the other tab is, and not merely refused, which would keep the library behind.
  await expect(page.getByRole('button', { name: 'Clear this device' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: FILM, includeHidden: true })).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('signed-in'))).toBeNull();
});

test('asks for nothing of the library for someone who is not signed in', async ({ page }) => {
  const asked: string[] = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/api/')) asked.push(pathname);
  });

  await page.goto('/');

  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  expect(asked).toEqual(['/api/auth/session']);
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

// In Chromium alone, where a page that a service worker answers can be taken offline and opened.
test.describe('without a connection', () => {
  test.use({ serviceWorkers: 'allow' });

  test('search finds a title that was never opened', async ({
    page,
    context,
    instance,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'Only Chromium opens a kept page while offline');
    await seedSession(context, instance);
    await instance.library.add({ kind: 'film', name: FILM, status: 'watched' }, owner);
    // Saved for later, so that the library's own screen does not list it.
    await instance.library.add({ kind: 'series', name: 'Invented Ferry', status: 'want' }, owner);
    // Never opened or written to, so that nothing below has to wait to be sure that it is kept.
    await instance.library.add({ kind: 'film', name: 'Invented Harbour', status: 'want' }, owner);
    await page.goto('/');
    // As text, which runs in the page: these tests are not typed for one.
    await page.evaluate('navigator.serviceWorker.ready');
    await expect(page.getByRole('link', { name: FILM })).toBeVisible();
    const isKept = `new Promise((resolve) => {
      const opened = indexedDB.open('counterfoil');
      opened.onsuccess = () => {
        const all = opened.result.transaction('library').objectStore('library').getAllKeys();
        all.onsuccess = () => {
          opened.result.close();
          resolve(all.result.includes('["stubs","whole"]'));
        };
      };
    })`;
    await expect.poll(() => page.evaluate(isKept)).toBe(true);

    // A write in another tab is heard of here, with no reload.
    const other = await context.newPage();
    await other.goto('/');
    await other.getByRole('searchbox').fill('ferry');
    await other.getByRole('link', { name: 'Invented Ferry' }).click();
    await other.getByRole('button', { name: 'Start watching' }).click();
    await expect(page.getByRole('link', { name: 'Invented Ferry' })).toBeVisible();
    await other.close();

    await context.setOffline(true);
    await page.reload();
    await page.getByRole('searchbox').fill('harbour');

    await expect(page.getByRole('link', { name: 'Invented Harbour' })).toBeVisible();
    await expect(page.getByRole('link', { name: FILM })).toBeHidden();
  });
});

/*
 * What the owner does without a connection, against the built Worker and its database. Called
 * from the tests of the installed app, whose page and server it uses.
 */
import type { Page } from 'playwright';
import { afterEach, describe, expect, test } from 'vitest';
import type { serveOnThisComputer } from './behind.ts';

type Server = Awaited<ReturnType<typeof serveOnThisComputer>>;

export function testOffline(
  installed: () => { page: Page; server: Server },
  cached: () => Promise<Record<string, string[]>>,
) {
  describe('without a connection', () => {
    const film = 'Invented Lantern';
    const library = (page: Page) => page.getByRole('link', { name: film });
    const waits = (page: Page, count: string) => page.getByText(`${count} waiting to be sent.`);
    const form = (page: Page) => page.getByRole('dialog');
    const heading = (page: Page, name: string) =>
      page.getByRole('heading', { level: 1, name, exact: true });
    const pick = (page: Page, rating: string) =>
      form(page)
        .getByRole('radiogroup', { name: 'Rating' })
        .getByText(rating, { exact: true })
        .click();

    // One that fails is not to leave the next without a connection, or without answers.
    afterEach(async () => {
      const { page, server } = installed();
      server.loseAnswers('');
      await page.context().setOffline(false);
    });

    async function count(table: string) {
      const DB = await installed().server.database();
      return DB.prepare(`SELECT count(*) AS n FROM ${table}`).first('n');
    }

    /** What the browser holds of the library, as text, whichever way it is stored. */
    const stored = (page: Page) =>
      page.evaluate<string>(`(async () => {
        const all = [];
        for (const { name } of await indexedDB.databases()) {
          const opened = await new Promise((resolve, reject) => {
            const request = indexedDB.open(name);
            request.onsuccess = () => resolve(request.result);
            request.onerror = reject;
          });
          for (const shelf of opened.objectStoreNames) {
            const request = opened.transaction(shelf).objectStore(shelf).getAll();
            await new Promise((resolve) => { request.onsuccess = resolve; });
            all.push(...request.result);
          }
          opened.close();
        }
        return JSON.stringify(all);
      })()`);

    /** The page as the owner left it, with the title opened once and all of it on the device. */
    async function visit() {
      const { page, server } = installed();
      page.context().setDefaultTimeout(8000);
      await page.goto(`${server.origin}/`);
      await library(page).click();
      await page.getByRole('region', { name: 'Viewings' }).waitFor();
      await expect.poll(() => stored(page)).toContain('"viewings"');
      return { page, server, context: page.context() };
    }

    test('the library opens, is searched, and shows a title that was opened before', async () => {
      const { page, server, context } = await visit();
      await context.setOffline(true);

      const response = await page.goto(`${server.origin}/`);

      expect(response?.fromServiceWorker()).toBe(true);
      await library(page).waitFor();
      const search = page.getByRole('searchbox');
      await search.fill('nothing like it');
      await library(page).waitFor({ state: 'hidden' });
      await search.fill('lantern');
      await library(page).click();
      await heading(page, film).waitFor();
    }, 30_000);

    test('a title typed and logged is still there after a restart, and arrives once', async () => {
      const { page, server, context } = await visit();
      const [titles, viewings] = [await count('titles'), await count('viewings')];
      await context.setOffline(true);
      await page.getByRole('link', { name: 'Add', exact: true }).click();
      await form(page).getByRole('textbox', { name: 'Title' }).fill('The Paper Lighthouse');
      await form(page)
        .getByRole('button', { name: /by hand/ })
        .click();
      await pick(page, '8');
      await form(page).getByText('Don’t remember').click();
      await form(page).getByRole('button', { name: 'Log viewing' }).click();
      await waits(page, '2 changes are').waitFor();

      // Closed and opened again, still without a connection.
      const again = await context.newPage();
      await page.goto('about:blank');
      await again.goto(`${server.origin}/`);
      await waits(again, '2 changes are').waitFor();
      await again.getByRole('link', { name: 'See what waits' }).click();
      await again.getByRole('heading', { name: 'The Paper Lighthouse' }).first().waitFor();
      expect([await count('titles'), await count('viewings')]).toEqual([titles, viewings]);
      // The first tab too, so that both send as the connection comes back.
      await page.goto(`${server.origin}/`);
      await waits(page, '2 changes are').waitFor();

      await context.setOffline(false);

      await waits(again, '2 changes are').waitFor({ state: 'hidden' });
      await waits(page, '2 changes are').waitFor({ state: 'hidden' });
      await page.getByRole('link', { name: 'The Paper Lighthouse' }).waitFor();
      expect([await count('titles'), await count('viewings')]).toEqual([
        Number(titles) + 1,
        Number(viewings) + 1,
      ]);
      await again.close();
    }, 30_000);

    test('a change whose answer is lost is sent again, also by a page opened later, and done once', async () => {
      const { page, server } = await visit();
      const before = Number(await count('viewings'));
      await page.getByRole('button', { name: 'Log a viewing' }).click();
      await form(page).getByText('Don’t remember').click();
      const lost = server.loseAnswers('/api/viewings');

      await form(page).getByRole('button', { name: 'Log viewing' }).click();
      await waits(page, '1 change is').waitFor();
      expect(await count('viewings')).toBe(before + 1);
      lost.isLosing = false;

      await page.goto(`${server.origin}/`);
      await waits(page, '1 change is').waitFor({ state: 'hidden' });

      // Two tries or more, and one key.
      expect(lost.keys.length).toBeGreaterThan(1);
      expect(new Set(lost.keys).size).toBe(1);
      expect(await count('viewings')).toBe(before + 1);
    }, 30_000);

    test('two tabs: what one is sending when it is killed, the other finishes and puts right, once', async () => {
      const { page, server, context } = await visit();
      const before = Number(await count('viewings'));
      const sent: { tab: string; request: string; key: string | undefined }[] = [];
      const doomed = await context.newPage();
      const tabs: [string, Page][] = [
        ['first', page],
        ['doomed', doomed],
      ];
      for (const [tab, each] of tabs) {
        each.on('request', (request) => {
          const key = request.headers()['idempotency-key'];
          const path = new URL(request.url()).pathname;
          if (key) sent.push({ tab, request: `${request.method()} ${path}`, key });
        });
      }
      await doomed.goto(page.url());
      await doomed.getByRole('region', { name: 'Viewings' }).waitFor();
      // Never let through, so the tab is in the middle of it for as long as it lives.
      await doomed.route('**/api/viewings', () => {});
      await doomed.getByRole('button', { name: 'Log a viewing' }).click();
      // A day of its own, or it would be a repeat of another test's.
      await form(doomed).getByText('Yesterday', { exact: true }).click();
      await form(doomed).getByRole('button', { name: 'Log viewing' }).click();
      await expect.poll(() => sent).toHaveLength(1);

      // The other tab was told of it, and cannot alter what may have been sent.
      await waits(page, '1 change is').waitFor();
      await page
        .getByRole('button', { name: /Edit the viewing/ })
        .last()
        .click();
      await pick(page, '3');
      await form(page).getByRole('button', { name: 'Save changes' }).click();
      await doomed.close();

      await waits(page, '1 change is').waitFor({ state: 'hidden' });
      await waits(page, '2 changes are').waitFor({ state: 'hidden' });
      await page.getByText('Rated 3 out of 10').first().waitFor();
      const requests = sent.map(({ tab, request }) => `${tab} ${request}`);
      expect(requests).toEqual([
        'doomed POST /api/viewings',
        'first POST /api/viewings',
        'first PATCH /api/viewings',
      ]);
      expect(sent[1]?.key).toBe(sent[0]?.key);
      expect(await count('viewings')).toBe(before + 1);
      expect(
        await server
          .database()
          .then((DB) => DB.prepare('SELECT rating FROM viewings').all())
          .then(({ results }) => results.map((row) => row['rating'])),
      ).toContain(3);
    }, 30_000);

    test('two devices that change one viewing: both versions are shown, and one is chosen', async () => {
      const { page, server, context } = await visit();
      const other = await (
        await page
          .context()
          .browser()
          ?.newContext({ storageState: await context.storageState() })
      )?.newPage();
      if (!other) throw new Error('A second device needs a browser');
      const edit = async (on: Page, rating: string) => {
        await on
          .getByRole('button', { name: /Edit the viewing/ })
          .first()
          .click();
        await pick(on, rating);
        await form(on).getByRole('button', { name: 'Save changes' }).click();
        await form(on).waitFor({ state: 'hidden' });
      };
      await page.getByRole('button', { name: 'Log a viewing' }).click();
      await form(page).getByRole('button', { name: 'Log viewing' }).click();
      await page
        .getByRole('button', { name: /Edit the viewing/ })
        .first()
        .waitFor();
      await form(page).waitFor({ state: 'hidden' });
      await context.setOffline(true);
      await edit(page, '9');
      await waits(page, '1 change is').waitFor();

      await other.goto(`${server.origin}/`);
      await library(other).click();
      await edit(other, '4');
      await other.getByText('Rated 4 out of 10').first().waitFor();
      await context.setOffline(false);

      await page.getByText('1 change needs you.').waitFor();
      await page.getByRole('link', { name: 'See what waits' }).click();
      const version = (name: string) =>
        page.locator('dl > div').filter({ has: page.getByText(name, { exact: true }) });
      await version('Yours').getByText('Rated 9 out of 10').waitFor();
      await version('In your library now').getByText('Rated 4 out of 10').waitFor();
      const DB = await server.database();
      const ratings = async () =>
        (await DB.prepare('SELECT rating FROM viewings').all()).results.map((row) => row['rating']);
      expect(await ratings()).not.toContain(9);

      await page.getByRole('button', { name: 'Keep mine' }).click();
      await page.getByText('Nothing is waiting.', { exact: false }).waitFor();
      expect(await ratings()).toContain(9);
      expect(await ratings()).not.toContain(4);
      await other.context().close();
    }, 30_000);

    test('signing out warns of what was not sent, and leaves nothing on the device', async () => {
      const { page, server, context } = await visit();
      // Sent, but never answered while the owner signs out.
      server.loseAnswers('/api/viewings');
      await page.getByRole('button', { name: 'Log a viewing' }).click();
      await form(page).getByRole('button', { name: 'Log viewing' }).click();
      await waits(page, '1 change is').waitFor();
      expect(await stored(page)).toContain(film);
      // And nothing of all this is where the service worker keeps files.
      const files = Object.values(await cached()).flat();
      expect(files.filter((path) => path.startsWith('/api'))).toEqual([]);

      const other = await context.newPage();
      await other.goto(`${server.origin}/`);
      await library(other).waitFor();
      await page.getByRole('link', { name: 'Settings', exact: true }).click();
      await page.getByRole('button', { name: 'Sign out' }).click();
      await form(page)
        .getByText('1 change on this device was not sent', { exact: false })
        .waitFor();
      await form(page).getByRole('button', { name: 'Sign out anyway' }).click();

      await page.getByRole('button', { name: 'Sign in' }).waitFor();
      await other.getByRole('button', { name: 'Sign in' }).waitFor();
      expect(await other.getByText(film).count()).toBe(0);
      await other.close();
      await expect.poll(() => stored(page)).toBe('[]');
      await context.setOffline(true);
      await page.goto(`${server.origin}/`);
      await page.getByRole('button', { name: 'Try again' }).waitFor();
      expect(await heading(page, 'The server cannot be reached').count()).toBe(1);
      expect(await page.getByText(film).count()).toBe(0);
      await context.setOffline(false);
      server.loseAnswers('');
      await page.goto(`${server.origin}/`);
      await page.getByRole('button', { name: 'Sign in' }).click();
      await library(page).waitFor();
    }, 30_000);
  });
}

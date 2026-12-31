import { readdirSync } from 'node:fs';
import { expect, type Locator, type Page, test } from '@playwright/test';

const snapshots = new URL('./snapshots/', import.meta.url);

/** What has to be pressed before a part shows what it is for. */
const PRESS: Record<string, string> = { Offline: 'Go offline', Saved: 'Show saved message' };

/** Less than the 15 seconds that the saved message stays, so that one that differs shows it. */
const SAVED_LIMIT = 8_000;

/** The buttons that choose a theme, which are not a part of the app. */
const NOT_PICTURED = 'Theme';

/** A press leaves the pointer where it was, over whatever comes to be there. */
async function press(page: Page, button: Locator) {
  await button.click();
  await page.mouse.move(0, 0);
}

for (const theme of ['light', 'dark'] as const) {
  test(`every part of /design looks as it did, in the ${theme} theme`, async ({ page }) => {
    const outside: string[] = [];
    await page.route(
      (url) => url.hostname !== 'localhost',
      (route) => {
        outside.push(route.request().url());
        return route.abort();
      },
    );
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));

    // Without motion a sheet never moves. One that slid up, even with its animation cut short, has
    // corners that are drawn a shade differently from one run to the next.
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.goto('/design');
    await expect(page.getByRole('heading', { level: 1, name: 'Design' })).toBeVisible();
    // As words, here and below, as Node has no `document`.
    await page.evaluate(`document.documentElement.setAttribute('data-theme', '${theme}')`);
    // Both files of the font, before anything is drawn in another.
    const faces = await page.evaluate<number[]>(`Promise.all([
      document.fonts.load("400 1rem 'Archivo Variable'"),
      document.fonts.load("800 extra-condensed 1rem 'Archivo Variable'"),
    ]).then((found) => document.fonts.ready.then(() => found.map((each) => each.length)))`);
    expect(faces.every((count) => count > 0)).toBe(true);

    const taken: string[] = [];
    async function picture(name: string, what: Locator, timeout?: number) {
      const file = `${theme}-${name.toLowerCase().replaceAll(/[^a-z]+/g, '-')}.png`;
      taken.push(file);
      // Soft, so that one run shows all that differs.
      await expect.soft(what).toHaveScreenshot(file, timeout ? { timeout } : {});
    }

    const parts = page.locator('main > section');
    for (const part of await parts.all()) {
      const name = await part.locator('> h2').innerText();
      if (name === NOT_PICTURED) continue;
      const wanted = PRESS[name];
      if (wanted) await press(page, part.getByRole('button', { name: wanted }));
      if (name === 'Saved') await expect(part.getByRole('button', { name: 'Undo' })).toBeVisible();
      // Its router draws after the page.
      if (name === 'Asking first') await expect(part.getByRole('button')).toBeVisible();
      await picture(name, part, name === 'Saved' ? SAVED_LIMIT : undefined);
      // The rest of the page is pictured as it is with a connection.
      if (name === 'Offline') await press(page, part.getByRole('button', { name: 'Go online' }));
    }

    await press(page, page.getByRole('button', { name: 'Open sheet' }));
    const sheet = page.getByRole('dialog');
    await expect(sheet).toBeVisible();
    await picture('Open sheet', sheet);
    await press(page, sheet.getByRole('button', { name: 'Close' }));
    await expect(sheet).toBeHidden();

    await press(page, page.getByRole('button', { name: 'Remove the laptop' }));
    await expect(sheet).toBeVisible();
    await picture('Confirm sheet', sheet);

    // A part that has been renamed or removed leaves its picture behind.
    const kept = readdirSync(snapshots).filter((file) => file.startsWith(`${theme}-`));
    expect(kept.toSorted()).toEqual(taken.toSorted());
    expect({ outside, errors }).toEqual({ outside: [], errors: [] });
  });
}

/*
 * That a sheet comes up, which a picture of it cannot show. Its place is read at every frame,
 * from before there is one until nothing of it is left moving.
 */
import type { Page } from '@playwright/test';
import { owner } from '#application/in-memory/use-cases.ts';
import { expect, seedSession, test } from './test-setup.ts';

// A string, since it runs in the page and the journeys are not typed for one. It watches until
// the sheet has in it what \`awaited\` matches, and nothing of it is left moving.
const watch = (awaited = '*') => `
  window.places = [];
  window.heights = [];
  window.sheets = new Set();
  window.isStill = false;
  const look = () => {
    const sheet = document.querySelector('[role="dialog"]');
    if (sheet) {
      const { top, height } = sheet.getBoundingClientRect();
      window.places.push(Math.round(top));
      window.heights.push(Math.round(height));
      window.sheets.add(sheet);
      window.isStill = window.places.length > 2 && !sheet.hasAttribute('data-starting-style')
        && sheet.getAnimations().length === 0 && !!sheet.querySelector('${awaited}');
    }
    if (!window.isStill) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
`;

/** Every place the sheet was drawn in while it was opened by `open`. */
async function placesWhile(page: Page, open: () => Promise<void>): Promise<number[]> {
  await page.evaluate(watch());
  await open();
  await expect.poll(() => page.evaluate<boolean>('window.isStill')).toBe(true);
  return page.evaluate<number[]>('window.places');
}

// A phone's screen in every engine: on a wide one a sheet fades in where it stands.
test.use({ viewport: { width: 393, height: 659 } });

const pressAdd = (page: Page) => () => page.getByRole('link', { name: 'Add', exact: true }).click();

for (const motion of ['no-preference', 'reduce'] as const) {
  test(`the Add sheet, with motion ${motion}`, async ({ page, context, instance }) => {
    await seedSession(context, instance);
    await page.emulateMedia({ reducedMotion: motion });
    await page.goto('/');
    await expect(page.getByText('Your library is empty')).toBeVisible();

    const first = await placesWhile(page, pressAdd(page));
    const sheet = page.getByRole('dialog', { name: 'Add a title' });
    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(sheet).toBeHidden();
    // A second time its code is there already, and the form is a new one.
    const again = await placesWhile(page, () =>
      page.getByRole('button', { name: 'Add a title' }).click(),
    );

    for (const places of [first, again]) {
      const end = places.at(-1) as number;
      // It comes from below, never past its place; or it is never anywhere else.
      if (motion === 'reduce') expect(new Set(places)).toEqual(new Set([end]));
      else {
        expect(places[0]).toBeGreaterThan(end + 100);
        expect(places).toEqual(places.toSorted((a, b) => b - a));
      }
    }
  });
}

const FILM = 'The Lamp Room';
/** What the form has and the wait for it has not. */
const FORM = 'form';

for (const motion of ['no-preference', 'reduce'] as const) {
  for (const answer of ['at once', 'once the wait is up'] as const) {
    test(`the form in place of its wait, ${answer}, with motion ${motion}`, async ({
      page,
      context,
      instance,
    }) => {
      await page.setViewportSize({ width: 430, height: 932 });
      await seedSession(context, instance);
      await instance.library.add({ kind: 'film', name: FILM, year: 1998 }, owner);
      const titleId = await instance.database.prepare('SELECT id FROM titles').first<string>('id');
      await instance.library.log([{ titleId, rating: 7 }], owner);
      await page.emulateMedia({ reducedMotion: motion });
      const zone = Promise.withResolvers<void>();
      if (answer === 'once the wait is up') {
        await page.route('**/api/preferences', async (route) => {
          await zone.promise;
          await route.fallback();
        });
      }
      await page.goto(`/titles/${titleId}`);
      const edit = page.getByRole('button', { name: /^Edit the viewing/ });

      await page.evaluate(watch(FORM));
      await edit.click();
      const sheet = page.getByRole('dialog', { name: 'Correct this viewing' });
      if (answer === 'once the wait is up') {
        await expect(sheet.getByRole('status')).toContainText('Loading');
        await expect
          .poll(() => sheet.evaluate((node) => node.getAnimations({ subtree: true }).length))
          .toBe(0);
        zone.resolve();
      }
      await expect.poll(() => page.evaluate<boolean>('window.isStill')).toBe(true);

      const places = await page.evaluate<number[]>('window.places');
      const end = places.at(-1) as number;
      // One sheet, of one height, so that it rises once and nothing in its place jumps.
      expect(await page.evaluate<number>('window.sheets.size')).toBe(1);
      expect(new Set(await page.evaluate<number[]>('window.heights')).size).toBe(1);
      if (motion === 'reduce') expect(new Set(places)).toEqual(new Set([end]));
      else {
        expect(places[0]).toBeGreaterThan(end + 100);
        expect(places).toEqual(places.toSorted((a, b) => b - a));
      }
      await expect(sheet.locator('form :focus')).toHaveCount(1);

      await page.goBack();
      await expect(sheet).toBeHidden();
      await expect(edit).toBeFocused();
    });
  }
}

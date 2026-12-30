/*
 * That a sheet comes up, which a picture of it cannot show. Its place is read at every frame,
 * from before there is one until nothing of it is left moving.
 */
import type { Page } from '@playwright/test';
import { expect, seedSession, test } from './test-setup.ts';

// A string, since it runs in the page and the journeys are not typed for one.
const WATCH = `
  window.places = [];
  window.isStill = false;
  const look = () => {
    const sheet = document.querySelector('[role="dialog"]');
    if (sheet) {
      window.places.push(Math.round(sheet.getBoundingClientRect().top));
      window.isStill = window.places.length > 2 && !sheet.hasAttribute('data-starting-style')
        && sheet.getAnimations().length === 0;
    }
    if (!window.isStill) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
`;

/** Every place the sheet was drawn in while it was opened by `open`. */
async function placesWhile(page: Page, open: () => Promise<void>): Promise<number[]> {
  await page.evaluate(WATCH);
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

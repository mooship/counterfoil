/*
 * That a title stays under the finger which moves it. Only real taps at one place on the screen
 * can show it, as what is under them after a move is what the next tap would press.
 */
import type { Page } from '@playwright/test';
import { owner } from '#application/in-memory/use-cases.ts';
import { expect, type Instance, seedSession, test } from './test-setup.ts';

// An iPhone's screen, and touch in every engine.
test.use({ viewport: { width: 393, height: 659 }, hasTouch: true });

const COUNT = 60;
const nameOf = (place: number) => `Invented ${String(place + 1).padStart(2, '0')}`;

async function seedWatchlist({ library, database }: Instance) {
  const ids: string[] = [];
  for (let place = 0; place < COUNT; place += 1) {
    const name = nameOf(place);
    await library.add({ kind: 'film', name, isDifferent: true }, owner);
    const found = await database.prepare('SELECT id FROM titles WHERE name = ?').bind(name);
    ids.push((await found.first<string>('id')) ?? '');
  }
  // As many as one request takes, in the order that they are to have.
  for (let from = 0; from < COUNT; from += 25) {
    const batch = ids.slice(from, from + 25);
    await library.log(
      batch.map((titleId) => ({ titleId, resultingStatus: 'want' })),
      owner,
    );
  }
}

/** The names of the rows, in their order. */
const order = (page: Page) => page.locator('[role="dialog"] li p:first-child').allTextContents();

/** The row and the button that a finger at this place would press. */
const under = (page: Page, x: number, y: number) =>
  page.evaluate<string>(`(() => {
    const button = document.elementFromPoint(${x}, ${y})?.closest('button');
    const name = button?.closest('li')?.querySelector('p')?.textContent;
    return name ? name + ': ' + button.textContent : 'no button of a row';
  })()`);

const moved = (names: string[], name: string, to: number) => {
  const rest = names.filter((each) => each !== name);
  return [...rest.slice(0, to), name, ...rest.slice(to)];
};

/** Near the top and near the end a sheet cannot scroll as far as a row moves. */
const CASES = [
  { where: 'near the top', from: 2, way: 'Move up', step: -1, taps: 4 },
  { where: 'in the middle', from: 30, way: 'Move up', step: -1, taps: 4 },
  { where: 'near the end', from: 56, way: 'Move down', step: 1, taps: 5 },
] as const;

for (const motion of ['no-preference', 'reduce'] as const) {
  test(`taps at one place keep moving one title, with motion ${motion}`, async ({
    page,
    context,
    instance,
  }) => {
    test.slow();
    await seedSession(context, instance);
    await seedWatchlist(instance);
    await page.emulateMedia({ reducedMotion: motion });
    await page.goto('/up-next');

    for (const { where, from, way, step, taps } of CASES) {
      await page.getByRole('button', { name: 'Change order' }).click();
      const sheet = page.getByRole('dialog', { name: 'Watchlist order' });
      await expect(sheet.getByRole('listitem')).toHaveCount(COUNT);
      // Up and still, or a tap would land where the sheet no longer is.
      await expect
        .poll(() =>
          sheet.evaluate(
            (each) =>
              !each.hasAttribute('data-starting-style') && each.getAnimations().length === 0,
          ),
        )
        .toBe(true);
      const before = await order(page);
      const name = before[from] ?? '';
      const button = sheet
        .getByRole('listitem')
        .filter({ hasText: name })
        .getByRole('button', { name: way });
      if (where === 'near the end') {
        await sheet.evaluate((each) => each.scrollTo(0, each.scrollHeight));
      } else if (where === 'in the middle') {
        await button.evaluate((each) => each.scrollIntoView({ block: 'center' }));
      }
      const box = await button.boundingBox();
      if (!box) throw new Error('There is no button');
      const x = Math.round(box.x + box.width / 2);
      const y = Math.round(box.y + box.height / 2);
      const last = step < 0 ? 0 : COUNT - 1;

      expect(await under(page, x, y), where).toBe(`${name}: ${way}`);

      let at: number = from;
      for (let tap = 0; tap < taps; tap += 1) {
        await page.touchscreen.tap(x, y);
        at = step < 0 ? Math.max(last, at + step) : Math.min(last, at + step);
        await expect.poll(() => order(page), where).toEqual(moved(before, name, at));
        await expect(sheet.locator('[aria-busy]')).toHaveCount(0);
        expect(await under(page, x, y), where).toBe(`${name}: ${way}`);
      }

      // And as fast as a finger goes, without waiting for any answer.
      for (let tap = 0; tap < 4; tap += 1) await page.touchscreen.tap(x, y);
      await expect(sheet.locator('[aria-busy]')).toHaveCount(0);
      const names = await order(page);
      expect(names, where).toEqual(moved(before, name, names.indexOf(name)));
      expect(await under(page, x, y), where).toBe(`${name}: ${way}`);

      await sheet.getByRole('button', { name: 'Close' }).click();
      await expect(sheet).toBeHidden();
    }
  });
}

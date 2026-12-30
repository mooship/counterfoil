/*
 * That taps at one place keep moving one title, which stays in view. Only real taps at one place on
 * the screen can show it, as what is under them after a move is what the next tap would press.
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
const order = (page: Page) =>
  page.locator('[role="radiogroup"] label > span:last-child').allTextContents();

/**
 * What a finger at this place would press, the chosen title, whether its row is wholly in view,
 * and how much of the list is left blank above the first row and below the last. As a string,
 * since it runs in the page and the journeys are not typed for one.
 */
const seen = (page: Page, x: number, y: number) =>
  page.evaluate<{ under: string; chosen: string; isInView: boolean; blank: number }>(`(() => {
    const list = document.querySelector('[role="radiogroup"]');
    const row = list.querySelector(':checked').closest('label');
    const view = list.getBoundingClientRect();
    const box = row.getBoundingClientRect();
    return {
      under: document.elementFromPoint(${x}, ${y})?.closest('button')?.textContent ?? 'no button',
      chosen: row.lastElementChild.textContent,
      isInView: box.top >= view.top - 1 && box.bottom <= view.bottom + 1,
      blank: Math.round(Math.max(
        0,
        list.firstElementChild.getBoundingClientRect().top - view.top,
        view.bottom - list.lastElementChild.getBoundingClientRect().bottom,
      )),
    };
  })()`);

const moved = (names: string[], name: string, to: number) => {
  const rest = names.filter((each) => each !== name);
  return [...rest.slice(0, to), name, ...rest.slice(to)];
};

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
      await expect(sheet.getByRole('radio')).toHaveCount(COUNT);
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
      await sheet.getByText(name, { exact: true }).tap();
      const box = await sheet.getByRole('button', { name: way }).boundingBox();
      if (!box) throw new Error('There is no button');
      const x = Math.round(box.x + box.width / 2);
      const y = Math.round(box.y + box.height / 2);
      const last = step < 0 ? 0 : COUNT - 1;
      const kept = { under: way, chosen: name, isInView: true, blank: 0 };

      expect(await seen(page, x, y), where).toEqual(kept);

      let at: number = from;
      for (let tap = 0; tap < taps; tap += 1) {
        await page.touchscreen.tap(x, y);
        at = step < 0 ? Math.max(last, at + step) : Math.min(last, at + step);
        await expect.poll(() => order(page), where).toEqual(moved(before, name, at));
        await expect.poll(() => seen(page, x, y), where).toEqual(kept);
      }

      // And as fast as a finger goes, without waiting for any answer, back the other way.
      const back = step < 0 ? 'Move down' : 'Move up';
      const other = await sheet.getByRole('button', { name: back }).boundingBox();
      if (!other) throw new Error('There is no button');
      for (let tap = 0; tap < 4; tap += 1) {
        await page.touchscreen.tap(other.x + other.width / 2, other.y + other.height / 2);
      }
      await expect.poll(() => order(page), where).toEqual(moved(before, name, at - 4 * step));
      await expect.poll(() => seen(page, x, y), where).toEqual(kept);

      await sheet.getByRole('button', { name: 'Close' }).click();
      await expect(sheet).toBeHidden();
    }
  });
}

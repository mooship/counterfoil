import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { Gallery } from './gallery.tsx';
import './global.css.ts';

afterEach(() => document.documentElement.removeAttribute('data-theme'));

test.for(['System', 'Light', 'Dark', 'Plain'])(
  'every component is accessible and fits a small phone in the %s theme',
  async (theme) => {
    await page.viewport(320, 640);
    const screen = await render(<Gallery />);
    await screen.getByRole('button', { name: theme }).click();
    await document.fonts.ready;

    const { violations } = await axe.run(screen.container);

    expect(violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)])).toEqual([]);
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);
  },
);

test('the tear can be played and undone', async () => {
  const screen = await render(<Gallery />);
  await screen.getByRole('button', { name: 'Mark as watched' }).click();

  await screen.getByRole('button', { name: 'Mend' }).click();

  await expect.element(screen.getByRole('button', { name: 'Mark as watched' })).toBeVisible();
});

test('an open sheet is accessible', async () => {
  const screen = await render(<Gallery />);
  await screen.getByRole('button', { name: 'Open sheet' }).click();
  const sheet = screen.getByRole('dialog');
  await expect.element(sheet).toBeVisible();
  await Promise.all(
    sheet
      .element()
      .getAnimations()
      .map((animation) => animation.finished),
  );

  const { violations } = await axe.run(sheet.element());

  expect(violations.map(({ id }) => id)).toEqual([]);
});

test.for([320, 390, 900, 1280])(
  'every control in the sheet is big enough to press on a screen %ipx wide',
  async (width) => {
    await page.viewport(width, 844);
    const screen = await render(<Gallery />);
    await screen.getByRole('button', { name: 'Open sheet' }).click();
    const sheet = screen.getByRole('dialog');
    await expect.element(sheet).toBeVisible();

    const tooSmall = [...sheet.element().querySelectorAll<HTMLElement>('button, [role="radio"]')]
      .filter(({ offsetWidth, offsetHeight }) => Math.min(offsetWidth, offsetHeight) < 44)
      .map((control) => control.textContent);

    expect(tooSmall).toEqual([]);
  },
);

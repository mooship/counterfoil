import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { Gallery } from './gallery.tsx';
import './global.css.ts';
import { dark } from './themes/dark.ts';
import { light } from './themes/light.ts';
import { plain } from './themes/plain.ts';

afterEach(() => document.documentElement.removeAttribute('data-theme'));

function asRgb(hex: string): string {
  const [red, green, blue] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
  return `rgb(${red}, ${green}, ${blue})`;
}

test.for(['System', 'Light', 'Dark', 'Plain'] as const)(
  'every component is accessible and fits a small phone in the %s theme',
  async (theme) => {
    await page.viewport(320, 640);
    const screen = await render(<Gallery />);
    await screen.getByRole('button', { name: theme }).click();
    await document.fonts.ready;

    const themes = { System: light, Light: light, Dark: dark, Plain: plain };
    expect(getComputedStyle(document.body).backgroundColor).toBe(asRgb(themes[theme].color.bg));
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

    const tooSmall = [...sheet.element().querySelectorAll<HTMLElement>('button, label:has(input)')]
      .filter(({ offsetWidth, offsetHeight }) => Math.min(offsetWidth, offsetHeight) < 44)
      .map((control) => control.textContent);

    expect(tooSmall).toEqual([]);
  },
);

test('shows a ticket that stands alone, and what waits, is empty or failed', async () => {
  const screen = await render(<Gallery />);
  const section = (name: string) => screen.getByRole('region', { name, exact: true });

  await expect
    .element(section('Ticket that stands alone').getByRole('button', { name: 'Go on' }))
    .toBeVisible();
  // A page, the library, a part, a ticket, a list and a line.
  expect(section('Loading').getByText('Loading.').elements()).toHaveLength(6);
  const variants = section('Loading').getByRole('heading', { level: 3 }).elements();
  expect(variants.map((heading) => heading.textContent)).toEqual([
    'A line',
    'A page',
    'The library',
    'A part of a page',
    'A ticket of known words',
    'A list',
  ]);
  await expect
    .element(section('Empty').getByRole('heading', { name: 'Nothing here yet' }))
    .toBeVisible();
  await expect
    .element(section('Failed').getByRole('alert').getByText('The page did not load.'))
    .toBeVisible();
  await expect.element(section('Failed').getByText(/could not be refreshed/)).toBeVisible();
});

test('the next page of a list can be asked for, is waited for, and can fail', async () => {
  const screen = await render(<Gallery />);
  const more = screen.getByRole('region', { name: 'Show more' });
  await expect.element(more.getByText('Loading.')).toBeInTheDocument();
  await expect.element(more.getByRole('alert').first()).toBeInTheDocument();
  await expect.element(more.getByText('The next page did not load.')).toBeVisible();

  await more.getByRole('button', { name: 'Show earlier rows' }).click();

  await expect.element(more.getByRole('heading', { name: 'Second row' })).toHaveFocus();
});

test('shows what is said offline, and takes it back', async () => {
  const screen = await render(<Gallery />);
  const offline = screen.getByRole('region', { name: 'Offline' });

  await offline.getByRole('button', { name: 'Go offline' }).click();

  await expect.element(offline.getByText(/You are offline/).first()).toBeVisible();
  await offline.getByRole('button', { name: 'Go online' }).click();
  await expect.element(offline.getByText('Loading.')).toBeInTheDocument();
});

test.for([320, 900])('shows what is said after a save, on a screen %ipx wide', async (width) => {
  await page.viewport(width, 844);
  const screen = await render(<Gallery />);

  await screen.getByRole('button', { name: 'Show saved message' }).click();

  const saved = screen.getByRole('region', { name: 'Saved' }).last();
  await expect.element(saved.getByRole('button', { name: 'Undo' })).toBeVisible();
  const { violations } = await axe.run(screen.container);
  expect(violations.map(({ id }) => id)).toEqual([]);
  await saved.getByRole('button', { name: 'Close' }).click();
  await expect.element(screen.getByText('Viewing logged.')).not.toBeInTheDocument();
});

// The tab bar is not in the gallery. It is part of `Frame`, which draws a `main` and a heading of
// its own around the screens of a router, so it cannot stand inside this page as it is, and a copy
// of its markup here would drift from it. The tests of the app and docs/screenshots show it.
test('asks before something that cannot be undone, and says what failed', async () => {
  const screen = await render(<Gallery />);
  const asking = screen.getByRole('region', { name: 'Asking first' });
  await expect.element(asking.getByText('The file could not be made.')).toBeVisible();

  await asking.getByRole('button', { name: 'Remove the laptop' }).click();

  const sheet = screen.getByRole('dialog', { name: 'Remove the laptop?' });
  await expect.element(sheet).toBeVisible();
  await sheet.getByRole('button', { name: 'Remove' }).click();
  await expect.element(sheet).not.toBeInTheDocument();
});

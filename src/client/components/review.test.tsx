import axe from 'axe-core';
import { afterEach, expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import '../design/global.css.ts';
import { dark } from '../design/themes/dark.ts';
import { light } from '../design/themes/light.ts';
import { Chips } from './chips.tsx';
import { SelectField } from './select-field.tsx';
import { Sheet } from './sheet.tsx';
import { StubRow } from './stub-row.tsx';
import { TextField } from './text-field.tsx';

afterEach(() => {
  document.documentElement.removeAttribute('data-theme');
  document.documentElement.style.fontSize = '';
});

const asRgb = (hex: string) =>
  `rgb(${[1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(', ')})`;

const search = (
  <TextField
    label="Search your library"
    labelHidden
    placeholder="Search your library"
    name="search"
    type="search"
  />
);

// The contrast of `muted` on `surface` is measured in the themes' own test.
test.for([
  ['light', light],
  ['dark', dark],
] as const)('the placeholder is muted text in the %s theme', async ([name, theme]) => {
  document.documentElement.setAttribute('data-theme', name);
  const screen = await render(search);
  const style = getComputedStyle(screen.getByRole('searchbox').element(), '::placeholder');

  expect([style.color, style.opacity]).toEqual([asRgb(theme.color.muted), '1']);
});

test('a search field has a magnifier that is only for the eyes', async () => {
  const screen = await render(search);

  const icon = screen.container.querySelector('svg');
  expect(icon?.getAttribute('aria-hidden')).toBe('true');
  expect((await axe.run(screen.container)).violations).toEqual([]);
});

test('Enter puts a phone’s keyboard away', async () => {
  const screen = await render(search);
  const box = screen.getByRole('searchbox');
  await expect.element(box).toHaveAttribute('enterkeyhint', 'search');

  await box.fill('silt');
  await userEvent.keyboard('{Enter}');

  await expect.element(box).not.toHaveFocus();
  await expect.element(box).toHaveValue('silt');
});

test('a list to pick from draws its own arrow, and ends a long name with an ellipsis', async () => {
  const screen = await render(
    <SelectField
      label="Tag"
      name="tag"
      value="a"
      options={[{ value: 'a', label: 'A tag that goes on and on' }]}
      onValueChange={() => {}}
    />,
  );
  const select = screen.getByRole('combobox').element();
  const style = getComputedStyle(select);

  expect([style.appearance, style.textOverflow]).toEqual(['none', 'ellipsis']);
  const arrow = select.parentElement?.querySelector('svg') as SVGElement;
  expect(arrow.getAttribute('aria-hidden')).toBe('true');
  // In from the edge, and clear of the words.
  const gap = select.getBoundingClientRect().right - arrow.getBoundingClientRect().right;
  expect(gap).toBeGreaterThanOrEqual(12);
  expect(Number.parseFloat(style.paddingRight)).toBeGreaterThan(gap);
});

test('chips are drawn small, and are still big enough to press', async () => {
  const screen = await render(
    <Chips
      label="Active filters"
      chips={[{ key: 'a', label: 'Films', onRemove: () => {} }]}
      removeLabel="Remove filter:"
      clearLabel="Clear all"
      onClear={() => {}}
      onEmptied={() => {}}
    />,
  );
  const chip = screen
    .getByRole('button', { name: 'Remove filter: Films' })
    .element() as HTMLElement;
  const pill = chip.querySelector('[data-pill]') as HTMLElement;

  expect(chip.offsetHeight).toBeGreaterThanOrEqual(44);
  expect(chip.offsetWidth).toBeGreaterThanOrEqual(44);
  expect(pill.offsetHeight).toBeLessThanOrEqual(34);
});

const sheet = (
  <Sheet open onOpenChange={() => {}} title="Filter your library" closeLabel="Close">
    <p>Details</p>
  </Sheet>
);

test.for([
  [200, 'static'],
  [100, 'sticky'],
] as const)(
  'with text at %i%% on a small phone the sheet’s heading is %s',
  async ([percent, position]) => {
    await page.viewport(320, 640);
    document.documentElement.style.fontSize = `${percent}%`;
    const screen = await render(sheet);
    const title = screen.getByRole('heading', { name: 'Filter your library' });
    await expect.element(title).toBeVisible();

    expect(getComputedStyle(title.element().parentElement as Element).position).toBe(position);
    expect(Number.parseFloat(getComputedStyle(title.element()).fontSize)).toBeLessThanOrEqual(34);
  },
);

test('a sheet has a border, which forced colours draw', async () => {
  const screen = await render(sheet);

  const style = getComputedStyle(screen.getByRole('dialog').element());

  expect([style.borderTopStyle, style.borderTopWidth]).toEqual(['solid', '1px']);
});

test('the columns of a tall row on a wide screen share a middle line', async () => {
  await page.viewport(1440, 900);
  const screen = await render(
    <StubRow
      name={'A very long account of the night the ferry did not come. '.repeat(4)}
      details="Film, 1998"
      status="Paused"
      rating={{ value: 10, outOf: '/10', label: 'Rated 10 out of 10' }}
      colour={1}
      headingLevel={2}
    />,
  );
  const middle = (element: Element) => {
    const { top, height } = element.getBoundingClientRect();
    return Math.round(top + height / 2);
  };
  const of = (text: string) => middle(screen.getByText(text, { exact: true }).element());
  const rating = middle(screen.getByText('/10').element().closest('p') as Element);

  expect(Math.abs(of('Film, 1998') - of('Paused'))).toBeLessThanOrEqual(1);
  expect(Math.abs(of('Film, 1998') - rating)).toBeLessThanOrEqual(2);
});

import { useState } from 'react';
import { expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import '../design/global.css.ts';
import { CheckGroup } from './check-group.tsx';
import { Chips } from './chips.tsx';
import { Segmented } from './segmented.tsx';
import { SelectField } from './select-field.tsx';
import { StubRow } from './stub-row.tsx';
import { TextField } from './text-field.tsx';

function Statuses() {
  const [value, setValue] = useState<('want' | 'watched')[]>([]);
  return (
    <>
      <CheckGroup
        label="Status"
        options={[
          { value: 'want', label: 'Up next' },
          { value: 'watched', label: 'Watched' },
        ]}
        value={value}
        onValueChange={setValue}
      />
      <p>chosen: {value.join(' ')}</p>
    </>
  );
}

test('several may be chosen, by pointer and by keyboard', async () => {
  const screen = await render(<Statuses />);
  await expect.element(screen.getByRole('group', { name: 'Status' })).toBeVisible();

  await screen.getByText('Watched').click();
  await expect.element(screen.getByRole('checkbox', { name: 'Watched' })).toBeChecked();
  screen.getByRole('checkbox', { name: 'Up next' }).element().focus();
  await userEvent.keyboard(' ');

  await expect.element(screen.getByText('chosen: watched want')).toBeVisible();
});

test('segments are one choice, moved between with the arrows', async () => {
  const change = vi.fn();
  const screen = await render(
    <Segmented
      label="Layout"
      name="layout"
      options={[
        { value: 'grid', label: 'Stubs' },
        { value: 'list', label: 'List' },
      ]}
      value="grid"
      onValueChange={change}
    />,
  );
  await expect.element(screen.getByRole('radio', { name: 'Stubs' })).toBeChecked();

  screen.getByRole('radio', { name: 'Stubs' }).element().focus();
  await userEvent.keyboard('{ArrowRight}');

  expect(change).toHaveBeenCalledWith('list');
});

test('a list to pick from is found by its label', async () => {
  const change = vi.fn();
  const screen = await render(
    <SelectField
      label="Genre"
      name="genre"
      value=""
      options={[
        { value: '', label: 'Any' },
        { value: 'Drama', label: 'Drama' },
      ]}
      onValueChange={change}
    />,
  );

  await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Genre' }), 'Drama');

  expect(change).toHaveBeenCalledWith('Drama');
});

function Active() {
  const [chosen, setChosen] = useState(['Watched', 'Films', 'Tag: quiet']);
  return (
    <Chips
      label="Active filters"
      chips={chosen.map((label) => ({
        key: label,
        label,
        onRemove: () => setChosen((now) => now.filter((each) => each !== label)),
      }))}
      removeLabel="Remove filter:"
      clearLabel="Clear all"
      onClear={() => setChosen([])}
      onEmptied={() => document.querySelector('h1')?.focus()}
    />
  );
}

test('a chip is removed by name, and focus moves to what is left', async () => {
  const screen = await render(
    <>
      <h1 tabIndex={-1}>Stubs</h1>
      <Active />
    </>,
  );

  await screen.getByRole('button', { name: 'Remove filter: Films' }).click();
  await expect
    .element(screen.getByRole('button', { name: 'Remove filter: Tag: quiet' }))
    .toHaveFocus();

  await userEvent.keyboard('{Enter}');
  await expect
    .element(screen.getByRole('button', { name: 'Remove filter: Watched' }))
    .toHaveFocus();

  await userEvent.keyboard('{Enter}');
  await expect.element(screen.getByRole('heading', { name: 'Stubs' })).toHaveFocus();
  expect(screen.getByRole('button').elements()).toEqual([]);
});

test('clearing all leaves no chips, and says where focus goes', async () => {
  const screen = await render(
    <>
      <h1 tabIndex={-1}>Stubs</h1>
      <Active />
    </>,
  );

  await screen.getByRole('button', { name: 'Clear all' }).click();

  await expect.element(screen.getByRole('heading', { name: 'Stubs' })).toHaveFocus();
});

test('a hidden label still names its field', async () => {
  const screen = await render(
    <TextField label="Search your library" name="search" type="search" labelHidden />,
  );

  await expect
    .element(screen.getByRole('searchbox', { name: 'Search your library' }))
    .toBeVisible();
});

const row = (
  <StubRow
    name="Silt"
    details="Series, 2023"
    status="Watched"
    rating={{ value: 8, outOf: '/10', label: 'Rated 8 out of 10' }}
    colour={1}
    headingLevel={2}
  />
);

test('a row says what a stub says, under its own heading', async () => {
  const screen = await render(row);

  await expect.element(screen.getByRole('heading', { level: 2, name: 'Silt' })).toBeVisible();
  for (const text of ['Series, 2023', 'Watched', 'Rated 8 out of 10']) {
    await expect.element(screen.getByText(text)).toBeInTheDocument();
  }
});

test.for([320, 1280])('a row with a long unbroken word fits %ipx of large text', async (width) => {
  await page.viewport(width, 800);
  document.documentElement.style.fontSize = '200%';
  await render(
    <StubRow
      name={'Donaudampfschifffahrtsgesellschaft'.repeat(3)}
      details="Series, 2019 to 2024"
      status="Watching"
      rating={{ value: 10, outOf: '/10', label: 'Rated 10 out of 10' }}
      colour={2}
      headingLevel={2}
    />,
  );

  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  document.documentElement.style.fontSize = '';
});

/** How many lines a piece of text is drawn on. */
function linesOf(element: Element): number {
  const range = document.createRange();
  range.selectNodeContents(element);
  return new Set([...range.getClientRects()].map(({ top }) => Math.round(top))).size;
}

test('in large text on a small phone, a row gives its name the room that a rating would take', async () => {
  await page.viewport(320, 640);
  document.documentElement.style.fontSize = '200%';
  const screen = await render(
    // As wide as the frame leaves a screen's content on such a phone.
    <div style={{ width: 288 }}>
      <StubRow
        name="Vuurtoring"
        details="Series, 2026"
        status="Watching"
        colour={3}
        headingLevel={2}
      />
    </div>,
  );
  await document.fonts.load('800 extra-condensed 32px "Archivo Variable"');
  await document.fonts.ready;

  expect(linesOf(screen.getByRole('heading').element())).toBe(1);
  document.documentElement.style.fontSize = '';
});

test('segments that have to stack fill their frame', async () => {
  await page.viewport(320, 640);
  document.documentElement.style.fontSize = '300%';
  const screen = await render(
    <Segmented
      label="Layout"
      name="layout"
      options={[
        { value: 'grid', label: 'Stubs' },
        { value: 'list', label: 'List' },
      ]}
      value="grid"
      onValueChange={() => {}}
    />,
  );
  // What is seen of each choice: the input lies over it.
  const [first, second] = screen
    .getByRole('radio')
    .elements()
    .map((radio) => radio.parentElement as HTMLElement);
  expect(second?.offsetTop).toBeGreaterThan(first?.offsetTop ?? 0);

  const frame = screen.getByRole('radiogroup').element();
  expect([first?.offsetWidth, second?.offsetWidth]).toEqual([frame.clientWidth, frame.clientWidth]);
  document.documentElement.style.fontSize = '';
});

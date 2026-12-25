import { expect, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import '../design/global.css.ts';
import { Segmented } from './segmented.tsx';

test('the focus can be seen on the choice that is made', async () => {
  await render(
    <Segmented
      label="Show"
      name="show"
      value="all"
      onValueChange={() => {}}
      options={[
        { value: 'all', label: 'All' },
        { value: 'films', label: 'Films' },
      ]}
    />,
  );

  await userEvent.tab();

  await expect.element(page.getByRole('radio', { name: 'All' })).toHaveFocus();
  const { outlineStyle, outlineColor, backgroundColor } = getComputedStyle(
    page.getByText('All', { exact: true }).element().closest('label') as Element,
  );
  expect(outlineStyle).toBe('solid');
  expect(outlineColor).not.toBe(backgroundColor);
});

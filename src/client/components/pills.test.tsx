import { useState } from 'react';
import { expect, test } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import '../design/global.css.ts';
import { Pills } from './pills.tsx';

function Example() {
  const [value, setValue] = useState<string[]>([]);
  return (
    <Pills
      label="What was good"
      options={[
        { value: 'funny', label: 'Funny' },
        { value: 'gripping', label: 'Gripping' },
      ]}
      value={value}
      onValueChange={setValue}
    />
  );
}

test('pills are check boxes of a named group, pressed or typed, and big enough', async () => {
  const screen = await render(<Example />);
  const group = screen.getByRole('group', { name: 'What was good' });
  const funny = group.getByRole('checkbox', { name: 'Funny' });
  const gripping = group.getByRole('checkbox', { name: 'Gripping' });

  await funny.click();
  await userEvent.keyboard('{Tab}[Space]');

  await expect.element(funny).toBeChecked();
  await expect.element(gripping).toBeChecked();
  await userEvent.keyboard('[Space]');
  await expect.element(gripping).not.toBeChecked();
  const { width, height } = funny.element().getBoundingClientRect();
  expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
});

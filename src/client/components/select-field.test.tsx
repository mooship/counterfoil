import { useState } from 'react';
import { expect, test } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { SelectField } from './select-field.tsx';

function Zones() {
  const [zone, setZone] = useState('utc');
  return (
    <SelectField
      label="Time zone"
      name="zone"
      description="One of many."
      value={zone}
      onValueChange={setZone}
      options={[
        { value: 'utc', label: 'UTC' },
        { value: 'tokyo', label: 'Asia/Tokyo' },
      ]}
    />
  );
}

test('has a label and a description, and is chosen from by keyboard', async () => {
  const screen = await render(<Zones />);
  const field = screen.getByRole('combobox', { name: 'Time zone' });
  await expect.element(field).toHaveAccessibleDescription('One of many.');
  await expect.element(field).toHaveValue('utc');

  await userEvent.tab();
  await expect.element(field).toHaveFocus();
  await userEvent.keyboard('Asia');

  await expect.element(field).toHaveValue('tokyo');
});

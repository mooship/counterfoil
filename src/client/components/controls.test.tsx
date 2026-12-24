import { useState } from 'react';
import { expect, test, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { Button } from './button.tsx';
import { RatingInput } from './rating-input.tsx';
import { Sheet } from './sheet.tsx';
import { TextField } from './text-field.tsx';

function Rating() {
  const [value, setValue] = useState<number | null>(null);
  return <RatingInput label="Rating" name="rating" value={value} onValueChange={setValue} />;
}

function Example() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open</Button>
      <Sheet open={open} onOpenChange={setOpen} title="Log a viewing" closeLabel="Close">
        <p>Details</p>
      </Sheet>
    </>
  );
}

test('a pending button keeps focus and ignores a second press', async () => {
  const onClick = vi.fn();
  const screen = await render(<Button onClick={onClick}>Log viewing</Button>);
  const button = screen.getByRole('button', { name: 'Log viewing' });
  await button.click();

  await screen.rerender(
    <Button pending onClick={onClick}>
      Log viewing
    </Button>,
  );
  await userEvent.keyboard('{Enter}');

  await expect.element(button).toHaveFocus();
  await expect.element(button).toHaveAttribute('aria-busy', 'true');
  expect(onClick).toHaveBeenCalledTimes(1);
});

test('a field is described by its help and its error', async () => {
  const screen = await render(
    <TextField label="Year" name="year" description="Four digits." error="Enter a year." />,
  );
  const field = screen.getByRole('textbox', { name: 'Year' });

  await expect.element(field).toBeInvalid();
  await expect.element(field).toHaveAccessibleDescription(/Four digits.*Enter a year/);
});

test('a field reports what is typed', async () => {
  const onValueChange = vi.fn();
  const screen = await render(
    <TextField label="Title" name="title" value="" onValueChange={onValueChange} />,
  );

  await screen.getByRole('textbox', { name: 'Title' }).fill('Silt');

  expect(onValueChange.mock.lastCall?.[0]).toBe('Silt');
});

test('a rating is one choice, moved with the arrow keys', async () => {
  const screen = await render(<Rating />);
  const group = screen.getByRole('radiogroup', { name: 'Rating' });

  await group.getByRole('radio', { name: '7', exact: true }).click();
  await userEvent.keyboard('{ArrowRight}');

  await expect.element(group.getByRole('radio', { name: '8', exact: true })).toBeChecked();
  await expect.element(group.getByRole('radio', { name: '7', exact: true })).not.toBeChecked();
});

test('a sheet takes focus, closes with Escape and gives focus back', async () => {
  const screen = await render(<Example />);
  const opener = screen.getByRole('button', { name: 'Open' });
  await opener.click();
  const sheet = screen.getByRole('dialog', { name: 'Log a viewing' });
  await expect.element(sheet).toBeVisible();
  await expect.poll(() => sheet.element().contains(document.activeElement)).toBe(true);

  await userEvent.keyboard('{Escape}');

  await expect.element(sheet).not.toBeInTheDocument();
  await expect.element(opener).toHaveFocus();
});

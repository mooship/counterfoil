import { useState } from 'react';
import { expect, test, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import '../design/global.css.ts';
import '../frame/pointer.ts';
import { Button } from './button.tsx';
import { Choice } from './choice.tsx';
import { RatingInput } from './rating-input.tsx';
import { Sheet } from './sheet.tsx';
import { TextField } from './text-field.tsx';

function Rating() {
  const [value, setValue] = useState<number | null>(null);
  return <RatingInput label="Rating" name="rating" value={value} onValueChange={setValue} />;
}

function Access() {
  const [value, setValue] = useState<'read' | 'write'>('read');
  return (
    <Choice
      label="Access"
      name="access"
      value={value}
      onValueChange={setValue}
      options={[
        { value: 'read', label: 'Read only', description: 'Changes nothing.' },
        { value: 'write', label: 'Read and change' },
      ]}
    />
  );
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

test('a choice is made by pressing its words, or with the arrow keys', async () => {
  const screen = await render(<Access />);
  const group = screen.getByRole('radiogroup', { name: 'Access' });
  const read = group.getByRole('radio', { name: 'Read only' });
  const write = group.getByRole('radio', { name: 'Read and change' });
  await expect.element(read).toBeChecked();
  await expect.element(read).toHaveAccessibleDescription('Changes nothing.');

  await screen.getByText('Read and change').click();
  await expect.element(write).toBeChecked();

  await userEvent.keyboard('{ArrowUp}');
  await expect.element(read).toBeChecked();
  await expect.element(read).toHaveFocus();
});

test('a choice that is missing says so, and has none to begin with', async () => {
  const screen = await render(
    <Choice
      label="Access"
      name="access"
      value={null}
      onValueChange={() => {}}
      options={[{ value: 'read', label: 'Read only' }]}
      error="Choose one."
    />,
  );
  const group = screen.getByRole('radiogroup', { name: 'Access' });

  await expect.element(group).toHaveAccessibleDescription('Choose one.');
  await expect.element(group).toHaveAttribute('aria-invalid', 'true');
  await expect.element(group.getByRole('radio')).not.toBeChecked();
});

test('each option of a choice is big enough to press', async () => {
  const screen = await render(<Access />);

  for (const option of screen.getByRole('radio').elements())
    expect(option.closest('label')?.offsetHeight).toBeGreaterThanOrEqual(44);
});

test('a sheet that is closed by a press gives focus back without a ring', async () => {
  const screen = await render(<Example />);
  const opener = screen.getByRole('button', { name: 'Open' });
  (opener.element() as HTMLElement).focus();
  await userEvent.keyboard('{Enter}');

  await screen.getByRole('button', { name: 'Close' }).click();

  await expect.element(opener).toHaveFocus();
  expect(getComputedStyle(opener.element()).outlineStyle).toBe('none');
});

// Safari gives a pressed button no focus of its own, and the sheet would have none to give back.
test('a sheet opened by a press gives focus back to what opened it, without a ring', async () => {
  const screen = await render(<Example />);
  const opener = screen.getByRole('button', { name: 'Open' });
  opener.element().addEventListener('mousedown', (event) => event.preventDefault());
  await opener.click();
  await expect.element(screen.getByRole('dialog', { name: 'Log a viewing' })).toBeVisible();

  await screen.getByRole('button', { name: 'Close' }).click();

  await expect.element(opener).toHaveFocus();
  expect(getComputedStyle(opener.element()).outlineStyle).toBe('none');
});

// Enter in a field sends the form by a click that the browser makes up on the button.
test('Enter in a field sends the form and leaves the focus in the field', async () => {
  const sent = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
  const screen = await render(
    <form onSubmit={sent}>
      <TextField label="Note" name="note" />
      <Button type="submit">Save</Button>
    </form>,
  );
  const field = screen.getByRole('textbox', { name: 'Note' });
  await field.click();

  await userEvent.keyboard('Dull{Enter}');

  expect(sent).toHaveBeenCalledOnce();
  await expect.element(field).toHaveFocus();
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

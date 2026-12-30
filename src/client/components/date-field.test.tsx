import { expect, onTestFinished, test } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import '../design/global.css.ts';
import { TextField } from './text-field.tsx';

const pictureOf = (field: Element) =>
  page.elementLocator(field).screenshot({ base64: true, save: false });

/** The field as it is, and as it is with the parts of its date taken out of sight. */
async function seen(value: string) {
  const screen = await render(
    <TextField label="Date watched" name="on" type="date" value={value} />,
  );
  const field = screen.getByLabelText('Date watched').element() as HTMLInputElement;
  const before = await pictureOf(field);
  const none = document.head.appendChild(document.createElement('style'));
  none.textContent = 'input::-webkit-datetime-edit { visibility: hidden }';
  onTestFinished(() => none.remove());
  return { field, before, without: await pictureOf(field) };
}

// Only WebKit hides the parts of an empty date, which the journeys see to. Here they stay.
test('an empty date field keeps its hint of what to type', async () => {
  const { before, without } = await seen('');

  expect(before).not.toBe(without);
});

test('a date that was chosen is shown', async () => {
  const { before, without } = await seen('2026-03-01');

  expect(before).not.toBe(without);
});

test('a date that is half typed stays in sight once the field is left', async () => {
  const screen = await render(<TextField label="Date watched" name="on" type="date" value="" />);
  const field = screen.getByLabelText('Date watched').element() as HTMLInputElement;
  field.focus();
  await userEvent.keyboard('05');
  field.blur();
  expect(field.validity.badInput).toBe(true);

  const left = await pictureOf(field);
  const none = document.head.appendChild(document.createElement('style'));
  none.textContent = 'input::-webkit-datetime-edit { visibility: hidden }';
  onTestFinished(() => none.remove());

  expect(await pictureOf(field)).not.toBe(left);
});

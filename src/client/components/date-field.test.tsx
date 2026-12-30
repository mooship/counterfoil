import { expect, onTestFinished, test } from 'vitest';
import { page } from 'vitest/browser';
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

test('an empty date field looks empty, so that no day seems chosen', async () => {
  const { before, without } = await seen('');

  expect(before).toBe(without);
});

test('a date that was chosen is shown', async () => {
  const { before, without } = await seen('2026-03-01');

  expect(before).not.toBe(without);
});

test('an empty date field shows what is being typed once it has focus', async () => {
  const screen = await render(<TextField label="Date watched" name="on" type="date" value="" />);
  const field = screen.getByLabelText('Date watched').element() as HTMLInputElement;
  const resting = await pictureOf(field);

  field.focus();
  const focused = await pictureOf(field);
  const none = document.head.appendChild(document.createElement('style'));
  none.textContent = 'input::-webkit-datetime-edit { visibility: hidden }';
  onTestFinished(() => none.remove());

  expect(focused).not.toBe(resting);
  expect(await pictureOf(field)).not.toBe(focused);
});

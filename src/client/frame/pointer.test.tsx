import { expect, test } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { TextField } from '../components/text-field.tsx';
import '../design/global.css.ts';
import './pointer.ts';

// On its own, so that nothing has been pressed or typed. As when the page was loaded anew and is
// gone back through by a swipe, which sends neither.
test('before anything is pressed or typed there is no ring, and a key brings it', async () => {
  const screen = await render(<button type="button">Press</button>);
  const button = screen.getByRole('button').element() as HTMLElement;

  button.focus({ focusVisible: true });

  expect(getComputedStyle(button).outlineStyle).toBe('none');
  await userEvent.keyboard('{ArrowDown}');
  expect(getComputedStyle(button).outlineStyle).toBe('solid');
});

async function fieldAndButton() {
  const screen = await render(
    <>
      <TextField label="Note" name="note" />
      <button type="button">Press</button>
    </>,
  );
  const button = screen.getByRole('button').element() as HTMLButtonElement;
  const field = screen.getByRole('textbox');
  const ringOfButton = () => {
    button.blur();
    button.focus({ focusVisible: true });
    return getComputedStyle(button).outlineStyle;
  };
  return { screen, button, field, ringOfButton };
}

// From the address bar into the page, only the release of the key is heard.
test('the release of Tab alone brings the ring out', async () => {
  const { screen, button, ringOfButton } = await fieldAndButton();
  await screen.getByRole('button').click();
  expect(ringOfButton()).toBe('none');

  button.dispatchEvent(new KeyboardEvent('keyup', { key: 'Tab', bubbles: true }));

  expect(ringOfButton()).toBe('solid');
});

// As on a phone's keyboard, after which focus that is moved is not to be ringed.
test.for(['{Tab}', '{Escape}'])('typing in a field leaves the ring off, until %s', async (key) => {
  const { screen, field, ringOfButton } = await fieldAndButton();
  await field.click();

  await userEvent.keyboard('Dull{ArrowLeft}{Backspace}{Enter}');
  expect(ringOfButton()).toBe('none');

  (field.element() as HTMLElement).focus();
  await userEvent.keyboard(key);
  expect(ringOfButton()).toBe('solid');
  screen.unmount();
});

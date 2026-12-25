import { expect, test } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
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

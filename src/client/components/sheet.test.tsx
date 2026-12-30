import { expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import '../design/global.css.ts';
import { Sheet } from './sheet.tsx';

const sheet = (of: string) => (
  <Sheet key={of} open onOpenChange={() => {}} title={of} closeLabel="Close">
    <p>{of}</p>
  </Sheet>
);
const dialog = (name: string) => page.getByRole('dialog', { name }).element();
const top = (name: string) => dialog(name).getBoundingClientRect().top;

// A form takes the place of the wait for it, which must not bring the sheet up a second time.
test('comes in once, and not again for what takes its place', async () => {
  await page.viewport(393, 659);
  const screen = await render(sheet('Waiting'));
  await expect.poll(() => dialog('Waiting').getAnimations().length).toBeGreaterThan(0);
  await expect.poll(() => dialog('Waiting').getAnimations().length).toBe(0);
  const place = top('Waiting');

  await screen.rerender(sheet('Form'));

  // Both are of one line, and so are as tall as each other.
  expect(top('Form')).toBe(place);
  expect(dialog('Form').hasAttribute('data-starting-style')).toBe(false);
});

// WebKit moves a transform off the main thread, and now and then draws the last frame of the move
// where the first one was. That shows in one run of a hundred, so what causes it is asked here.
test('comes up without a transform, from all of its own height below', async () => {
  await page.viewport(393, 659);
  await render(sheet('Rising'));
  await expect.poll(() => dialog('Rising').getAnimations().length).toBeGreaterThan(0);
  const moves = dialog('Rising').getAnimations() as CSSTransition[];

  expect(moves.map((move) => move.transitionProperty)).toEqual(['margin-bottom']);
  for (const move of moves) {
    move.pause();
    move.currentTime = 0;
  }
  expect(top('Rising')).toBeCloseTo(659, 0);
});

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
test('comes up from all of its own height below, by no transform of its own', async () => {
  await page.viewport(393, 659);
  await render(sheet('Rising'));
  await expect.poll(() => dialog('Rising').getAnimations().length).toBeGreaterThan(0);
  const moves = dialog('Rising').getAnimations() as CSSTransition[];

  expect(moves).toHaveLength(1);
  expect(['transform', 'translate']).not.toContain(moves[0]?.transitionProperty);
  for (const move of moves) {
    move.pause();
    move.currentTime = 0;
  }
  expect(top('Rising')).toBeCloseTo(659, 0);
});

// As on a page that is loaded with its sheet up, where nothing has been pressed that would excuse
// what moves.
test('rises and leaves without a layout shift', async () => {
  await page.viewport(393, 659);
  const shifts: PerformanceEntry[] = [];
  const observer = new PerformanceObserver((list) => shifts.push(...list.getEntries()));
  observer.observe({ type: 'layout-shift' });
  const tall = (open: boolean) => (
    <Sheet open={open} onOpenChange={() => {}} title="Shift" closeLabel="Close">
      <p style={{ height: '320px' }}>Shift</p>
    </Sheet>
  );
  const frames = () =>
    new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));

  const screen = await render(tall(true));
  const risen = dialog('Shift');
  await expect.poll(() => risen.getAnimations().length).toBeGreaterThan(0);
  await expect.poll(() => risen.getAnimations().length).toBe(0);
  await screen.rerender(tall(false));
  await expect.poll(() => risen.isConnected).toBe(false);
  await frames();
  shifts.push(...observer.takeRecords());
  observer.disconnect();

  expect(shifts.map((shift) => (shift as unknown as { value: number }).value)).toEqual([]);
});

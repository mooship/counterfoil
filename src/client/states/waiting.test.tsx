import { afterEach, beforeEach, expect, test } from 'vitest';
import { cdp, page } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { BlankStub } from '../components/stub.tsx';
import '../design/global.css.ts';
import { Waiting } from './states.tsx';

const reduceMotion = (value: string) =>
  cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value }],
  });

// Another file's library, left in storage, changes what is drawn for this one.
beforeEach(() => localStorage.clear());

afterEach(async () => {
  await reduceMotion('');
});

test.for(['page', 'library', 'part', 'list'] as const)(
  'a %s that waits is drawn, and says so',
  async (drawn) => {
    const screen = await render(<Waiting drawn={drawn} />);
    const status = screen.getByRole('status');

    expect(status.element().textContent).toBe('Loading.');
    // No less than a stub is high, with the words out of sight.
    expect(status.element().getBoundingClientRect().height).toBeGreaterThan(100);
    expect(getComputedStyle(screen.getByText('Loading.').element()).clipPath).toBe('inset(50%)');
  },
);

test.for([
  ['no-preference', 'ease'],
  ['reduce', 'steps(1, start)'],
] as const)(
  'with motion %s, what is drawn appears once and keeps still',
  async ([motion, timing]) => {
    await reduceMotion(motion);
    const screen = await render(<Waiting drawn="page" />);
    const status = screen.getByRole('status').element();

    expect(getComputedStyle(status).animationTimingFunction).toBe(timing);
    // It is not seen at first, so that a quick answer does not make it flash.
    expect(getComputedStyle(status).opacity).toBe('0');
    const running = status.getAnimations({ subtree: true });
    expect(running.map((each) => each.effect?.getTiming().iterations)).toEqual([1]);
    for (const each of running) each.finish();
    expect(getComputedStyle(status).opacity).toBe('1');
  },
);

test('on a phone, a list that waits keeps what is under it off the screen', async () => {
  await page.viewport(430, 932);
  const screen = await render(<Waiting drawn="list" />);
  const heightOf = () => screen.getByRole('status').element().getBoundingClientRect().height;
  expect(heightOf()).toBe(innerHeight);

  // Tickets lie side by side there, and the list is short.
  await page.viewport(1440, 900);
  expect(heightOf()).toBeLessThan(innerHeight / 2);
});

test('what is drawn next in the same place goes on, and does not come and go', async () => {
  const screen = await render(<Waiting key="page" drawn="page" />);
  const status = () => screen.getByRole('status').element();
  for (const each of status().getAnimations()) each.finish();
  const first = status();

  await screen.rerender(<Waiting key="part" drawn="part" />);
  expect(status()).not.toBe(first);
  expect(getComputedStyle(status()).opacity).toBe('1');

  // A wait of its own is not seen at first.
  await screen.rerender(<p>Here</p>);
  await screen.rerender(<Waiting drawn="part" />);
  expect(getComputedStyle(status()).opacity).toBe('0');
});

test('a part takes the room of a blank ticket with three lines on it', async () => {
  await page.viewport(430, 932);
  const screen = await render(
    <>
      <Waiting drawn="part" />
      <div data-testid="empty">
        <BlankStub>
          One
          <br />
          Two
          <br />
          Three
        </BlankStub>
      </div>
    </>,
  );
  const heightOf = (element: Element) => element.getBoundingClientRect().height;

  expect(heightOf(screen.getByRole('status').element())).toBeCloseTo(
    heightOf(screen.getByTestId('empty').element()),
    0,
  );
});

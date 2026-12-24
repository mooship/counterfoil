import { afterEach, expect, test } from 'vitest';
import { cdp } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import '../design/global.css.ts';
import { Stub } from './stub.tsx';

const lampRoom = {
  name: 'The Lamp Room',
  details: 'Film, 2011',
  status: 'Up next',
  colour: 3,
  torn: false,
  headingLevel: 2,
} as const;

async function preferReducedMotion(value: 'reduce' | 'no-preference') {
  await cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value }],
  });
}

afterEach(() => preferReducedMotion('no-preference'));

function endOf(container: Element): Element {
  const end = container.querySelector('article > [aria-hidden]');
  if (!end) throw new Error('The stub has no end');
  return end;
}

test('gives the title, status and rating in words', async () => {
  const screen = await render(
    <Stub {...lampRoom} rating={{ value: 8, label: 'Rated 8 out of 10' }} />,
  );

  await expect.element(screen.getByRole('heading', { level: 2 })).toHaveTextContent(lampRoom.name);
  await expect.element(screen.getByText('Up next')).toBeVisible();
  await expect.element(screen.getByText('Rated 8 out of 10')).toBeInTheDocument();
});

test('says nothing about a rating that does not exist', async () => {
  const screen = await render(<Stub {...lampRoom} />);

  expect(screen.container.textContent).not.toContain('Rated');
});

test.for([false, true])(
  'steps long titles down through three sizes, prominent %s',
  async (prominent) => {
    const names = [
      'Silt',
      'Nobody Took the Harbour',
      'The Extremely Long Account of a Lighthouse Keeper',
    ];
    const sizes = [];
    for (const name of names) {
      const screen = await render(<Stub {...lampRoom} name={name} prominent={prominent} />);
      const heading = screen.getByRole('heading', { name }).element();
      sizes.push(Number.parseFloat(getComputedStyle(heading).fontSize));
    }

    expect(new Set(sizes).size).toBe(3);
    expect(sizes).toEqual(sizes.toSorted((a, b) => b - a));
  },
);

test('has square corners', async () => {
  const screen = await render(<Stub {...lampRoom} />);

  for (const part of screen.container.querySelectorAll('article, article > div')) {
    expect(getComputedStyle(part).borderRadius).toBe('0px');
  }
});

test('is perforated on both sides of the tear', async () => {
  const screen = await render(<Stub {...lampRoom} />);
  const halves = [...screen.container.querySelectorAll('article > div')];

  expect(halves).toHaveLength(2);
  for (const half of halves) {
    expect(getComputedStyle(half).maskImage).toContain('radial-gradient');
  }
});

test('tears once, in under 400ms, and leaves nothing behind', async () => {
  await preferReducedMotion('no-preference');
  const screen = await render(<Stub {...lampRoom} />);
  const end = endOf(screen.container);
  // Draws the whole ticket, so that there is something to tear.
  end.getBoundingClientRect();

  await screen.rerender(<Stub {...lampRoom} torn />);
  const tear = end.getAnimations();

  expect(tear.length).toBeGreaterThan(0);
  for (const animation of tear) {
    const { endTime, iterations } = animation.effect?.getComputedTiming() ?? {};
    expect(Number(endTime)).toBeLessThan(400);
    expect(iterations).toBe(1);
  }
  await Promise.all(tear.map((animation) => animation.finished));
  expect(getComputedStyle(end).display).toBe('none');
});

test('a title that was already watched does not tear again when it appears', async () => {
  const screen = await render(<Stub {...lampRoom} torn />);

  expect(endOf(screen.container).getAnimations()).toEqual([]);
});

test('tears instantly with reduced motion', async () => {
  await preferReducedMotion('reduce');
  const screen = await render(<Stub {...lampRoom} />);
  const end = endOf(screen.container);
  // Draws the whole ticket, so that there is something to tear.
  end.getBoundingClientRect();

  await screen.rerender(<Stub {...lampRoom} torn />);

  expect(end.getAnimations()).toEqual([]);
  expect(getComputedStyle(end).display).toBe('none');
});

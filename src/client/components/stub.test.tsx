import { afterEach, expect, onTestFinished, test } from 'vitest';
import { cdp, page } from 'vitest/browser';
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
    <Stub {...lampRoom} rating={{ value: 8, outOf: '/10', label: 'Rated 8 out of 10' }} />,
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

/** The runs of backdrop showing down one column of pixels, as [first row, row after the last]. */
function holesDown(pixels: ImageData, x: number): [number, number][] {
  const holes: [number, number][] = [];
  let start: number | undefined;
  for (let y = 0; y <= pixels.height; y += 1) {
    // The backdrop is black, and no stock is that dark.
    const through = y < pixels.height && (pixels.data[(y * pixels.width + x) * 4] ?? 0) < 64;
    if (through) start ??= y;
    else if (start !== undefined) {
      holes.push([start, y]);
      start = undefined;
    }
  }
  return holes;
}

function spread(values: number[]): number {
  return Math.max(...values) - Math.min(...values);
}

/** Draws the element and reads it back, one pixel for each CSS pixel. */
async function pixelsOf(element: Element): Promise<ImageData> {
  const png = await page.screenshot({ element, save: false });
  const image = new Image();
  image.src = `data:image/png;base64,${png}`;
  await image.decode();
  const { width, height } = element.getBoundingClientRect();
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('There is no canvas to read from');
  context.drawImage(image, 0, 0, width, height);
  return context.getImageData(0, 0, width, height);
}

test.for([140, 150, 157, 200, 203])(
  'spaces whole holes evenly down a ticket %ipx tall, on both sides of the tear',
  async (height) => {
    await page.viewport(400, 600);
    const screen = await render(
      <div style={{ width: '300px', height: `${height}px`, background: 'black' }}>
        {/* One short word, which fits on a line in any fallback font. */}
        <Stub {...lampRoom} name="Silt" />
      </div>,
    );
    const backdrop = screen.container.firstElementChild;
    if (!backdrop) throw new Error('The stub has no backdrop');
    const pixels = await pixelsOf(backdrop);
    const tear = endOf(screen.container).getBoundingClientRect().left;
    const along = tear - backdrop.getBoundingClientRect().left;

    const ticket = holesDown(pixels, along - 2);
    const end = holesDown(pixels, along + 1);

    expect(end).toEqual(ticket);
    expect(ticket.length).toBeGreaterThan(height / 20);
    const first = ticket[0]?.[0] ?? 0;
    const last = ticket.at(-1)?.[1] ?? height;
    expect(first).toBeGreaterThan(0);
    expect(spread([first, height - last])).toBeLessThanOrEqual(1);
    expect(spread(ticket.map(([from, to]) => to - from))).toBeLessThanOrEqual(1);
    const pitches = ticket.slice(1).map(([from], index) => from - (ticket[index]?.[0] ?? 0));
    expect(spread(pitches)).toBeLessThanOrEqual(1);
  },
);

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

test('a torn stub leaves a pale trace where its end was, and a whole one has none', async () => {
  const traceOf = (container: Element) => {
    const trace = container.querySelector('[data-trace]');
    if (!trace) throw new Error('The stub has no trace');
    return trace;
  };
  const whole = await render(<Stub {...lampRoom} />);
  expect(traceOf(whole.container).checkVisibility()).toBe(false);
  await whole.unmount();

  const torn = await render(<Stub {...lampRoom} torn />);

  const trace = traceOf(torn.container);
  expect(trace.checkVisibility()).toBe(true);
  expect(trace.getAttribute('aria-hidden')).toBe('true');
  expect(trace.textContent).toBe('');
  expect(Number(getComputedStyle(trace).opacity)).toBeLessThan(0.5);
  // In its own title's colour, and where the end stood: the stub is as wide as a whole one.
  const ticket = torn.container.querySelector('article > :first-child') as Element;
  expect(getComputedStyle(trace).backgroundColor).toBe(getComputedStyle(ticket).backgroundColor);
  expect(trace.getBoundingClientRect().right).toBe(
    torn.container.querySelector('article')?.getBoundingClientRect().right,
  );
  await cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'forced-colors', value: 'active' }],
  });
  // Where colours are the system's, an outline would make it look whole.
  expect(trace.checkVisibility()).toBe(false);
});

test('large text on a small phone breaks neither the status nor the rating', async () => {
  await page.viewport(320, 700);
  document.documentElement.style.fontSize = '200%';
  onTestFinished(() => {
    document.documentElement.style.fontSize = '';
  });
  const { container } = await render(
    <div style={{ width: '280px' }}>
      <Stub
        {...lampRoom}
        status="Watched"
        rating={{ value: 10, outOf: '/10', label: '10 out of 10' }}
      />
    </div>,
  );

  for (const words of ['Watched', '/10']) {
    const range = document.createRange();
    const found = [...container.querySelectorAll('p, span')].find(
      ({ textContent, childElementCount }) => textContent === words && childElementCount === 0,
    );
    range.selectNodeContents(found as Element);
    expect(range.getClientRects(), words).toHaveLength(1);
  }
});

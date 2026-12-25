import { afterEach, expect, test } from 'vitest';
import { cdp, page } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import '../design/global.css.ts';
import { RatingInput } from './rating-input.tsx';
import { Sheet } from './sheet.tsx';
import { Stub } from './stub.tsx';

const longWord = 'Dokumentarfilmminiserienfortsetzung';

function spilling(root: Element): string[] {
  return [root, ...root.querySelectorAll('*')]
    .filter(
      (part) => part.scrollWidth > part.clientWidth && getComputedStyle(part).clipPath === 'none',
    )
    .map((part) => part.className);
}

afterEach(async () => {
  document.documentElement.style.fontSize = '';
  await cdp().send('Emulation.setEmulatedMedia', { features: [] });
});

test.for([
  ['100%', longWord],
  ['200%', 'Log a viewing'],
] as const)(
  'a sheet on a small phone never scrolls sideways: text at %s, titled %s',
  async ([size, title]) => {
    await page.viewport(320, 640);
    document.documentElement.style.fontSize = size;
    const screen = await render(
      <Sheet open onOpenChange={() => {}} title={title} closeLabel="Close">
        <RatingInput label="Rating" name="rating" value={8} onValueChange={() => {}} />
      </Sheet>,
    );
    const sheet = screen.getByRole('dialog').element();

    expect(sheet.scrollWidth).toBeLessThanOrEqual(sheet.clientWidth);
  },
);

test('the way out of a sheet stays in view on a short screen', async () => {
  await page.viewport(390, 400);
  const screen = await render(
    <Sheet open onOpenChange={() => {}} title="Log a viewing" closeLabel="Close">
      {['One', 'Two', 'Three', 'Four'].map((name) => (
        <RatingInput key={name} label={name} name={name} value={8} onValueChange={() => {}} />
      ))}
    </Sheet>,
  );
  const sheet = screen.getByRole('dialog').element();
  await Promise.all(sheet.getAnimations().map((animation) => animation.finished));

  sheet.scrollTop = sheet.scrollHeight;

  expect(sheet.scrollTop).toBeGreaterThan(0);
  await expect.element(screen.getByRole('button', { name: 'Close' })).toBeInViewport({ ratio: 1 });
});

test('long words wrap inside a stub', async () => {
  await page.viewport(320, 640);
  const screen = await render(
    <Stub
      name={longWord}
      details={`${longWord}, 1998`}
      status={longWord}
      rating={{ value: 10, outOf: '/10', label: 'Rated 10 out of 10' }}
      colour={1}
      torn={false}
      headingLevel={2}
    />,
  );

  expect(spilling(screen.getByRole('article').element())).toEqual([]);
});

test('forced colours still show stubs and the chosen rating', async () => {
  await cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'forced-colors', value: 'active' }],
  });
  const screen = await render(
    <>
      <Stub name="Silt" details="Film" status="Paused" colour={1} torn={false} headingLevel={2} />
      <RatingInput label="Rating" name="rating" value={8} onValueChange={() => {}} />
    </>,
  );
  const styleOf = (name: string) =>
    getComputedStyle(screen.getByRole('radio', { name, exact: true }).element());

  expect(styleOf('8').backgroundColor).not.toBe(styleOf('7').backgroundColor);
  for (const half of screen.container.querySelectorAll('article > div')) {
    expect(getComputedStyle(half).borderStyle).toBe('solid');
  }
});

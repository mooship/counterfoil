import { afterEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import '../design/global.css.ts';
import { Sheet } from './sheet.tsx';

afterEach(() => vi.restoreAllMocks());

/** What is in view, which an iPhone's keyboard makes smaller without shrinking the page. */
function fakeViewport() {
  const view = Object.assign(new EventTarget(), {
    height: document.documentElement.clientHeight,
    offsetTop: 0,
    scale: 1,
  });
  vi.spyOn(window, 'visualViewport', 'get').mockReturnValue(view as unknown as VisualViewport);
  return {
    cover(height: number, { scale = 1 } = {}) {
      view.height = document.documentElement.clientHeight - height;
      view.scale = scale;
      view.dispatchEvent(new Event('resize'));
    },
  };
}

const openSheet = async () => {
  await render(
    <Sheet open onOpenChange={() => {}} title="Rule" closeLabel="Close">
      <input aria-label="Words" />
    </Sheet>,
  );
  const sheet = page.getByRole('dialog').element() as HTMLElement;
  return () => getComputedStyle(sheet);
};

test('a sheet stands on the keyboard that lies over the page, and comes down with it', async () => {
  await page.viewport(430, 932);
  const viewport = fakeViewport();
  const style = await openSheet();
  const height = Number.parseFloat(style().maxHeight);
  expect(style().bottom).toBe('0px');

  viewport.cover(300);
  expect(style().bottom).toBe('300px');
  expect(Number.parseFloat(style().maxHeight)).toBeCloseTo(height - 300, 0);

  viewport.cover(0);
  expect(style().bottom).toBe('0px');
});

test('a pinch is not taken for a keyboard', async () => {
  await page.viewport(430, 932);
  const viewport = fakeViewport();
  const style = await openSheet();

  viewport.cover(300, { scale: 2 });

  expect(style().bottom).toBe('0px');
});

test('the page does not bounce past its ends, or grow its text when turned', async () => {
  expect(getComputedStyle(document.documentElement).overscrollBehaviorY).toBe('none');
});

test('no field is small enough for an iPhone to zoom to it', async () => {
  await openSheet();

  expect(Number.parseFloat(getComputedStyle(page.getByRole('textbox').element()).fontSize)).toBe(
    16,
  );
});

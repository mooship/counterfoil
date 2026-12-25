import { createMemoryHistory } from '@tanstack/react-router';
import { useRef } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { cdp, page } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { App } from '../app.tsx';
import { Button } from '../components/button.tsx';
import { Segmented } from '../components/segmented.tsx';
import { Sheet } from '../components/sheet.tsx';
import { ShowMore } from '../components/show-more.tsx';
import { BlankStub, Stub } from '../components/stub.tsx';
import { createAppRouter } from '../frame/routes.tsx';
import { createQueryClient } from '../server/queries.ts';
import './global.css.ts';

afterEach(async () => {
  vi.unstubAllGlobals();
  document.documentElement.style.fontSize = '';
  await cdp().send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: 0,
    y: 0,
    button: 'left',
    clickCount: 1,
  });
});

/** Presses the middle of `element`, and does not let go. */
async function press(element: Element) {
  const frame = window.frameElement?.getBoundingClientRect() ?? new DOMRect();
  const { left, top, width, height } = element.getBoundingClientRect();
  const at = { x: frame.left + left + width / 2, y: frame.top + top + height / 2 };
  await cdp().send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    ...at,
    button: 'left',
    clickCount: 1,
  });
}

const opacityOf = (element: Element) => () => Number(getComputedStyle(element).opacity);

test('a button shows that it is pressed, and one that is busy does not', async () => {
  const screen = await render(
    <>
      <Button onClick={() => {}}>Save</Button>
      <Button pending>Saving</Button>
    </>,
  );
  const [save, saving] = ['Save', 'Saving'].map((name) =>
    screen.getByRole('button', { name, exact: true }).element(),
  );

  await press(save as Element);
  await expect.poll(opacityOf(save as Element)).toBeLessThan(0.9);

  await press(saving as Element);
  await expect.poll(opacityOf(save as Element)).toBe(1);
  expect(opacityOf(saving as Element)()).toBe(1);
});

test('a stub shows that the link over it is pressed', async () => {
  const screen = await render(
    <Stub
      name="Silt"
      details="Film"
      colour={1}
      torn={false}
      headingLevel={2}
      link={(cover) => <a href="#silt" {...cover} />}
    />,
  );
  const stub = screen.getByRole('article').element();

  await press(stub);

  await expect.poll(opacityOf(stub)).toBeLessThan(0.9);
});

test('a phone draws no grey box over what is pressed, and selects none of its words', async () => {
  const screen = await render(<Button>Save</Button>);
  const button = getComputedStyle(screen.getByRole('button').element());

  expect(button.getPropertyValue('-webkit-tap-highlight-color')).toBe('rgba(0, 0, 0, 0)');
  expect(button.userSelect).toBe('none');
});

test('on a phone the first tab starts where the page does', async () => {
  await page.viewport(430, 932);
  vi.stubGlobal('fetch', async () => Response.json({ items: [], next: null }));
  const history = createMemoryHistory({ initialEntries: ['/'] });
  const screen = await render(
    <App router={createAppRouter({ history })} queryClient={createQueryClient()} />,
  );
  const heading = screen.getByRole('heading', { level: 1 });
  await expect.element(heading).toBeVisible();
  const tab = screen.getByRole('link', { name: 'Stubs', exact: true }).element();

  // The clear border is room for the focus ring, and the fill stops short of it.
  const fill =
    tab.getBoundingClientRect().left + Number.parseFloat(getComputedStyle(tab).borderLeftWidth);
  expect(fill).toBeCloseTo(heading.element().getBoundingClientRect().left, 0);
});

test('the way out of a sheet stays beside a title that takes two lines', async () => {
  await page.viewport(430, 932);
  const screen = await render(
    <Sheet open onOpenChange={() => {}} title="Why not The Drowned Village?" closeLabel="Close">
      <p>Words</p>
    </Sheet>,
  );
  const title = screen.getByRole('heading').element().getBoundingClientRect();
  const close = screen.getByRole('button', { name: 'Close' }).element().getBoundingClientRect();

  expect(close.left).toBeGreaterThanOrEqual(title.right);
  expect(close.top).toBeLessThan(title.bottom);
});

test('a blank ticket can be told from the sheet that it is in', async () => {
  const screen = await render(
    <Sheet open onOpenChange={() => {}} title="Add a title" closeLabel="Close">
      <BlankStub>Lantern Bay</BlankStub>
    </Sheet>,
  );
  const colourOf = (element: Element) => getComputedStyle(element).backgroundColor;

  expect(colourOf(screen.getByText('Lantern Bay').element())).not.toBe(
    colourOf(screen.getByRole('dialog').element()),
  );
});

test('what is chosen covers the line of the frame round it', async () => {
  const screen = await render(
    <Segmented
      label="Show"
      name="show"
      value="all"
      onValueChange={() => {}}
      options={[
        { value: 'all', label: 'All' },
        { value: 'films', label: 'Films' },
      ]}
    />,
  );
  const chosen = screen.getByText('All', { exact: true }).element();
  const frame = getComputedStyle(screen.getByRole('radiogroup').element());
  const fill = getComputedStyle(chosen, '::before');

  expect(fill.left).toBe(`-${frame.borderLeftWidth}`);
  expect(fill.borderTopLeftRadius).toBe(frame.borderTopLeftRadius);
  expect(fill.backgroundColor).toBe(getComputedStyle(chosen).backgroundColor);
});

function Ended() {
  const place = useRef<HTMLDivElement>(null);
  return (
    <div data-testid="part" style={{ display: 'grid', gap: '12px' }}>
      <div ref={place} style={{ height: '40px' }} />
      <ShowMore
        place={place}
        label="More"
        loadingLabel="Loading."
        list={{
          data: undefined,
          hasNextPage: false,
          isFetchingNextPage: false,
          isFetchNextPageError: false,
          error: null,
          fetchNextPage: () => {},
        }}
      />
    </div>
  );
}

test('the end of a list that has no more takes no room', async () => {
  const screen = await render(<Ended />);

  expect(screen.getByTestId('part').element().getBoundingClientRect().height).toBe(40);
});

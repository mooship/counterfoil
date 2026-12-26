import { createMemoryHistory } from '@tanstack/react-router';
import { useRef } from 'react';
import { afterEach, expect, onTestFinished, test, vi } from 'vitest';
import { cdp, page } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { App } from '../app.tsx';
import { Button } from '../components/button.tsx';
import { CheckGroup } from '../components/check-group.tsx';
import { Segmented } from '../components/segmented.tsx';
import { SelectField } from '../components/select-field.tsx';
import { Sheet } from '../components/sheet.tsx';
import { ShowMore } from '../components/show-more.tsx';
import { BlankStub, Stub } from '../components/stub.tsx';
import { TextArea } from '../components/text-area.tsx';
import { TextField } from '../components/text-field.tsx';
import { createAppRouter } from '../frame/routes.tsx';
import { createQueryClient } from '../server/queries.ts';
import './global.css.ts';

const release = () =>
  cdp().send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: 0,
    y: 0,
    button: 'left',
    clickCount: 1,
  });

afterEach(async () => {
  vi.unstubAllGlobals();
  document.documentElement.style.fontSize = '';
  await release();
});

/** Presses the middle of `element`, and does not let go before the next. */
async function press(element: Element) {
  await release();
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

/** As it is once it has done changing. */
function opacityOf(element: Element) {
  for (const change of element.getAnimations()) change.finish();
  return Number(getComputedStyle(element).opacity);
}

test('a button shows that it is pressed, and one that is busy does not', async () => {
  const screen = await render(
    <>
      <Button onClick={() => {}}>Save</Button>
      <Button pending>Saving</Button>
    </>,
  );
  const buttonNamed = (name: string) => screen.getByRole('button', { name, exact: true }).element();
  const [save, saving] = [buttonNamed('Save'), buttonNamed('Saving')];

  await press(save);
  expect(opacityOf(save)).toBeLessThan(0.9);

  await press(saving);
  expect(saving.matches(':active')).toBe(true);
  expect(opacityOf(saving)).toBe(1);
});

test('links and choices show that they are pressed', async () => {
  const screen = await render(
    <>
      <a href="#there">There</a>
      <Segmented
        label="Show"
        name="show"
        value="all"
        onValueChange={() => {}}
        options={[
          { value: 'all', label: 'All' },
          { value: 'films', label: 'Films' },
        ]}
      />
      <CheckGroup
        label="Status"
        options={[{ value: 'paused', label: 'Paused' }]}
        value={[]}
        onValueChange={() => {}}
      />
    </>,
  );
  const choice = (name: string) => screen.getByText(name, { exact: true }).element();
  const pressed = [choice('There'), choice('Films'), choice('Paused').closest('label') as Element];

  for (const each of pressed) {
    expect(opacityOf(each)).toBe(1);
    await press(each);
    expect(opacityOf(each)).toBeLessThan(0.9);
  }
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

  expect(opacityOf(stub)).toBeLessThan(0.9);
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

test.for([320, 330])('at %i pixels every tab has its name on one line', async (width) => {
  await page.viewport(width, 640);
  // As wide on every computer that this runs on, and no narrower than an iPhone's own.
  document.body.style.fontFamily = 'Arial';
  onTestFinished(() => {
    document.body.style.fontFamily = '';
  });
  vi.stubGlobal('fetch', async () => Response.json({ items: [], next: null }));
  const history = createMemoryHistory({ initialEntries: ['/'] });
  const screen = await render(
    <App router={createAppRouter({ history })} queryClient={createQueryClient()} />,
  );
  await expect.element(screen.getByRole('link', { name: 'Settings', exact: true })).toBeVisible();

  for (const name of ['Stubs', 'Up next', 'Add', 'Settings']) {
    const words = document.createRange();
    words.selectNodeContents(screen.getByRole('link', { name, exact: true }).element());
    expect([name, words.getClientRects().length]).toEqual([name, 1]);
  }
});

test.for([
  ['a phone on its side', 844, 390],
  ['a wide phone on its side', 932, 430],
  ['a phone', 430, 932],
] as const)('on %s the line in a sheet goes from edge to edge', async ([, width, height]) => {
  await page.viewport(width, height);
  const isUpright = height > width;
  const insets = isUpright ? { top: 59, bottom: 34 } : { left: 59, right: 59, bottom: 21 };
  await cdp().send('Emulation.setSafeAreaInsetsOverride', { insets });
  onTestFinished(async () => {
    await cdp().send('Emulation.setSafeAreaInsetsOverride', { insets: {} });
  });
  const screen = await render(
    <Sheet open onOpenChange={() => {}} title="Add a title" closeLabel="Close">
      <p>Words</p>
    </Sheet>,
  );
  const sheet = screen.getByRole('dialog').element() as HTMLElement;
  const header = screen.getByRole('heading').element().parentElement as HTMLElement;

  expect(header.offsetWidth).toBe(sheet.clientWidth);
  expect(sheet.scrollWidth).toBe(sheet.clientWidth);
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

test.for(['none', 'active'])(
  'a field in focus has one line round it, with forced colours %s',
  async (value) => {
    await cdp().send('Emulation.setEmulatedMedia', {
      features: [{ name: 'forced-colors', value }],
    });
    onTestFinished(async () => {
      await cdp().send('Emulation.setEmulatedMedia', { features: [] });
    });
    const nothing = () => {};
    const screen = await render(
      <>
        <TextField label="Name" name="name" />
        <TextArea label="Reaction" name="reaction" value="" onValueChange={nothing} />
        <SelectField
          label="Season"
          name="season"
          options={[{ value: '1', label: 'One' }]}
          value="1"
          onValueChange={nothing}
        />
      </>,
    );

    for (const name of ['Name', 'Reaction', 'Season']) {
      const field = screen.getByLabelText(name).element() as HTMLElement;
      field.focus();
      const { outlineStyle, outlineWidth, outlineOffset, borderWidth } = getComputedStyle(field);
      const [ring, offset, border] = [outlineWidth, outlineOffset, borderWidth].map(
        Number.parseFloat,
      ) as [number, number, number];

      expect(outlineStyle).toBe('solid');
      // From the inner edge of the border, over it and beyond.
      expect(offset).toBe(-border);
      expect(ring).toBeGreaterThan(border);
    }
  },
);

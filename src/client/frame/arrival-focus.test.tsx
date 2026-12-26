import { createMemoryHistory } from '@tanstack/react-router';
import { afterEach, expect, onTestFinished, test, vi } from 'vitest';
import { cdp, page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { App } from '../app.tsx';
import { RowLinkWords, Rows, rowLink } from '../components/rows.tsx';
import { Segmented } from '../components/segmented.tsx';
import { TextField } from '../components/text-field.tsx';
import '../design/global.css.ts';
import { createQueryClient } from '../server/queries.ts';
import './pointer.ts';
import { signedIn } from '../offline/test-setup.ts';
import { createAppRouter } from './routes.tsx';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function openSettings() {
  vi.stubGlobal('fetch', async (path: string) => {
    if (path === '/api/sessions') return signedIn();
    if (path === '/api/preferences') return Response.json({ timeZone: 'Europe/London' });
    return Response.json({ items: [], next: null });
  });
  const history = createMemoryHistory({ initialEntries: ['/settings'] });
  const screen = await render(
    <App router={createAppRouter({ history })} queryClient={createQueryClient()} />,
  );
  const link = screen.getByRole('link', { name: /^Taste rules/ });
  await expect.element(link).toBeVisible();
  const heading = (name: string) => screen.getByRole('heading', { level: 1, name, exact: true });
  return { screen, history, link, heading };
}

/**
 * A press on a link gives it no focus in Safari, and so what is focused next is ringed, unless
 * it is asked not to be. Chromium has to be told to behave the same.
 */
async function press(link: { element: () => Element; click: () => Promise<void> }) {
  link.element().addEventListener('mousedown', (event) => event.preventDefault());
  await link.click();
}

const ring = (element: Element) => getComputedStyle(element).outlineStyle;

test('after a press, going back gives the link focus and draws no ring', async () => {
  const { history, link, heading } = await openSettings();

  await press(link);
  await expect.element(heading('Taste rules')).toHaveFocus();
  expect(ring(heading('Taste rules').element())).toBe('none');
  history.back();

  await expect.element(link).toHaveFocus();
  expect(ring(link.element())).toBe('none');
  // Whoever takes up the keyboard then sees where they are.
  await userEvent.keyboard('{ArrowDown}');
  expect(ring(link.element())).toBe('solid');
});

test('by keyboard, going back gives the link focus and its ring', async () => {
  const { history, link, heading } = await openSettings();

  (link.element() as HTMLElement).focus();
  await userEvent.keyboard('{Enter}');
  await expect.element(heading('Taste rules')).toHaveFocus();
  expect(ring(heading('Taste rules').element())).toBe('solid');
  history.back();

  await expect.element(link).toHaveFocus();
  expect(ring(link.element())).toBe('solid');
});

// Chromium does focus a pressed link, and then would not ring what is focused after it.
test('after a press the ring is ready, and comes out with a key but not a modifier', async () => {
  const { history, link, heading } = await openSettings();
  await link.click();
  await expect.element(heading('Taste rules')).toHaveFocus();
  history.back();
  await expect.element(link).toHaveFocus();

  expect(link.element().matches(':focus-visible')).toBe(true);
  expect(ring(link.element())).toBe('none');
  await userEvent.keyboard('{Shift}{Control}{Alt}{Meta}');
  expect(ring(link.element())).toBe('none');
  await userEvent.keyboard('{ArrowDown}');
  expect(ring(link.element())).toBe('solid');
});

// As when the window is left, and come back to.
test('focus that leaves and returns after a press is still not ringed', async () => {
  const { history, link, heading } = await openSettings();
  await press(link);
  await expect.element(heading('Taste rules')).toHaveFocus();
  history.back();
  await expect.element(link).toHaveFocus();
  const element = link.element() as HTMLElement;

  element.blur();
  element.focus({ focusVisible: true });

  expect(ring(element)).toBe('none');
});

test('in forced colours, too, a press leaves no ring and a key brings it', async () => {
  await cdp().send('Emulation.setEmulatedMedia', {
    features: [{ name: 'forced-colors', value: 'active' }],
  });
  onTestFinished(async () => {
    await cdp().send('Emulation.setEmulatedMedia', { features: [] });
  });
  const { history, link, heading } = await openSettings();
  await press(link);
  await expect.element(heading('Taste rules')).toHaveFocus();
  history.back();
  await expect.element(link).toHaveFocus();

  expect(ring(link.element())).toBe('none');
  await userEvent.keyboard('{ArrowDown}');
  expect(ring(link.element())).toBe('solid');
});

test('what is typed in keeps its ring after a press', async () => {
  const screen = await render(<TextField label="Note" name="note" />);
  const field = screen.getByRole('textbox', { name: 'Note' });

  await field.click();

  expect(ring(field.element())).toBe('solid');
});

test('a choice that is focused after a press is not ringed round', async () => {
  const screen = await render(
    <Segmented
      label="Layout"
      name="layout"
      options={[{ value: 'grid', label: 'Stubs' }]}
      value="grid"
      onValueChange={() => {}}
    />,
  );
  await screen.getByText('Layout').click();
  const radio = screen.getByRole('radio', { name: 'Stubs' }).element() as HTMLInputElement;

  radio.focus({ focusVisible: true });

  expect(ring(radio.closest('label') as Element)).toBe('none');
});

test.for([
  ['first', /^Taste rules/, { top: true, bottom: false }],
  ['middle', /^Claude and other apps/, { top: false, bottom: false }],
  ['last', /^Privacy/, { top: false, bottom: true }],
] as const)(
  'the ring of the %s row is inside it, and follows its corners',
  async ([, name, rounded]) => {
    const { screen, link } = await openSettings();
    const row = screen.getByRole('link', { name });
    (link.element() as HTMLElement).focus();
    (row.element() as HTMLElement).focus();
    await userEvent.keyboard('{Shift}{ArrowDown}');

    const look = getComputedStyle(row.element());
    expect(look.outlineStyle).toBe('solid');
    expect(Number.parseFloat(look.outlineOffset)).toBe(-Number.parseFloat(look.outlineWidth));
    expect(look.borderTopLeftRadius !== '0px').toBe(rounded.top);
    expect(look.borderBottomRightRadius !== '0px').toBe(rounded.bottom);
  },
);

test('the only row has all four corners, and its ring inside them', async () => {
  const screen = await render(
    <Rows>
      <li>
        <a href="/privacy" className={rowLink}>
          <RowLinkWords name="Privacy" detail="What is kept" />
        </a>
      </li>
    </Rows>,
  );
  const row = screen.getByRole('link', { name: /^Privacy/ }).element() as HTMLElement;

  await userEvent.tab();

  expect(document.activeElement).toBe(row);
  const look = getComputedStyle(row);
  expect(Number.parseFloat(look.outlineOffset)).toBe(-Number.parseFloat(look.outlineWidth));
  expect(look.borderTopLeftRadius).not.toBe('0px');
  expect(look.borderBottomRightRadius).not.toBe('0px');
});

test('at 200% on a phone, the row that the keyboard is on stays clear of the tabs', async () => {
  await page.viewport(430, 932);
  document.documentElement.style.fontSize = '200%';
  onTestFinished(() => {
    document.documentElement.style.fontSize = '';
    window.scrollTo(0, 0);
  });
  const { screen, link } = await openSettings();
  await document.fonts.ready;
  const bar = screen.getByRole('navigation').element();
  (link.element() as HTMLElement).focus();

  for (const name of [/^Activity/, /^Claude and/, /^Passkeys/, /^Export/, /^About/, /^Privacy/]) {
    await userEvent.tab();
    const row = screen.getByRole('link', { name }).element();
    expect(document.activeElement).toBe(row);
    await expect
      .poll(() => row.getBoundingClientRect().bottom - bar.getBoundingClientRect().top)
      .toBeLessThanOrEqual(0);
  }

  // A tab is reached without the page being moved to get at it. The current one, whose code is
  // already here, so that nothing else can move the page.
  const place = window.scrollY;
  (
    screen.getByRole('navigation').getByRole('link', { name: 'Settings' }).element() as HTMLElement
  ).focus();
  expect(window.scrollY).toBe(place);
});

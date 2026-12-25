import { createMemoryHistory } from '@tanstack/react-router';
import { afterEach, expect, test, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { App } from '../app.tsx';
import { RowLinkWords, Rows, rowLink } from '../components/rows.tsx';
import '../design/global.css.ts';
import { createQueryClient } from '../server/queries.ts';
import { createAppRouter } from './routes.tsx';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function openSettings() {
  vi.stubGlobal('fetch', async (path: string) => {
    if (path === '/api/sessions') return Response.json({});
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

// Such as Safari before 18.4, which takes no notice of `focusVisible`.
test('where the browser takes no notice, a press still leaves no ring', async () => {
  const focus = HTMLElement.prototype.focus;
  vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement) {
    focus.call(this, { preventScroll: true });
  });
  const { screen, history, link, heading } = await openSettings();

  await press(link);
  await expect.element(heading('Taste rules')).toHaveFocus();
  history.back();

  await expect.element(link).toHaveFocus();
  expect(ring(link.element())).toBe('none');
  await userEvent.keyboard('{ArrowDown}');
  expect(ring(link.element())).toBe('solid');

  // And the next time round, focus that moves on takes the quiet with it.
  await press(link);
  await expect.element(heading('Taste rules')).toHaveFocus();
  history.back();
  await expect.element(link).toHaveFocus();
  (screen.getByRole('link', { name: /^Passkeys/ }).element() as HTMLElement).focus();
  expect(link.element().hasAttribute('data-quiet')).toBe(false);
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

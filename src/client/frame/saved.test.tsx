import { createMemoryHistory } from '@tanstack/react-router';
import axe from 'axe-core';
import { afterEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { App } from '../app.tsx';
import { Button } from '../components/button.tsx';
import '../design/global.css.ts';
import { createQueryClient } from '../server/queries.ts';
import { usePageFrame } from './page-context.ts';
import { createAppRouter } from './routes.tsx';
import { SHOWN_FOR, useSaved } from './saved.tsx';

afterEach(async () => {
  await cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const WRITE = '01a2a558-f400-7001-8000-000000000001';
const EARLIER = '01a2a558-f400-7001-8000-000000000002';

/** Stands for any screen that changes something. */
function Probe() {
  const say = useSaved();
  return (
    <Button onClick={() => say({ message: 'Viewing logged.', writeIds: [WRITE, EARLIER] })}>
      Change something
    </Button>
  );
}

type Sent = { path: string; method: string; key: string | null; body: unknown };

function serve(undo: (call: number) => Response | Promise<Response> = () => Response.json({})) {
  const sent: Sent[] = [];
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    if (path === '/api/auth/session') return Response.json({});
    sent.push({
      path,
      method: init?.method ?? 'GET',
      key: new Headers(init?.headers).get('Idempotency-Key'),
      body: init?.body ? JSON.parse(String(init.body)) : null,
    });
    return undo(sent.length);
  });
  return sent;
}

async function open() {
  await page.viewport(430, 800);
  const history = createMemoryHistory({ initialEntries: ['/'] });
  const tabs = [{ path: '/' as const, name: () => 'Stubs', Screen: Probe }];
  const router = createAppRouter({ history, tabs });
  return render(<App router={router} queryClient={createQueryClient()} />);
}

test('says what was saved, and leaves the focus where it was', async () => {
  serve();
  const screen = await open();
  const button = screen.getByRole('button', { name: 'Change something' });

  await button.click();

  const message = screen.getByRole('region', { name: 'Last change' });
  await expect.element(message.getByRole('status')).toHaveTextContent('Viewing logged.');
  expect(document.activeElement).toBe(button.element());
  expect((await axe.run(document.body)).violations).toEqual([]);
});

test('undo takes back each write, newest first, with a key of its own', async () => {
  const sent = serve();
  const screen = await open();
  await screen.getByRole('button', { name: 'Change something' }).click();

  await screen.getByRole('button', { name: 'Undo' }).click();

  await expect.element(screen.getByText('Undone')).toBeVisible();
  expect(sent.map(({ path, method, body }) => [method, path, body])).toEqual([
    ['POST', '/api/changes/undo', { writeId: WRITE }],
    ['POST', '/api/changes/undo', { writeId: EARLIER }],
  ]);
  expect(new Set(sent.map(({ key }) => key)).size).toBe(2);
  await expect.element(screen.getByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
});

test('an undo whose answer was lost is sent again as the same one', async () => {
  const sent = serve((call) => {
    if (call === 1) return Response.json({});
    if (call === 2) throw new TypeError('offline');
    return Response.json({});
  });
  const screen = await open();
  await screen.getByRole('button', { name: 'Change something' }).click();

  await screen.getByRole('button', { name: 'Undo' }).click();
  await expect.element(screen.getByRole('alert')).toMatchTextContent(/could not be reached/);
  await screen.getByRole('button', { name: 'Undo' }).click();

  await expect.element(screen.getByText('Undone')).toBeVisible();
  // The one that was done is not sent again, and the other has the key that it had.
  expect(sent.map(({ body }) => body)).toEqual([
    { writeId: WRITE },
    { writeId: EARLIER },
    { writeId: EARLIER },
  ]);
  expect(sent[2]?.key).toBe(sent[1]?.key);
});

test('a refused undo is said in words', async () => {
  serve(() => Response.json({ error: { code: 'newer_change', message: 'no' } }, { status: 409 }));
  const screen = await open();
  await screen.getByRole('button', { name: 'Change something' }).click();

  await screen.getByRole('button', { name: 'Undo' }).click();

  await expect
    .element(screen.getByRole('alert'))
    .toHaveTextContent('Nothing was undone, because something newer depends on it.');
});

test('goes by itself, but not while it holds the focus or the pointer', async () => {
  serve();
  const screen = await open();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const change = screen.getByRole('button', { name: 'Change something' });
  const message = screen.getByRole('region', { name: 'Last change' });
  const later = () => vi.advanceTimersByTimeAsync(SHOWN_FOR);

  await change.click();
  // Not with `expect.element`, which moves a faked clock on at each try.
  const frame = () => new Promise((done) => requestAnimationFrame(done));
  while (!screen.getByRole('button', { name: 'Undo' }).query()) await frame();
  await userEvent.hover(message);
  await later();
  await expect.element(message).toBeInTheDocument();

  await userEvent.unhover(message);
  (screen.getByRole('button', { name: 'Undo' }).element() as HTMLElement).focus();
  await later();
  await expect.element(message).toBeInTheDocument();

  (change.element() as HTMLElement).focus();
  await later();
  await expect.element(message).not.toBeInTheDocument();
});

test('can be closed, and comes again for the next change', async () => {
  serve();
  const screen = await open();
  const change = screen.getByRole('button', { name: 'Change something' });
  await change.click();

  await screen.getByRole('button', { name: 'Close' }).click();
  await expect.element(screen.getByRole('region', { name: 'Last change' })).not.toBeInTheDocument();

  await change.click();
  await expect.element(screen.getByText('Viewing logged.')).toBeVisible();
});

test('one status is in the page from the start, and its words change', async () => {
  serve();
  const screen = await open();
  await expect.element(screen.getByRole('button', { name: 'Change something' })).toBeVisible();
  const status = document.querySelector('[data-saved]');
  expect(status?.getAttribute('role')).toBe('status');

  await screen.getByRole('button', { name: 'Change something' }).click();

  await expect.poll(() => status?.textContent).toBe('Viewing logged.');
  await screen.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => status?.textContent).toBe('Undone');
  expect(status?.isConnected).toBe(true);
});

test('closing the message with the keyboard gives the focus back to where it came from', async () => {
  serve();
  const screen = await open();
  const button = screen.getByRole('button', { name: 'Change something' });
  await button.click();
  const close = screen.getByRole('button', { name: 'Close' });
  await expect.element(close).toBeVisible();

  (close.element() as HTMLElement).focus();
  await userEvent.keyboard('{Enter}');

  await expect.element(close).not.toBeInTheDocument();
  await expect.element(button).toHaveFocus();
});

test('focus that reaches Close as soon as it is drawn still has somewhere to go back to', async () => {
  serve();
  const screen = await open();
  const button = screen.getByRole('button', { name: 'Change something' });
  const close = screen.getByRole('button', { name: 'Close' });
  // Told of it before React has run what it leaves until after the drawing.
  const drawn = new MutationObserver(() => (close.query() as HTMLElement | null)?.focus());
  drawn.observe(document.body, { childList: true, subtree: true });
  await button.click();
  await expect.element(close).toHaveFocus();
  drawn.disconnect();

  await userEvent.keyboard('{Enter}');

  await expect.element(close).not.toBeInTheDocument();
  await expect.element(button).toHaveFocus();
});

test('closing the message puts the focus on the heading when what had it has gone', async () => {
  serve();
  const screen = await open();
  const button = screen.getByRole('button', { name: 'Change something' });
  await button.click();
  const close = screen.getByRole('button', { name: 'Close' });
  await expect.element(close).toBeVisible();
  (close.element() as HTMLElement).focus();
  (button.element() as HTMLElement).style.display = 'none';

  await userEvent.keyboard('{Enter}');

  await expect.element(screen.getByRole('heading', { level: 1, name: 'Stubs' })).toHaveFocus();
});

/** As a title's own page is: its heading is not a child of the page, and it stands beside a list. */
function TitleProbe() {
  const { headingProps } = usePageFrame();
  return (
    <div>
      <h1 {...headingProps}>The Lamp Room</h1>
      <Probe />
      <div style={{ height: 2000 }} />
      <button type="button">Last on the page</button>
      {/* Or closing, which frees the room at the foot, would itself move the page. */}
      <div style={{ height: 2000 }} />
    </div>
  );
}

function ListProbe() {
  return <p>The list</p>;
}

/** A title's page, from which something has been saved. */
async function openTitle(width: number) {
  serve();
  await page.viewport(width, 800);
  const history = createMemoryHistory({ initialEntries: ['/titles/1'] });
  const router = createAppRouter({
    history,
    tabs: [{ path: '/', name: () => 'Stubs', Screen: ListProbe }],
    pages: [
      {
        path: 'titles/$id',
        name: () => 'Title',
        ownHeading: true,
        beside: '/',
        Screen: TitleProbe,
      },
    ],
  });
  const screen = await render(<App router={router} queryClient={createQueryClient()} />);
  // The browser may still be laying the window out at its last width when the page is first drawn.
  if (width === 1200) await expect.element(screen.getByText('The list')).toBeVisible();
  await screen.getByRole('button', { name: 'Change something' }).click();
  await expect.element(screen.getByRole('button', { name: 'Close' })).toBeVisible();
  return screen;
}

const layouts = [
  ['a phone', 430],
  ['a desktop', 1200],
] as const;

test.for(
  layouts.flatMap(([on, width]) => [
    [on, 'Tab', width, false] as const,
    [on, 'Shift and Tab', width, true] as const,
  ]),
)(
  'on %s, after %s to Close, the focus goes back to where it last was',
  async ([, , width, shift]) => {
    const screen = await openTitle(width);
    const last = screen.getByRole('button', { name: 'Last on the page' }).element() as HTMLElement;
    last.focus();
    const close = screen.getByRole('button', { name: 'Close' }).element();
    let before: Element | null = last;
    for (let presses = 0; document.activeElement !== close && presses < 20; presses += 1) {
      const { activeElement } = document;
      if (activeElement && !activeElement.closest('[role="region"]')) {
        if (activeElement !== document.body) before = activeElement;
      }
      await userEvent.tab({ shift });
    }
    expect(document.activeElement).toBe(close);
    const { scrollY } = window;

    await userEvent.keyboard('{Enter}');

    await expect.poll(() => document.activeElement).toBe(before);
    expect(window.scrollY).toBe(scrollY);
  },
);

test.for(layouts)(
  'on %s, with nowhere to go back to, the title takes the focus where the page is',
  async ([, width]) => {
    const screen = await openTitle(width);
    // As one does who pressed with a finger, or came round from the browser's own controls.
    (document.activeElement as HTMLElement | null)?.blur();
    screen.getByRole('button', { name: 'Change something' }).element().style.display = 'none';
    window.scrollTo(0, 1500);
    const { scrollY } = window;
    (screen.getByRole('button', { name: 'Close' }).element() as HTMLElement).focus({
      preventScroll: true,
    });

    await userEvent.keyboard('{Enter}');

    await expect
      .element(screen.getByRole('heading', { level: 1, name: 'The Lamp Room' }))
      .toHaveFocus();
    expect(window.scrollY).toBe(scrollY);
  },
);

test.for([
  ['narrow to wide', 430, 1200],
  ['wide to narrow', 1200, 430],
] as const)(
  'a window that goes from %s keeps the title as it is, and what had focus on it',
  async ([, from, to]) => {
    const screen = await openTitle(from);
    const last = screen.getByRole('button', { name: 'Last on the page' });
    const before = last.element() as HTMLElement;
    before.focus();

    await page.viewport(to, 800);

    const list = screen.getByText('The list');
    if (to === 1200) await expect.element(list).toBeVisible();
    else await expect.element(list).not.toBeVisible();
    expect(last.element()).toBe(before);
    expect(document.activeElement).toBe(before);
  },
);

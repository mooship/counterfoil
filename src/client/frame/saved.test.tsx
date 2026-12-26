import { createMemoryHistory } from '@tanstack/react-router';
import axe from 'axe-core';
import { afterEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { App } from '../app.tsx';
import { Button } from '../components/button.tsx';
import '../design/global.css.ts';
import { done, signedIn } from '../offline/test-setup.ts';
import { createQueryClient } from '../server/queries.ts';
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

function serve(undo: (call: number) => Response | Promise<Response> = () => Response.json(done())) {
  const sent: Sent[] = [];
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    if (path === '/api/sessions') return signedIn();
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
    if (call === 1) return Response.json(done());
    if (call === 2) throw new TypeError('offline');
    return Response.json(done());
  });
  const screen = await open();
  await screen.getByRole('button', { name: 'Change something' }).click();

  await screen.getByRole('button', { name: 'Undo' }).click();
  await expect.element(screen.getByText('Undone on this device, to be sent later.')).toBeVisible();
  // As when the owner comes back to the app.
  dispatchEvent(new Event('focus'));

  await expect.poll(() => sent.length).toBe(3);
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

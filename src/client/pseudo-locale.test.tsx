import { createMemoryHistory } from '@tanstack/react-router';
import { afterEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { App } from './app.tsx';
import { ConsentPage } from './connect/consent-page.tsx';
import './design/global.css.ts';
import { createAppRouter } from './frame/routes.tsx';
import { createQueryClient } from './server/queries.ts';
import { SetupPage } from './sign-in/setup-page.tsx';

/*
 * A language that no one speaks: every message is longer, and in brackets. It shows whether a
 * longer translation fits, and whether any words did not come from the messages.
 */
vi.mock('./paraglide/messages.js', async (importOriginal) => {
  const { m } = await importOriginal<typeof import('./paraglide/messages.js')>();
  const longer = (text: string) => `[${text.replace(/[aeiou]/gi, '$&$&')}]`;
  const pseudo = Object.entries(m as Record<string, (...inputs: unknown[]) => string>).map(
    ([key, message]) => [key, (...inputs: unknown[]) => longer(message(...inputs))],
  );
  return { m: Object.fromEntries(pseudo) };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** What is drawn or read out that no message gave. */
function otherWords(): string[] {
  const found: string[] = [];
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const text = texts.currentNode.textContent?.trim();
    if (text && !text.startsWith('[') && texts.currentNode.parentElement?.checkVisibility()) {
      found.push(text);
    }
  }
  for (const labelled of document.querySelectorAll('[aria-label]')) {
    const label = labelled.getAttribute('aria-label') ?? '';
    if (!label.startsWith('[')) found.push(label);
  }
  return found;
}

async function fits(expectedOthers: string[] = []) {
  await document.fonts.ready;
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(320);
  expect(otherWords()).toEqual(expectedOthers);
}

const items = [
  {
    title: { id: 'one', name: 'Silt', kind: 'series', year: 2019, endYear: 2024 },
    stub: { id: 'two', status: 'watched', rating: 8 },
    lastWatchedOn: null,
  },
];

async function open(address: string, { session = true, library = items } = {}) {
  vi.stubGlobal('fetch', async (path: string) => {
    if (path === '/api/sessions') return new Response(null, { status: session ? 200 : 401 });
    return Response.json({ items: library, next: null });
  });
  const history = createMemoryHistory({ initialEntries: [address] });
  return render(<App router={createAppRouter({ history })} queryClient={createQueryClient()} />);
}

test('longer words fit a small phone on every screen', async () => {
  await page.viewport(320, 640);

  let screen = await open('/');
  await expect.element(screen.getByText('Silt')).toBeVisible();
  // A title, its rating, and nothing else that a message did not give.
  await fits(['Silt', '8']);
  await screen.unmount();

  screen = await open('/', { library: [] });
  await expect.element(screen.getByText(/\/mcp/)).toBeVisible();
  await fits([`${location.origin}/mcp`]);
  await screen.unmount();

  for (const address of ['/up-next', '/add', '/settings', '/nowhere']) {
    screen = await open(address);
    await expect.element(screen.getByRole('heading', { level: 1 })).toBeVisible();
    await expect.element(screen.getByRole('main').getByRole('status').first()).toBeInTheDocument();
    await fits();
    await screen.unmount();
  }

  screen = await open('/', { session: false });
  await expect.element(screen.getByRole('button')).toBeVisible();
  await fits();
});

test('longer words fit a small phone at setup and when an app asks', async () => {
  await page.viewport(320, 640);

  const setup = await render(<SetupPage />);
  await fits();
  await setup.unmount();

  await render(
    <ConsentPage
      consent={{
        kind: 'ask',
        instanceName: 'Stubs',
        clientName: 'Example assistant',
        publishedBy: null,
        redirectHost: 'claude.ai',
        isLocal: true,
        wantsToWrite: true,
        token: 'page-token',
      }}
      query="client_id=x"
      reload={() => {}}
    />,
  );
  await fits(['Example assistant', 'claude.ai']);
});

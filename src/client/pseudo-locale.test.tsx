import { onlineManager } from '@tanstack/react-query';
import { createMemoryHistory } from '@tanstack/react-router';
import { afterEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { App } from './app.tsx';
import { Sheet } from './components/sheet.tsx';
import { ConsentPage } from './connect/consent-page.tsx';
import './design/global.css.ts';
import { createAppRouter } from './frame/routes.tsx';
import { m } from './paraglide/messages.js';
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
    title: {
      id: 'one',
      name: 'Silt',
      originalName: null,
      alternativeNames: [],
      genres: [],
      kind: 'series',
      year: 2019,
      endYear: 2024,
    },
    stub: { id: 'two', status: 'watched', rating: 8, reaction: null, tags: [] },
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

test('longer words fit a small phone when searching and filtering', async () => {
  await page.viewport(320, 640);
  const screen = await open('/');
  await expect.element(screen.getByText('Silt')).toBeVisible();

  await screen.getByRole('button').first().click();
  const sheet = screen.getByRole('dialog');
  await expect.element(sheet).toBeVisible();
  await sheet.getByRole('checkbox').first().click();
  const popup = sheet.element();
  expect(popup.scrollWidth).toBeLessThanOrEqual(popup.clientWidth);
  await userEvent.keyboard('{Escape}');
  await expect.poll(() => screen.getByRole('dialog').elements()).toEqual([]);
  // A chip for what was chosen, and nothing that fits it.
  await expect.poll(() => document.querySelectorAll('article')).toHaveLength(0);
  await fits();

  await screen.getByRole('radio').nth(1).click();
  await screen.getByRole('searchbox').fill('zzz');
  await fits();
});

test('longer words fit a small phone when something is wrong', async () => {
  await page.viewport(320, 640);
  const failure = () => Response.json({ error: { code: 'internal', message: 'No.' } });

  vi.stubGlobal('fetch', async (path: string) =>
    path === '/api/sessions' ? new Response(null, { status: 200 }) : failure(),
  );
  const failed = await render(
    <App
      router={createAppRouter({ history: createMemoryHistory() })}
      queryClient={createQueryClient()}
    />,
  );
  await expect.element(failed.getByRole('alert')).toBeVisible();
  // Its words are chosen by the code, so they too come from the messages.
  await fits();
  await failed.unmount();

  const queryClient = createQueryClient();
  vi.stubGlobal('fetch', async () => Response.json({ items, next: null }));
  const stale = await render(
    <App router={createAppRouter({ history: createMemoryHistory() })} queryClient={queryClient} />,
  );
  await expect.element(stale.getByText('Silt')).toBeVisible();
  vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
  await queryClient.refetchQueries({ queryKey: ['stubs'] });
  await expect.element(stale.getByRole('button')).toBeVisible();
  await fits(['Silt', '8']);
  onlineManager.setOnline(false);
  await expect
    .poll(() => stale.getByRole('button', { name: m.try_again() }).elements())
    .toEqual([]);
  await fits(['Silt', '8']);
  onlineManager.setOnline(true);
  await stale.unmount();

  vi.stubGlobal('fetch', async () => new Response(null, { status: 503 }));
  const unreachable = await render(
    <App
      router={createAppRouter({ history: createMemoryHistory() })}
      queryClient={createQueryClient()}
    />,
  );
  await expect.element(unreachable.getByRole('button')).toBeVisible();
  await fits();
  await unreachable.unmount();

  await render(
    <Sheet open onOpenChange={() => {}} title={m.add_title()} closeLabel={m.try_again()}>
      <p>{m.add_empty()}</p>
    </Sheet>,
  );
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

import { createMemoryHistory } from '@tanstack/react-router';
import axe from 'axe-core';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { App } from '../../app.tsx';
import '../../design/global.css.ts';
import { createAppRouter } from '../../frame/routes.tsx';
import { createQueryClient } from '../../server/queries.ts';

const bytes = new Uint8Array([1]).buffer;
const proof = {
  id: 'AQ',
  rawId: bytes,
  type: 'public-key',
  response: { clientDataJSON: bytes, authenticatorData: bytes, signature: bytes },
  getClientExtensionResults: () => ({}),
} as unknown as Credential;

const usePasskey = () => vi.spyOn(navigator.credentials, 'get').mockResolvedValue(proof);
const cancelPasskey = () =>
  vi
    .spyOn(navigator.credentials, 'get')
    .mockRejectedValueOnce(new DOMException('No.', 'NotAllowedError'));

type Answer = Response | Promise<Response>;

const refuse = (status: number, code: string) =>
  Response.json({ error: { code, message: 'No.' } }, { status });
const lost = () => Promise.reject(new TypeError('Failed to fetch'));
const options = () => Response.json({ options: { challenge: 'AAAA' } });
const noContent = () => new Response(null, { status: 204 });

/** A server with a signed-in owner, which can be told to answer some requests otherwise. */
function serve() {
  const sent: { route: string; body: Record<string, unknown> }[] = [];
  /** The next answers of a route, before it is itself again. */
  const instead: Record<string, (() => Answer)[]> = {};
  let isSignedIn = true;
  const routes: Record<string, () => Answer> = {
    'GET /api/auth/session': () => (isSignedIn ? Response.json({}) : noContent()),
    'GET /api/sessions': () => (isSignedIn ? Response.json({ sessions: [] }) : refuse(401, 'no')),
    'POST /api/delete-everything/options': () =>
      isSignedIn ? options() : refuse(401, 'not_signed_in'),
    'POST /api/delete-everything': () => {
      isSignedIn = false;
      return noContent();
    },
    'POST /api/auth/sign-in/options': options,
    'POST /api/auth/sign-in': () => {
      isSignedIn = true;
      return noContent();
    },
  };
  vi.stubGlobal('fetch', async (address: string, init: RequestInit = {}) => {
    const route = `${init.method ?? 'GET'} ${new URL(address, location.origin).pathname}`;
    sent.push({ route, body: init.body ? JSON.parse(String(init.body)) : {} });
    const answer = instead[route]?.shift()?.() ?? routes[route]?.() ?? Response.json({ items: [] });
    // As the browser does, a request that is given up is no longer waited for.
    return Promise.race([
      answer,
      new Promise<never>((_, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      }),
    ]);
  });
  return {
    sent,
    instead,
    deletions: () => sent.filter(({ route }) => route === 'POST /api/delete-everything'),
    endSession() {
      isSignedIn = false;
    },
  };
}

async function open() {
  const history = createMemoryHistory({ initialEntries: ['/settings/delete'] });
  const router = createAppRouter({ history });
  const screen = await render(<App router={router} queryClient={createQueryClient()} />);
  await expect
    .element(page.getByRole('heading', { level: 1, name: 'Delete everything' }))
    .toBeVisible();
  return { ...screen, history };
}

const button = (name: string) => page.getByRole('button', { name, exact: true });
const alert = (hasText: string) => page.getByRole('alert').filter({ hasText });
const confirm = () => button('Delete everything with a passkey');

async function ask() {
  await button('Delete everything').click();
  await expect.element(page.getByRole('dialog')).toBeVisible();
  await confirm().click();
}

const signInHeading = () => page.getByRole('heading', { level: 1, name: 'Counterfoil' });
const words = () => document.body.textContent ?? '';

beforeEach(async () => {
  await page.viewport(430, 932);
  localStorage.setItem('layout', 'list');
  localStorage.setItem('watched-order', 'name');
  localStorage.setItem('theme', 'dark');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
});

test('it says what goes, what stays and what is kept elsewhere before it offers to do it', async () => {
  const { sent } = serve();
  await open();
  await expect.element(button('Delete everything')).toBeVisible();

  const text = page.getByRole('main').element().textContent ?? '';
  const order = [
    'What goes',
    'What stays',
    'Your passkeys',
    'at least 7 days',
    'later weekly backup run',
    'point-in-time recovery',
    'up to 7 days on its free plan',
    'up to 30 days on a paid one',
    'cannot be undone',
    'very large library',
    'until midnight UTC',
    'export everything first',
  ].map((part) => text.indexOf(part));
  expect(order).not.toContain(-1);
  expect(order).toEqual(order.toSorted((a, b) => a - b));
  const link = page.getByRole('link', { name: 'Export your library' }).element();
  expect(link.getAttribute('href')).toBe('/settings/export');
  expect(
    link.compareDocumentPosition(button('Delete everything').element()) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(sent.filter(({ route }) => route.includes('delete'))).toEqual([]);
  expect((await axe.run(document.body)).violations).toEqual([]);
});

test('after a yes and a passkey all of it goes, and the sign-in page says so once', async () => {
  const { deletions, endSession } = serve();
  const passkey = usePasskey();
  const { history } = await open();
  const tabs = new BroadcastChannel('counterfoil-session');
  const told = new Promise<string>((resolve) => {
    tabs.onmessage = ({ data }) => resolve(data);
  });

  await button('Delete everything').click();
  await expect.element(page.getByRole('dialog')).toBeVisible();
  expect(passkey).not.toHaveBeenCalled();
  await confirm().click();

  await expect.element(signInHeading()).toHaveFocus();
  await expect.element(signInHeading()).toHaveAccessibleDescription('Everything was deleted.');
  expect(deletions()).toHaveLength(1);
  expect(deletions()[0]?.body).toEqual({ proof: expect.any(Object) });
  expect(localStorage).toHaveLength(0);
  expect(await told).toBe('signed-out');
  expect(history.location.pathname).toBe('/');
  tabs.close();

  await button('Sign in').click();
  await expect.element(page.getByRole('navigation')).toBeVisible();
  expect(page.getByRole('dialog').elements()).toEqual([]);
  // The entry of the sheet was replaced, so that going back does not open it again.
  history.back();
  await expect
    .element(page.getByRole('heading', { level: 1, name: 'Delete everything' }))
    .toBeVisible();
  expect(history.location.state).not.toHaveProperty('sheet');
  expect(page.getByRole('dialog').elements()).toEqual([]);
  // Said once, and not when the next session ends.
  endSession();
  window.dispatchEvent(new Event('focus'));
  await expect.element(button('Sign in')).toBeVisible();
  expect(words()).not.toContain('Everything was deleted');
});

test('it says that it is at it while it waits', async () => {
  const { instead } = serve();
  usePasskey();
  instead['POST /api/delete-everything'] = [() => new Promise<Response>(() => {})];
  await open();

  await ask();

  await expect.element(page.getByRole('status').filter({ hasText: 'Deleting' })).toBeVisible();
});

test('a passkey prompt that is cancelled deletes nothing, and says so', async () => {
  const { deletions } = serve();
  cancelPasskey();
  await open();

  await ask();

  await expect.element(alert('No passkey was used, so nothing was deleted.')).toBeVisible();
  expect(deletions()).toEqual([]);
  expect(localStorage.getItem('layout')).toBe('list');
});

test.for([
  ['offline', 'POST /api/delete-everything/options', lost, 'could not be reached'],
  [
    'refused',
    'POST /api/delete-everything',
    () => refuse(403, 'passkey_refused'),
    'passkey was not accepted',
  ],
] as const)('%s, it says that nothing was deleted, and why', async ([, route, answer, why]) => {
  const { instead } = serve();
  usePasskey();
  instead[route] = [answer];
  await open();

  await ask();

  await expect.element(alert('Nothing was deleted.')).toBeVisible();
  await expect.element(alert(why)).toBeVisible();
  expect(localStorage.getItem('layout')).toBe('list');
});

test.for([
  ['is lost', lost],
  ['is a failure of the server', () => refuse(500, 'internal')],
  ['is not from the server', () => new Response('<h1>Bad gateway</h1>', { status: 400 })],
] as const)('an answer that %s does not say that nothing was deleted', async ([, answer]) => {
  const { instead } = serve();
  usePasskey();
  instead['POST /api/delete-everything'] = [answer];
  await open();

  await ask();

  await expect.element(alert('not known whether everything was deleted')).toBeVisible();
  expect(words()).not.toContain('Nothing was deleted');

  // Nor does a later try that cannot reach the server.
  instead['POST /api/delete-everything/options'] = [lost];
  await confirm().click();
  await expect.element(alert('not known whether everything was deleted')).toBeVisible();
});

test('a second try that meets an ended session claims no failure, and clears the browser', async () => {
  const { instead, endSession } = serve();
  usePasskey();
  instead['POST /api/delete-everything'] = [
    () => {
      endSession();
      return lost();
    },
  ];
  await open();
  await ask();
  await expect.element(alert('not known whether')).toBeVisible();

  await confirm().click();

  await expect.element(signInHeading()).toHaveFocus();
  await expect
    .element(signInHeading())
    .toHaveAccessibleDescription(
      'You are signed out, so everything may have been deleted. Sign in to see.',
    );
  expect(localStorage).toHaveLength(0);
  expect(words()).not.toContain('Nothing was deleted');
});

test('a second try that finds the session still open can be cancelled or done', async () => {
  const { instead } = serve();
  const passkey = usePasskey();
  instead['POST /api/delete-everything'] = [lost];
  await open();
  await ask();
  await expect.element(alert('not known whether')).toBeVisible();

  passkey.mockRejectedValueOnce(new DOMException('No.', 'NotAllowedError'));
  await confirm().click();
  await expect.element(alert('No passkey was used, so nothing was deleted.')).toBeVisible();

  await confirm().click();
  await expect.element(signInHeading()).toHaveAccessibleDescription('Everything was deleted.');
});

/** A promise that the test settles when it wants to. */
function held<Value>() {
  let release!: (value: Value) => void;
  const answer = new Promise<Value>((resolve) => {
    release = resolve;
  });
  return { answer, release };
}

const close = async () => {
  await button('Close').click();
  await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
};
/** Lets everything that would follow an answer happen, as there is nothing to wait for. */
const settle = () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));

test.for([
  ['the sheet is closed', close],
  [
    'the screen is left',
    async (history: ReturnType<typeof createMemoryHistory>) => {
      history.push('/settings');
      await expect.element(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    },
  ],
] as const)('if %s before the passkey is asked for, it is not asked for', async ([, leave]) => {
  const { instead, deletions } = serve();
  const passkey = usePasskey();
  const slow = held<Response>();
  instead['POST /api/delete-everything/options'] = [() => slow.answer];
  const { history } = await open();
  await ask();

  await leave(history);
  slow.release(options());
  await settle();

  expect(passkey).not.toHaveBeenCalled();
  expect(deletions()).toEqual([]);
});

test('closing the sheet takes the passkey prompt away', async () => {
  const { deletions } = serve();
  let prompt: AbortSignal | null | undefined;
  vi.spyOn(navigator.credentials, 'get').mockImplementation((asked) => {
    prompt = asked?.signal;
    return new Promise((_, reject) => {
      prompt?.addEventListener('abort', () => reject(prompt?.reason));
    });
  });
  await open();
  await ask();
  await expect.poll(() => prompt).toBeDefined();

  await close();

  expect(prompt?.aborted).toBe(true);
  expect(deletions()).toEqual([]);
});

test('a passkey used after the sheet was closed deletes nothing', async () => {
  const { deletions } = serve();
  const used = held<Credential>();
  // A device that goes on although it was told to stop.
  const passkey = vi.spyOn(navigator.credentials, 'get').mockReturnValue(used.answer);
  await open();
  await ask();
  await expect.poll(() => passkey.mock.calls.length).toBe(1);

  await close();
  used.release(proof);
  await settle();

  expect(deletions()).toEqual([]);
});

test('once it is sent, the sheet says that closing will not stop it, and it does not', async () => {
  const { instead } = serve();
  usePasskey();
  const slow = held<Response>();
  instead['POST /api/delete-everything'] = [() => slow.answer];
  await open();
  await ask();
  await expect
    .element(page.getByRole('status').filter({ hasText: 'Closing this will not stop it.' }))
    .toBeVisible();

  await close();
  slow.release(noContent());

  await expect.element(signInHeading()).toHaveAccessibleDescription('Everything was deleted.');
});

test('opened again, the sheet starts afresh', async () => {
  const { instead } = serve();
  usePasskey();
  instead['POST /api/delete-everything/options'] = [lost, () => new Promise<Response>(() => {})];
  await open();
  await ask();
  await expect.element(alert('Nothing was deleted.')).toBeVisible();

  await close();
  await button('Delete everything').click();
  await expect.element(page.getByRole('dialog')).toBeVisible();
  expect(words()).not.toContain('Nothing was deleted.');

  // Nor is it still at a try that was given up.
  await confirm().click();
  await close();
  await button('Delete everything').click();
  await expect.element(confirm()).toBeEnabled();
  await expect.element(confirm()).not.toHaveAttribute('aria-disabled', 'true');
  expect(words()).not.toContain('Nothing was deleted.');
});

test.for([
  ['the server fails', () => refuse(500, 'internal'), 'not known whether'],
  ['the answer is lost', lost, 'not known whether'],
  ['it is refused', () => refuse(403, 'passkey_refused'), 'Nothing was deleted.'],
] as const)('if %s after the sheet was closed, the screen says so', async ([, answer, said]) => {
  const { instead } = serve();
  usePasskey();
  const slow = held<() => Answer>();
  instead['POST /api/delete-everything'] = [() => slow.answer.then((then) => then())];
  await open();
  await ask();
  await expect.element(page.getByRole('status').filter({ hasText: 'Closing' })).toBeVisible();
  await close();

  slow.release(answer);

  await expect.element(alert(said)).toBeVisible();
  // Where it can be seen, and not under the tabs that lie over the foot of the page.
  const tabs = page.getByRole('navigation').element();
  await expect
    .poll(() => alert(said).element().getBoundingClientRect().bottom)
    .toBeLessThanOrEqual(tabs.getBoundingClientRect().top);
});

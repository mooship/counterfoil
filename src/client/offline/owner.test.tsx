import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup } from 'vitest-browser-react';
import { amend, readAll } from './device.ts';
import { forgetDevice, HELD, type Held } from './queue.ts';
import {
  button,
  entry,
  hearFromTab,
  hearSignOut,
  held,
  left,
  open,
  owner,
  queued,
  refusal,
  reset,
  returnToApp,
  type Screen,
  serve,
  viewing,
  visit,
} from './test-setup.ts';

/* Whose what is on the device is, who may see it, and what is left of it after signing out. */

beforeEach(() => page.viewport(430, 900));
afterEach(async () => {
  await reset();
  localStorage.clear();
});

const shows = (screen: Screen, text: string | RegExp) =>
  expect.element(screen.getByText(text)).toBeVisible();
const other = { passkey: 'other', passkeys: ['other'], entries: [entry(9, 'Silt')] };
const alter = (change: (held: Held) => Held) =>
  amend<Held>('changes', HELD, (all) => change(all ?? { owner: null, queue: [], made: [] }));

/** Signs in without a passkey being asked for, as whoever the server then says it is. */
async function signIn(server: ReturnType<typeof serve>, screen: Screen, as: string) {
  const bytes = new Uint8Array([1]).buffer;
  vi.spyOn(navigator.credentials, 'get').mockImplementation(async () => {
    server.passkey = as;
    return {
      ...{ id: 'AQ', rawId: bytes, type: 'public-key', getClientExtensionResults: () => ({}) },
      response: { clientDataJSON: bytes, authenticatorData: bytes, signature: bytes },
    } as unknown as Credential;
  });
  await button(screen, 'Sign in').click();
}

describe('a change goes to nobody but its owner', () => {
  test('not where the app was closed as soon as the other sign-in was noted', async () => {
    const server = serve();
    await visit();
    await left('log', viewing);
    Object.assign(server, other);
    await alter((all) => ({
      ...all,
      owner: { ...all.owner, library: 'other', passkeyId: 'other' } as Held['owner'],
    }));

    const { screen } = await open();
    await shows(screen, 'Silt');
    await shows(screen, '1 change needs you.');
    returnToApp();
    await screen.getByRole('link', { name: 'See what waits' }).click();

    await shows(screen, /if another library was used here/);
    expect(button(screen, /^Change the viewing/).elements()).toEqual([]);
    expect(button(screen, 'Send again').elements()).toEqual([]);
    expect(server.sent).toEqual([]);
  });

  test('not where nobody is known to own it', async () => {
    const server = serve(other);
    await left('log', viewing, { library: '' });

    const { screen } = await open();

    await shows(screen, '1 change needs you.');
    expect(server.sent).toEqual([]);
  });

  test('not where its passkey was removed, which is not called another library', async () => {
    const server = serve();
    await visit();
    await left('log', viewing);
    Object.assign(server, { passkey: 'laptop', passkeys: ['laptop'] });

    const { screen } = await open('/waiting');

    await shows(screen, /cannot tell whether this was made for the library you are signed in to/);
    await shows(screen, /passkey you used then has been removed/);
    expect(button(screen, /^Remove/).elements()).toHaveLength(1);
    expect(server.sent).toEqual([]);
  });

  test('not to another library that a newer build finds it in', async () => {
    const server = serve();
    await visit();
    await left('log', viewing, { form: 2 });
    Object.assign(server, other);
    const { screen } = await open();
    await shows(screen, 'Silt');
    await cleanup();

    // As the newer build would read it, which knows the form.
    await alter((all) => ({ ...all, queue: all.queue.map((each) => ({ ...each, form: 1 })) }));
    const next = await open();

    await shows(next.screen, '1 change needs you.');
    expect(server.sent).toEqual([]);
  });

  test('not from this tab, once another has noted a sign-in to something else', async () => {
    const server = serve();
    const { screen } = await open();
    await shows(screen, 'The Lamp Room');
    await left('log', viewing);
    await alter((all) => ({
      ...all,
      owner: { ...all.owner, library: 'other', passkeyId: 'other' } as Held['owner'],
    }));
    Object.assign(server, other);

    returnToApp();

    await shows(screen, 'Silt');
    await expect.element(screen.getByText('The Lamp Room')).not.toBeInTheDocument();
    expect(server.sent).toEqual([]);
  });
});

describe('signing in after a session has ended', () => {
  async function endedVisit(server: ReturnType<typeof serve>) {
    await visit();
    server.passkey = null;
    const { screen } = await open();
    await expect.element(button(screen, 'Sign in')).toBeVisible();
    await expect.poll(async () => (await owner())?.hasEnded).toBe(true);
    return screen;
  }

  test('to another library shows nothing of the first, however long the check takes', async () => {
    const server = serve();
    const screen = await endedVisit(server);
    const answer = globalThis.fetch;
    const checked = Promise.withResolvers<void>();
    vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
      if (path.startsWith('/api/auth')) {
        const isAsking = path.endsWith('options');
        return isAsking
          ? Response.json({ options: { challenge: 'AAAA' } })
          : new Response(null, { status: 204 });
      }
      if (path === '/api/passkeys') await checked.promise;
      return answer(path, init);
    });
    Object.assign(server, { ...other, passkey: null });

    await signIn(server, screen, 'other');
    await expect.poll(() => server.passkey).toBe('other');
    await expect.element(screen.getByText('The Lamp Room')).not.toBeVisible();
    expect(button(screen, 'Sign in').elements()).toHaveLength(1);
    checked.resolve();

    await shows(screen, 'Silt');
    expect(screen.getByText('The Lamp Room').elements()).toEqual([]);
    await expect
      .poll(async () => JSON.stringify(await readAll('library')))
      .not.toContain('The Lamp Room');
  });

  test('shows the library at once the next time, as before', async () => {
    const server = serve();
    const screen = await endedVisit(server);
    const answer = globalThis.fetch;
    vi.stubGlobal('fetch', async (path: string, init?: RequestInit) =>
      path === '/api/auth/sign-in/options'
        ? Response.json({ options: { challenge: 'AAAA' } })
        : path === '/api/auth/sign-in'
          ? new Response(null, { status: 204 })
          : answer(path, init),
    );
    await signIn(server, screen, 'phone');
    await shows(screen, 'The Lamp Room');
    expect((await owner())?.hasEnded).toBe(false);
    await cleanup();
    server.isDown = true;

    const next = await open();

    await shows(next.screen, 'The Lamp Room');
  });
});

describe('a sign-in that must have run out by now', () => {
  const past = new Date(Date.now() - 1000).toISOString();

  test('opens nothing without a connection', async () => {
    const server = serve({ expiresAt: past });
    await visit();
    server.isDown = true;

    const { screen } = await open();

    await expect.element(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
    expect(screen.getByText('The Lamp Room').elements()).toEqual([]);
  });

  test('stays so if the clock is put back afterwards', async () => {
    const server = serve();
    await visit();
    const now = Date.now();
    server.isDown = true;
    vi.useFakeTimers({ toFake: ['Date'], now: now + 31 * 24 * 60 * 60 * 1000 });
    const first = await open();
    await expect.element(button(first.screen, 'Try again')).toBeVisible();
    await cleanup();
    vi.setSystemTime(now);

    const { screen } = await open();

    await expect.element(button(screen, 'Try again')).toBeVisible();
    expect(screen.getByText('The Lamp Room').elements()).toEqual([]);
    // The server has the last word on it.
    server.isDown = false;
    await button(screen, 'Try again').click();
    await shows(screen, 'The Lamp Room');
    expect((await owner())?.hasEnded).toBe(false);
  });

  test('hides what is open on return, and keeps what waits', async () => {
    const server = serve({ expiresAt: past });
    const { screen } = await open();
    await shows(screen, 'The Lamp Room');
    await left('log', viewing);
    server.isDown = true;

    returnToApp();

    await expect.element(button(screen, 'Sign in')).toBeVisible();
    await expect.element(screen.getByText('The Lamp Room')).not.toBeVisible();
    expect(await queued()).toHaveLength(1);
  });
});

test('a sign-in that runs out while the app is open hides the library, without a return to it', async () => {
  const day = 24 * 60 * 60 * 1000;
  const now = Date.now();
  const server = serve({ expiresAt: new Date(now + day).toISOString() });
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now });
  const { screen } = await open();
  await shows(screen, 'The Lamp Room');
  await expect.poll(() => owner()).toBeTruthy();
  server.isDown = true;
  await vi.advanceTimersByTimeAsync(60_000);
  await shows(screen, 'The Lamp Room');

  vi.setSystemTime(now + 2 * day);
  await vi.advanceTimersByTimeAsync(60_000);

  await expect.element(button(screen, 'Sign in')).toBeVisible();
  await expect.element(screen.getByText('The Lamp Room')).not.toBeVisible();
  await expect.poll(async () => (await owner())?.hasEnded).toBe(true);
});

describe('after signing out', () => {
  test('an answer that was still on its way puts nobody back', async () => {
    const server = serve();
    const answer = globalThis.fetch;
    const answered = Promise.withResolvers<void>();
    const asked = vi.fn();
    vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
      const response = await answer(path, init);
      if (path === '/api/sessions') {
        asked();
        await answered.promise;
      }
      return response;
    });
    const { screen, queryClient } = await open();
    await expect.poll(() => asked).toHaveBeenCalled();
    server.passkey = null;
    hearSignOut('here');
    await expect.element(button(screen, 'Sign in')).toBeVisible();
    await expect.poll(() => localStorage.length).toBe(0);

    answered.resolve();

    await expect.poll(() => queryClient.isFetching()).toBe(0);
    expect(await owner()).toBeFalsy();
    // Signed out, and not a session that ended by itself, behind which something is still held.
    expect(button(screen, 'Clear this device').elements()).toEqual([]);
    await shows(screen, 'Sign in with your passkey to open your library.');
  });

  test('a message of an earlier sign-in clears nothing of this one', async () => {
    serve({ write: () => refusal('internal', 500) });
    const { screen } = await open();
    await shows(screen, 'The Lamp Room');
    await left('log', viewing);
    hearFromTab();
    await shows(screen, '1 change is waiting to be sent.');

    const asked = vi.spyOn(globalThis, 'fetch');

    hearSignOut('an earlier one');

    // It is asked who is signed in now, once it is known that this is not about them.
    await expect.poll(() => asked.mock.calls.map(([path]) => path)).toContain('/api/sessions');
    await shows(screen, 'The Lamp Room');
    expect(await queued()).toHaveLength(1);
  });

  test('a page that still knew an earlier sign-in clears nothing of this one', async () => {
    serve();
    await visit();
    await left('log', viewing);

    await forgetDevice('an earlier one');
    expect(await queued()).toHaveLength(1);
    await forgetDevice('here');

    expect(await held()).toBeUndefined();
  });

  test('what the browser would not clear is said, and can be cleared again', async () => {
    serve();
    await visit();
    const { screen } = await open('/settings');
    await expect.element(button(screen, 'Sign out')).toBeVisible();
    // Twice, for as many shelves, of which the first already calls it off.
    const aborted = new WeakSet<IDBTransaction>();
    const clear = vi.spyOn(IDBObjectStore.prototype, 'clear').mockImplementation(function (
      this: IDBObjectStore,
    ) {
      const { transaction } = this;
      if (!aborted.has(transaction)) queueMicrotask(() => transaction.abort());
      aborted.add(transaction);
      return {} as IDBRequest;
    });
    const remove = vi.spyOn(indexedDB, 'deleteDatabase').mockImplementation(() => {
      throw new DOMException('No.', 'UnknownError');
    });

    await button(screen, 'Sign out').click();

    await shows(screen, /did not clear its copy of your library/);
    expect((await readAll('library')).length).toBeGreaterThan(0);
    clear.mockRestore();
    remove.mockRestore();
    await button(screen, 'Try again').click();
    await expect.element(button(screen, 'Try again')).not.toBeInTheDocument();
    expect(await readAll('library')).toEqual([]);
    expect(await held()).toBeUndefined();
  });

  test('the app that was closed before all was cleared finishes that, and shows nothing', async () => {
    const server = serve();
    await visit();
    localStorage.setItem('counterfoil-leaving', 'yes');
    server.passkey = null;

    const { screen } = await open();

    await expect.element(button(screen, 'Sign in')).toBeVisible();
    await expect.poll(() => readAll('library')).toEqual([]);
    expect(localStorage).toHaveLength(0);
  });

  test('that did not reach the server leaves the library where it is', async () => {
    const server = serve();
    await visit();
    const { screen, queryClient } = await open('/settings');
    await expect.element(button(screen, 'Sign out')).toBeVisible();
    // Or what the page still asks for would say that it could not be reached either.
    await expect.poll(() => queryClient.getQueryData(['preferences'])).toBeTruthy();
    await expect.poll(() => queryClient.isFetching()).toBe(0);
    server.isDown = true;

    await button(screen, 'Sign out').click();

    await expect.element(screen.getByRole('alert').filter({ hasText: /reached/ })).toBeVisible();
    expect(localStorage.getItem('counterfoil-leaving')).toBeNull();
    expect((await readAll('library')).length).toBeGreaterThan(0);
  });
});

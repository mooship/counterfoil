import { createMemoryHistory } from '@tanstack/react-router';
import axe from 'axe-core';
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { App } from '../app.tsx';
import '../design/global.css.ts';
import { createAppRouter } from '../frame/routes.tsx';
import { signedIn } from '../offline/test-setup.ts';
import { createQueryClient } from '../server/queries.ts';
import { register, start } from './register.ts';

vi.mock('./register.ts', { spy: true });

/** A worker of a browser, as much of one as registering and updating look at. */
function fakeWorker() {
  return Object.assign(new EventTarget(), { state: 'installing', postMessage: vi.fn() });
}

function fakeContainer({ waiting = false, active = true } = {}) {
  const registration = Object.assign(new EventTarget(), {
    active: active ? fakeWorker() : null,
    waiting: waiting ? fakeWorker() : null,
    installing: null as ReturnType<typeof fakeWorker> | null,
    update: vi.fn(async () => {}),
  });
  const container = Object.assign(new EventTarget(), {
    register: vi.fn(async (_address: unknown) => registration),
  });
  return {
    registration,
    container,
    as: container as unknown as ServiceWorkerContainer,
    /** What the browser does while the app is open and a new version arrives. */
    arrive() {
      const worker = fakeWorker();
      registration.installing = worker;
      registration.dispatchEvent(new Event('updatefound'));
      worker.state = 'installed';
      registration.installing = null;
      registration.waiting = worker;
      worker.dispatchEvent(new Event('statechange'));
    },
    takeOver() {
      container.dispatchEvent(new Event('controllerchange'));
    },
  };
}

const notice = () => page.getByText('Update ready');
const update = () => page.getByRole('button', { name: 'Update', exact: true });

function Library() {
  return <p>The library</p>;
}

async function openApp() {
  vi.stubGlobal('fetch', async () => signedIn());
  const screen = await render(
    <App
      router={createAppRouter({
        history: createMemoryHistory(),
        tabs: [{ path: '/', name: () => 'Stubs', Screen: Library }],
      })}
      queryClient={createQueryClient()}
    />,
  );
  await expect.element(page.getByText('The library')).toBeVisible();
  return screen;
}

/** A field of some form, typed into as an owner does. */
async function typeInto(element: 'input' | 'textarea', words: string) {
  const field = document.body.appendChild(document.createElement(element));
  field.setAttribute('aria-label', 'Reaction');
  await page.getByRole('textbox', { name: 'Reaction' }).fill(words);
  return field;
}

beforeEach(async () => {
  await page.viewport(430, 932);
});

afterEach(async () => {
  // Drops the offer of the test before, which would otherwise be put into the next app.
  await register(fakeContainer().as);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const field of document.querySelectorAll('body > input, body > textarea')) field.remove();
});

function Broken(): never {
  throw new Error('an answer of another shape');
}

/** Keeps a task always waiting, so that the browser never counts itself as idle. */
function keepBusy() {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => {
    const end = performance.now() + 5;
    while (performance.now() < end);
    port2.postMessage(null);
  };
  port2.postMessage(null);
  onTestFinished(() => port1.close());
}

test('offers the update on a page that is never idle', async () => {
  vi.stubEnv('PROD', true);
  vi.mocked(start).mockImplementation(() => {
    register(fakeContainer({ waiting: true }).as);
  });
  keepBusy();

  await openApp();

  await expect.element(notice(), { timeout: 6000 }).toBeVisible();
});

// The case in which a new version matters most, as it may be what puts the screen right.
test('a first screen that throws still offers the update', async () => {
  vi.stubEnv('PROD', true);
  vi.stubGlobal('fetch', async () => signedIn());
  // React reports what an error boundary catches.
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.mocked(start).mockImplementation(() => {
    register(fakeContainer({ waiting: true }).as);
  });

  await render(
    <App
      router={createAppRouter({
        history: createMemoryHistory(),
        tabs: [{ path: '/', name: () => 'Stubs', Screen: Broken }],
      })}
      queryClient={createQueryClient()}
    />,
  );

  await expect.element(page.getByRole('button', { name: 'Reload the page' })).toBeVisible();
  await expect.element(notice()).toBeVisible();
});

test('registers the worker at its one address, through Trusted Types', async () => {
  const worker = fakeContainer();

  await register(worker.as);

  const [address] = worker.container.register.mock.calls[0] ?? [];
  expect(String(address)).toBe('/sw.js');
  // Not a plain string, which the content policy would refuse.
  expect(Object.prototype.toString.call(address)).toBe('[object TrustedScriptURL]');
});

test('says nothing while there is no new version', async () => {
  await openApp();

  await register(fakeContainer().as);

  await expect.element(notice()).not.toBeInTheDocument();
});

test('the first install is not an update', async () => {
  await openApp();

  await register(fakeContainer({ waiting: true, active: false }).as);

  await expect.element(notice()).not.toBeInTheDocument();
});

test('says that a version which was waiting is ready', async () => {
  const screen = await openApp();

  await register(fakeContainer({ waiting: true }).as);

  await expect.element(notice()).toBeVisible();
  await expect.element(update()).toBeVisible();
  expect((await axe.run(screen.container)).violations).toEqual([]);
});

test('stays inside the bar of tabs, with no gap above the bar on a phone', async () => {
  await openApp();
  await register(fakeContainer({ waiting: true }).as);
  await expect.element(notice()).toBeVisible();
  const top = (element: Element | null | undefined) => element?.getBoundingClientRect().top ?? 0;
  const box = notice().element().parentElement;

  expect(top(box) - top(box?.closest('nav'))).toBeGreaterThan(0);
});

test('keeps what has focus clear of the taller bar', async () => {
  await openApp();
  const heading = () => page.getByRole('heading', { name: 'Stubs' }).element();
  const margin = () => Number.parseFloat(getComputedStyle(heading()).scrollMarginBottom);
  const before = margin();

  await register(fakeContainer({ waiting: true }).as);
  await expect.element(notice()).toBeVisible();

  // The bar is measured once it has been laid out anew.
  await expect
    .poll(margin)
    .toBeGreaterThanOrEqual(before + notice().element().getBoundingClientRect().height);
});

test('says when a version arrives while the app is open', async () => {
  await openApp();
  const worker = fakeContainer();
  await register(worker.as);

  worker.arrive();

  await expect.element(notice()).toBeVisible();
});

test('says when a version that was already on its way has arrived', async () => {
  await openApp();
  const worker = fakeContainer();
  const next = fakeWorker();
  worker.registration.installing = next;
  await register(worker.as);

  next.state = 'installed';
  worker.registration.installing = null;
  worker.registration.waiting = next;
  next.dispatchEvent(new Event('statechange'));

  await expect.element(notice()).toBeVisible();
});

test('still says so after signing out and in, which draws the frame anew', async () => {
  const first = await openApp();
  await register(fakeContainer({ waiting: true }).as);
  await expect.element(notice()).toBeVisible();

  await first.unmount();
  await expect.element(notice()).not.toBeInTheDocument();
  await openApp();

  await expect.element(notice()).toBeVisible();
});

test('waits for a sheet to close, behind which it would not be announced', async () => {
  await openApp();
  const sheet = document.body.appendChild(document.createElement('div'));
  sheet.setAttribute('role', 'dialog');
  await register(fakeContainer({ waiting: true }).as);
  await expect.element(notice()).not.toBeInTheDocument();

  sheet.remove();

  await expect.element(notice()).toBeVisible();
});

test('reloads only once the update is accepted, and the new worker has taken over', async () => {
  await openApp();
  const worker = fakeContainer({ waiting: true });
  const reload = vi.fn();
  await register(worker.as, reload);

  worker.takeOver();
  expect(reload).not.toHaveBeenCalled();

  await update().click();
  expect(worker.registration.waiting?.postMessage).toHaveBeenCalledWith('update');
  expect(reload).not.toHaveBeenCalled();
  worker.takeOver();

  expect(reload).toHaveBeenCalledTimes(1);
});

test('reloads at once when another tab has already let the new worker in', async () => {
  await openApp();
  const worker = fakeContainer({ waiting: true });
  const reload = vi.fn();
  await register(worker.as, reload);

  worker.registration.waiting = null;
  await update().click();

  expect(reload).toHaveBeenCalledTimes(1);
});

const warning = 'Reloading will lose what you have not saved.';

test.for(['input', 'textarea'] as const)(
  'warns before unsaved words in an %s are lost',
  async (element) => {
    await openApp();
    const worker = fakeContainer({ waiting: true });
    await register(worker.as);
    await typeInto(element, 'Slow, and worth it');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);

    await update().click();

    expect(confirm).toHaveBeenCalledWith(warning);
    expect(worker.registration.waiting?.postMessage).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    await update().click();
    expect(worker.registration.waiting?.postMessage).toHaveBeenCalledWith('update');
  },
);

test.for([
  ['a field that is empty again', 'textbox'],
  ['a search, which is not meant to be kept', 'searchbox'],
] as const)('does not warn about %s', async ([, role]) => {
  await openApp();
  const worker = fakeContainer({ waiting: true });
  await register(worker.as);
  const field = document.body.appendChild(document.createElement('input'));
  field.type = role === 'searchbox' ? 'search' : 'text';
  field.setAttribute('aria-label', 'Words');
  await page.getByRole(role).fill('silt');
  if (role === 'textbox') await page.getByRole(role).fill('');
  const confirm = vi.spyOn(window, 'confirm');

  await update().click();

  expect(confirm).not.toHaveBeenCalled();
  expect(worker.registration.waiting?.postMessage).toHaveBeenCalledWith('update');
});

test('looks for a new version when the app is come back to', async () => {
  const worker = fakeContainer();
  await register(worker.as);

  document.dispatchEvent(new Event('visibilitychange'));

  expect(worker.registration.update).toHaveBeenCalled();
});

test('does without a worker where one cannot be had', async () => {
  const worker = fakeContainer();
  worker.container.register.mockRejectedValue(new Error('not allowed'));

  await expect(register(worker.as)).resolves.toBeUndefined();
});

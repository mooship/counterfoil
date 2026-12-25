/*
 * The service worker on its own, with as much of a browser as it touches, for what a real one
 * cannot be made to do on cue: two builds installing and activating over each other.
 */
import { readFileSync } from 'node:fs';
import { expect, test, vi } from 'vitest';

const source = readFileSync('src/client/pwa/service-worker.js', 'utf8');
const assets = ['/theme.js', '/assets/app.js'];

/** The caches of one origin, which every version of its worker shares. */
function fakeCaches() {
  const all = new Map<string, Map<string, Response>>();
  const open = async (name: string) => {
    const kept = all.get(name) ?? new Map<string, Response>();
    all.set(name, kept);
    return {
      put: async (path: string, response: Response) => void kept.set(path, response),
      match: async (path: string) => kept.get(path),
    };
  };
  return {
    all,
    open,
    has: async (name: string) => all.has(name),
    keys: async () => [...all.keys()],
    delete: async (name: string) => all.delete(name),
    match: async () => undefined,
  };
}

/** One version of the worker, as the browser would run it. */
function workerOf(version: string, caches: ReturnType<typeof fakeCaches>) {
  const listeners = new Map<string, (event: unknown) => void>();
  const registration: { installing: object | null; waiting: object | null } = {
    installing: null,
    waiting: null,
  };
  const windows: object[] = [{}];
  const server = { gone: new Set<string>() };
  const skipWaiting = vi.fn();
  const fetch = async (path: string) => {
    const isPage = path === '/' || server.gone.has(path);
    return new Response(isPage ? '<html></html>' : 'code', {
      headers: { 'Content-Type': isPage ? 'text/html' : 'text/javascript' },
    });
  };
  new Function(
    'addEventListener',
    'caches',
    'clients',
    'registration',
    'fetch',
    'skipWaiting',
    'location',
    `const VERSION = '${version}';
     const PRECACHE = ${JSON.stringify(['/', ...assets])};
     const SCREENS = /^\\/$/;
     ${source}`,
  )(
    (type: string, listener: (event: unknown) => void) => listeners.set(type, listener),
    caches,
    { claim: async () => {}, matchAll: async () => windows },
    registration,
    fetch,
    skipWaiting,
    { origin: 'http://localhost' },
  );
  const run = async (type: 'install' | 'activate') => {
    let done: Promise<unknown> | undefined;
    listeners.get(type)?.({
      waitUntil: (promise: Promise<unknown>) => {
        done = promise;
      },
    });
    await done;
  };
  return {
    install: () => run('install'),
    activate: () => run('activate'),
    registration,
    windows,
    server,
    skipWaiting,
    post: (message: { data: unknown; origin: string }) => listeners.get('message')?.(message),
  };
}

const whole = ['/', ...assets].toSorted();
const kept = (caches: ReturnType<typeof fakeCaches>) =>
  Object.fromEntries([...caches.all].map(([name, files]) => [name, [...files.keys()].toSorted()]));

test('a build whose files cannot all be had leaves the old one whole, and nothing of its own', async () => {
  const caches = fakeCaches();
  await workerOf('a', caches).install();
  const next = workerOf('b', caches);
  next.server.gone.add('/assets/app.js');

  await expect(next.install()).rejects.toThrow('could not be kept');

  expect(kept(caches)).toEqual({ 'shell-a': whole });
});

test('a failed install of the build in use, as after a rollback, leaves its files', async () => {
  const caches = fakeCaches();
  await workerOf('a', caches).install();
  // B waits, and the deployment goes back to A.
  await workerOf('b', caches).install();
  const again = workerOf('a', caches);
  again.server.gone.add('/assets/app.js');

  await expect(again.install()).rejects.toThrow('could not be kept');

  expect(Object.keys(kept(caches))).toEqual(['shell-a', 'shell-b']);
  expect(kept(caches)['shell-a']).toEqual(whole);
});

test('a new build removes the old files once one window is open', async () => {
  const caches = fakeCaches();
  await workerOf('a', caches).install();
  const next = workerOf('b', caches);
  await next.install();
  next.windows.push({});
  await next.activate();
  expect(Object.keys(kept(caches))).toEqual(['shell-a', 'shell-b']);

  next.windows.pop();
  await next.activate();

  expect(kept(caches)).toEqual({ 'shell-b': whole });
});

test.for(['installing', 'waiting'] as const)(
  'a build taking over leaves the files of one that is %s behind it',
  async (state) => {
    const caches = fakeCaches();
    const current = workerOf('b', caches);
    await current.install();
    await workerOf('c', caches).install();
    current.registration[state] = {};

    await current.activate();

    expect(Object.keys(kept(caches))).toEqual(['shell-b', 'shell-c']);
  },
);

test.for([
  ['from the app', 'http://localhost', 1],
  // Not every browser may fill it in, and no update must be impossible to accept.
  ['with no origin given', '', 1],
  ['from another origin', 'https://other.example', 0],
] as const)(
  'a request to take over that comes %s is weighed by its origin',
  ([, origin, times]) => {
    const worker = workerOf('a', fakeCaches());

    worker.post({ data: 'update', origin });

    expect(worker.skipWaiting).toHaveBeenCalledTimes(times);
  },
);

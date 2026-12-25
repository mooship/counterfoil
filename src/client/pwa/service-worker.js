/*
 * Keeps the app's own files, so that it opens without a connection and an open app still has
 * what it may ask for after a deployment. The build writes VERSION, PRECACHE and SCREENS above
 * this. Nothing is kept but what is listed, and that only as the worker is installed, so no
 * answer about the library, a session or an app can ever get into a cache.
 */

const PREFIX = 'shell-';
const CACHE = PREFIX + VERSION;

addEventListener('install', (event) => event.waitUntil(install()));
addEventListener('activate', (event) => event.waitUntil(activate()));
addEventListener('fetch', fetched);
addEventListener('message', ({ data, origin }) => {
  // Only pages of this origin can reach a worker. One that names no origin is still obeyed, as
  // an update that cannot be accepted would be worse.
  if (origin && origin !== location.origin) return;
  // Sent once the owner accepts the update, which alone may end the wait.
  if (data === 'update') skipWaiting();
});

async function install() {
  // Back at a build whose files are still here, which the worker in use may be answering from.
  const wasThere = await caches.has(CACHE);
  const cache = await caches.open(CACHE);
  try {
    await Promise.all(PRECACHE.map((path) => keep(cache, path)));
  } catch (error) {
    if (!wasThere) await caches.delete(CACHE);
    throw error;
  }
}

/** Fails for anything but the file of this build, and the old worker stays. */
async function keep(cache, path) {
  const response = await fetch(path, { cache: 'reload' });
  const isPage = response.headers.get('Content-Type')?.startsWith('text/html') ?? false;
  // A file that is gone is answered with the app's page and 200.
  if (!response.ok || response.redirected || isPage !== (path === '/')) {
    throw new Error(`${path} could not be kept`);
  }
  if (isPage) {
    // A deployment under way can give the page of one build and the files of another.
    const html = await response.clone().text();
    const named = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)];
    if (named.some(([, file]) => !PRECACHE.includes(file))) {
      throw new Error('The page is of another build');
    }
  }
  await cache.put(path, response);
}

async function activate() {
  // The first install takes on the page that asked for it.
  await clients.claim();
  // A second window may be on any build before this one, and ask it for a file at any time.
  const windows = await clients.matchAll({ includeUncontrolled: true });
  if (windows.length > 1) return;
  const old = (await caches.keys()).filter((name) => name.startsWith(PREFIX) && name !== CACHE);
  // A build behind this one has files of its own here, and will clear up in its turn. Asked
  // after the names, so that no cache in them can be of a build that has not shown here.
  if (registration.installing || registration.waiting) return;
  await Promise.all(old.map((name) => caches.delete(name)));
}

function fetched(event) {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (request.method !== 'GET' || origin !== location.origin) return;
  if (request.mode === 'navigate') {
    if (SCREENS.test(pathname)) event.respondWith(kept('/', request));
  } else if (pathname.startsWith('/assets/') || pathname === '/theme.js') {
    event.respondWith(kept(pathname, request));
  }
}

/** From this build's cache, then from an older one that is still kept, then from the network. */
async function kept(path, request) {
  const cache = await caches.open(CACHE);
  const options = { ignoreVary: true };
  const older = path.startsWith('/assets/') ? () => caches.match(path, options) : () => undefined;
  return (await cache.match(path, options)) ?? (await older()) ?? fetch(request);
}

# 6. A service worker written by hand

Status: accepted, 25 December 2026

## Context

This replaces vite-plugin-pwa, which SPEC.md named for precaching and the update flow. What the app needs is small: keep the files of one build, answer its screens with them, and take a new version when the owner asks. Nothing else may be cached. The content policy requires Trusted Types, and only the Worker knows the instance's name, so it writes the manifest.

## Decision

Write the worker by hand, in `src/client/pwa/service-worker.js`. A short Vite plugin, `scripts/pwa/service-worker-plugin.ts`, writes into it the names of what the build made. It keeps those files as it is installed and at no other time, and answers only the addresses in `shell-paths.ts`.

## Consequences

- No new dependency. The plugin would have brought Workbox with Babel's presets, Rollup and a minifier to build one file.
- What may be cached, and which addresses get the app, can be read in one place and is tested against the built app.
- A new screen whose address does not fit `shell-paths.ts` needs adding there. A test fails until it is.
- Offline data is separate work, and may add to the worker.
- The mistakes are ours to find. Review found some before the first release: an update already on its way went unannounced, other response headers made no new worker, and a failed or overlapping install could delete a cache still in use. Each has a test now. Hand-written is still the better trade: these are about two builds meeting and about this app's headers, which a library's defaults would not all have settled, and the worker stays short enough to read whole.

## Switching the worker off

Rolling back to a version from before the worker does not remove it: `/sw.js` is then answered with the app's page, which a browser refuses as a worker, and it keeps the one it has, with the app that one cached. A 404 would end the same way. Only a new worker replaces the old, so fix forward with one release that does the two things below. The tests of the built app run the snippet as it stands here.

1. removes `serviceWorker()` from `vite.config.ts` and the call of `startWorker` from `src/client/frame/frame.tsx`, without which the app would register it again;
2. adds this as `public/sw.js`, and keeps it until every device has been opened since.

```js
addEventListener('install', () => skipWaiting());
addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) await caches.delete(name);
      await registration.unregister();
    })(),
  ),
);
```

## Rejected

- **vite-plugin-pwa.** It supports Vite 8. Its registration and manifest would both have had to be replaced, for Trusted Types and for the instance's name, which leaves mostly Workbox's precaching.

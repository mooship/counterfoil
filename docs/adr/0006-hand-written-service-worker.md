# 6. A service worker written by hand

Status: accepted, 25 December 2026

## Context

SPEC.md named vite-plugin-pwa for precaching and the update flow. What the app needs is small: keep the files of one build, answer its screens with them, and take a new version when the owner asks. Nothing else may be cached. The content policy requires Trusted Types, and only the Worker knows the instance's name, so it writes the manifest.

## Decision

Write the worker by hand, in `src/client/pwa/service-worker.js`. A short Vite plugin, `scripts/pwa/service-worker-plugin.ts`, writes into it the names of what the build made. It keeps those files as it is installed and at no other time, and answers only the addresses in `shell-paths.ts`.

## Consequences

- No new dependency. The plugin would have brought Workbox with Babel's presets, Rollup and a minifier to build one file.
- What may be cached, and which addresses get the app, can be read in one place and is tested against the built app.
- A new screen whose address does not fit `shell-paths.ts` needs adding there. A test fails until it is.
- Offline data is separate work, and may add to the worker.

## Rejected

- **vite-plugin-pwa.** It supports Vite 8. Its registration and manifest would both have had to be replaced, for Trusted Types and for the instance's name, which leaves mostly Workbox's precaching.

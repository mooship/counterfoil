/**
 * Stands in for `cloudflare:workers` where tests run in Node. The OAuth library needs
 * this much of it. The production build is tested with the real one.
 */
export class WorkerEntrypoint {}

// As cloudflare.config.ts sets it. Without it the library refuses to fetch an app's details.
Object.assign(globalThis, {
  Cloudflare: { compatibilityFlags: { global_fetch_strictly_public: true } },
});

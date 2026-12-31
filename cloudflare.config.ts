// biome-ignore lint/correctness/noUndeclaredDependencies: Read while building, and never part of the Worker.
import { bindings, defineConfig, triggers } from 'cf/config';
import { upstreamSource } from './src/domain/source.ts';

/**
 * The pages are built with it, so a release sets it for the build, and then checks here that it
 * is the same one that the Worker gets. Locally it comes from `.dev.vars`, like the others.
 */
const builtWith = process.env['WEB_ANALYTICS'];

/**
 * The Worker and what it uses. Everything here is generic on purpose: an instance's name,
 * hostname, IDs and values live in its protected GitHub environment. `cf build` writes this to
 * `.cloudflare/output`, which is where a release puts its own in.
 */
export default defineConfig({
  worker: {
    name: 'counterfoil',
    entrypoint: './src/worker.ts',
    compatibilityDate: '2026-12-16',
    // An app that connects may name a page about itself, which the Worker then fetches. This keeps
    // such a request on the public internet, and the OAuth library fetches nothing without it.
    compatibilityFlags: ['global_fetch_strictly_public'],
    workersDev: false,
    previewUrls: false,
    // The one trigger for all scheduled work, as an account may have only five. Every run does one
    // small step of whatever is due, or reads a few rows if nothing is. Six in an hour get through
    // 2,000 series in three days of the seven. They keep off the full hour, when others start.
    triggers: [triggers.scheduled({ schedule: '3,13,23,33,43,53 * * * *' })],
    assets: {
      notFoundHandling: 'single-page-application',
      // Without these, a missing route would answer an OAuth or MCP request with the app's HTML.
      runWorkerFirst: [
        '/api',
        '/api/*',
        '/mcp',
        '/mcp/*',
        '/authorize',
        '/authorize/*',
        '/token',
        '/token/*',
        '/register',
        '/register/*',
        '/.well-known/*',
        '/health',
        '/healthz',
        '/manifest.webmanifest',
        '/source',
        '/source/*',
      ],
    },
    env: {
      // The Worker makes the page at /authorize out of the app's own.
      ASSETS: bindings.assets(),
      // A placeholder. Local development needs no real database, and a release fills in its own.
      DB: bindings.d1({ name: 'counterfoil', id: '00000000-0000-4000-8000-000000000000' }),
      // Tokens of connected apps. A placeholder too.
      OAUTH_KV: bindings.kv({ id: '00000000000000000000000000000000' }),
      AUTH_LIMITER: bindings.rateLimit({
        // Shared by every Worker of the account that uses the same number.
        namespace: '7106',
        // Signing in takes two requests.
        simple: { limit: 20, period: 60 },
      }),
      MCP_LIMITER: bindings.rateLimit({
        namespace: '7107',
        // One question to an assistant can take many requests, and Claude's servers share addresses.
        simple: { limit: 300, period: 60 },
      }),
      // Where the source of what this Worker runs is, which everyone who can open the app is sent to.
      // A copy that changes the code puts the `https://` address of its own here, as the licence
      // (AGPL-3.0, section 13) asks. See docs/self-hosting.md.
      SOURCE_URL: bindings.text(upstreamSource),
      // What `.dev.vars` sets. Only names that are declared here are read from it.
      INSTANCE_NAME: bindings.secret(),
      PUBLIC_ORIGIN: bindings.secret(),
      CONTACT_URL: bindings.secret(),
      WEB_ANALYTICS: builtWith ? bindings.text(builtWith) : bindings.secret(),
      TIME_ZONE: bindings.secret(),
      EXTRA_REDIRECT_URIS: bindings.secret(),
      SETUP_TOKEN: bindings.secret(),
    },
    // Runs the Worker near its database and the catalogues, where that answers sooner.
    placement: { mode: 'smart' },
    // Answers are private to the owner. Said here, so that turning it on in the dashboard does not
    // stand.
    cache: { enabled: false },
    observability: {
      // Takes query strings out of the addresses of requests, in logs and traces. Cloudflare does
      // not say that it covers those the Worker fetches, where the words of a search are, but in
      // the trace of a real search at Wikidata, read on 28 December 2026, they were gone.
      redactQueryString: true,
      issues: { enabled: true },
      // Every request is logged, as an instance has one user. Invocation logs hold addresses and
      // headers, which must never be logged.
      logs: { enabled: true, headSamplingRate: 1, invocationLogs: false },
      // They also hold paths, locations and storage keys. docs/threat-model.md says what of that
      // is accepted.
      traces: { enabled: true, headSamplingRate: 1 },
    },
  },
});

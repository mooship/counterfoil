import { env } from 'cloudflare:workers';
import { createApi } from '#api/api.ts';
import { createChallenges } from '#infrastructure/auth/challenges.ts';
import { createPasskeyCeremony } from '#infrastructure/auth/passkey-ceremony.ts';
import { createSecrets } from '#infrastructure/auth/secrets.ts';
import { withCache } from '#infrastructure/catalogue/cached-catalogue.ts';
import { createEdgeCache } from '#infrastructure/catalogue/edge-cache.ts';
import { systemClock } from '#infrastructure/catalogue/system-clock.ts';
import { createTvmazeCatalogue } from '#infrastructure/catalogue/tvmaze.ts';
import { createWikidataCatalogue } from '#infrastructure/catalogue/wikidata.ts';
import { type Configuration, readConfiguration } from '#infrastructure/configuration.ts';
import { createD1ChangeLog } from '#infrastructure/d1/change-log.ts';
import { createD1Library } from '#infrastructure/d1/library.ts';
import { createD1SignInStore } from '#infrastructure/d1/sign-in-store.ts';
import { createD1Taste } from '#infrastructure/d1/taste.ts';
import { sha256 } from '#infrastructure/sha-256.ts';
import { createUuidV7 } from '#infrastructure/uuid-v7.ts';

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      AUTH_LIMITER: RateLimit;
    }
  }
}

function writeLog(entry: object) {
  // biome-ignore lint/suspicious/noConsole: this is how a Worker writes to Workers Logs, and nothing else does it.
  console.info(entry);
}

// Read as the Worker starts, so once for all the requests it goes on to serve.
const result = readConfiguration(env);
if (!result.ok) writeLog({ invalidConfiguration: result.invalidNames });

const newId = createUuidV7({
  now: () => Date.now(),
  randomBytes: (length) => crypto.getRandomValues(new Uint8Array(length)),
});

function createLibraryPorts({ publicOrigin, contactUrl, timeZone }: Configuration) {
  const catalogue = { fetch, clock: systemClock, contactUrl };
  const cache = createEdgeCache(() => caches.open('catalogue'), publicOrigin);
  return {
    library: createD1Library(env.DB, newId),
    changeLog: createD1ChangeLog(env.DB),
    taste: createD1Taste(env.DB),
    catalogues: {
      wikidata: withCache(createWikidataCatalogue(catalogue), cache),
      tvmaze: withCache(createTvmazeCatalogue(catalogue), cache),
    },
    newId,
    now: () => new Date(),
    hash: sha256,
    timeZone,
  };
}

function createInstance(configuration: Configuration) {
  return {
    publicOrigin: configuration.publicOrigin,
    signIn: {
      store: createD1SignInStore(env.DB),
      ceremony: createPasskeyCeremony(configuration),
      challenges: createChallenges(configuration.setupToken),
      secrets: createSecrets(configuration.setupToken),
      newId,
      now: () => new Date(),
    },
    library: createLibraryPorts(configuration),
    allowAttempt: async (key: string) => (await env.AUTH_LIMITER.limit({ key })).success,
  };
}

const api = createApi({
  instance: result.ok ? createInstance(result.configuration) : undefined,
  log: writeLog,
  now: () => Date.now(),
  newRequestId: () => crypto.randomUUID(),
});

// biome-ignore lint/style/noDefaultExport: Workers finds its handlers here.
export default { fetch: (request) => api.fetch(request) } satisfies ExportedHandler;

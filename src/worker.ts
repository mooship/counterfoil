import { env } from 'cloudflare:workers';
import { createApi } from '#api/api.ts';
import { createChallenges } from '#infrastructure/auth/challenges.ts';
import { createPasskeyCeremony } from '#infrastructure/auth/passkey-ceremony.ts';
import { createSecrets } from '#infrastructure/auth/secrets.ts';
import { withCache } from '#infrastructure/catalogue/cached-catalogue.ts';
import { createEdgeCache } from '#infrastructure/catalogue/edge-cache.ts';
import { createImageSource } from '#infrastructure/catalogue/image-source.ts';
import { systemClock } from '#infrastructure/catalogue/system-clock.ts';
import { createTvmazeCatalogue } from '#infrastructure/catalogue/tvmaze.ts';
import { createWikidataCatalogue } from '#infrastructure/catalogue/wikidata.ts';
import { type Configuration, readConfiguration } from '#infrastructure/configuration.ts';
import { createD1ChangeLog } from '#infrastructure/d1/change-log.ts';
import { createD1ConnectedAppStore } from '#infrastructure/d1/connected-app-store.ts';
import { createD1Library } from '#infrastructure/d1/library.ts';
import { createD1SignInStore } from '#infrastructure/d1/sign-in-store.ts';
import { createD1Taste } from '#infrastructure/d1/taste.ts';
import { takeOverConsole } from '#infrastructure/log.ts';
import { createOAuth } from '#infrastructure/oauth/provider.ts';
import { sha256 } from '#infrastructure/sha-256.ts';
import { createUuidV7 } from '#infrastructure/uuid-v7.ts';
import { createMcp } from '#mcp/answer.ts';

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      OAUTH_KV: KVNamespace;
      ASSETS: Fetcher;
      AUTH_LIMITER: RateLimit;
      MCP_LIMITER: RateLimit;
    }
  }
}

// How a Worker writes to Workers Logs. Nothing else may.
const writeLog = takeOverConsole(console);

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
  const { instanceName, publicOrigin, redirectUris } = configuration;
  const now = () => new Date();
  const apps = createD1ConnectedAppStore(env.DB);
  const library = createLibraryPorts(configuration);
  const oauth = createOAuth({
    publicOrigin,
    kv: env.OAUTH_KV,
    apps,
    redirectUris,
    now,
    hash: sha256,
    answerMcp: createMcp(library),
  });
  return {
    instanceName,
    publicOrigin,
    oauth,
    loadPage: async () => (await env.ASSETS.fetch(`${publicOrigin}/`)).text(),
    ports: {
      apps,
      authorisation: oauth,
      store: createD1SignInStore(env.DB),
      ceremony: createPasskeyCeremony(configuration),
      challenges: createChallenges(configuration.setupToken),
      secrets: createSecrets(configuration.setupToken),
      newId,
      now,
    },
    library,
    images: createImageSource({
      fetch,
      clock: systemClock,
      contactUrl: configuration.contactUrl,
      origin: publicOrigin,
      openCache: () => caches.open('images'),
    }),
    allowAttempt: async (key: string) => (await env.AUTH_LIMITER.limit({ key })).success,
    allowMcpRequest: async (key: string) => (await env.MCP_LIMITER.limit({ key })).success,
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

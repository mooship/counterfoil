import { env } from 'cloudflare:workers';
import { createApi } from '#api/api.ts';
import { createChallenges } from '#infrastructure/auth/challenges.ts';
import { createPasskeyCeremony } from '#infrastructure/auth/passkey-ceremony.ts';
import { createSecrets } from '#infrastructure/auth/secrets.ts';
import { type Configuration, readConfiguration } from '#infrastructure/configuration.ts';
import { createD1ConnectedAppStore } from '#infrastructure/d1/connected-app-store.ts';
import { createD1SignInStore } from '#infrastructure/d1/sign-in-store.ts';
import { takeOverConsole } from '#infrastructure/log.ts';
import { createOAuth } from '#infrastructure/oauth/provider.ts';
import { sha256 } from '#infrastructure/sha-256.ts';
import { createUuidV7 } from '#infrastructure/uuid-v7.ts';
import { answerMcp } from '#mcp/answer.ts';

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

function createInstance(configuration: Configuration) {
  const { instanceName, publicOrigin, redirectUris } = configuration;
  const now = () => new Date();
  const apps = createD1ConnectedAppStore(env.DB);
  const oauth = createOAuth({
    publicOrigin,
    kv: env.OAUTH_KV,
    apps,
    redirectUris,
    now,
    hash: sha256,
    answerMcp,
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

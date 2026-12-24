import { env } from 'cloudflare:workers';
import { createApi } from '#api/api.ts';
import { createChallenges } from '#infrastructure/auth/challenges.ts';
import { createPasskeyCeremony } from '#infrastructure/auth/passkey-ceremony.ts';
import { createSecrets } from '#infrastructure/auth/secrets.ts';
import { type Configuration, readConfiguration } from '#infrastructure/configuration.ts';
import { createD1SignInStore } from '#infrastructure/d1/sign-in-store.ts';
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

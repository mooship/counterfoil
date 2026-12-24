import { env } from 'cloudflare:workers';
import { createApi } from '#api/api.ts';
import { readConfiguration } from '#infrastructure/configuration.ts';

function writeLog(entry: object) {
  // biome-ignore lint/suspicious/noConsole: this is how a Worker writes to Workers Logs, and nothing else does it.
  console.info(entry);
}

// Read as the Worker starts, so once for all the requests it goes on to serve.
const result = readConfiguration(env);
if (!result.ok) writeLog({ invalidConfiguration: result.invalidNames });

const api = createApi({
  isConfigured: result.ok,
  log: writeLog,
  now: () => Date.now(),
  newRequestId: () => crypto.randomUUID(),
});

// biome-ignore lint/style/noDefaultExport: Workers finds its handlers here.
export default { fetch: (request) => api.fetch(request) } satisfies ExportedHandler;

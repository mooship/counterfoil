import { z } from 'zod';
import { timeZoneSchema } from '#domain/viewing-date.ts';

function isOrigin(value: string): boolean {
  const url = URL.parse(value);
  if (url?.origin !== value) return false;
  // Passkeys work on plain HTTP only on this computer.
  return url.protocol === 'https:' || url.hostname === 'localhost';
}

const environmentSchema = z.object({
  INSTANCE_NAME: z.string().trim().min(1).max(60),
  PUBLIC_ORIGIN: z.string().refine(isOrigin),
  CONTACT_URL: z.url({ protocol: /^(https|mailto)$/ }),
  WEB_ANALYTICS: z.enum(['on', 'off']),
  // Just what `openssl rand -base64 32` prints. Challenges are signed with a key made from it,
  // so a token that someone thought up could be guessed without ever asking the server.
  SETUP_TOKEN: z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
  TIME_ZONE: timeZoneSchema.default('UTC'),
});

export type Configuration = {
  instanceName: string;
  publicOrigin: string;
  contactUrl: string;
  webAnalytics: boolean;
  setupToken: string;
  timeZone: string;
};

export type ConfigurationResult =
  | { ok: true; configuration: Configuration }
  /** Names only. A value could be a secret typed into the wrong place. */
  | { ok: false; invalidNames: string[] };

export function readConfiguration(environment: unknown): ConfigurationResult {
  const { success, data, error } = environmentSchema.safeParse(environment);
  if (!success) {
    return {
      ok: false,
      invalidNames: [...new Set(error.issues.map(({ path }) => String(path[0])))],
    };
  }
  return {
    ok: true,
    configuration: {
      instanceName: data.INSTANCE_NAME,
      publicOrigin: data.PUBLIC_ORIGIN,
      contactUrl: data.CONTACT_URL,
      webAnalytics: data.WEB_ANALYTICS === 'on',
      setupToken: data.SETUP_TOKEN,
      timeZone: data.TIME_ZONE,
    },
  };
}

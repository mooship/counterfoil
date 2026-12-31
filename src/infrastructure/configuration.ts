import { z } from 'zod';
import { sourceUrlSchema, upstreamSource } from '#domain/source.ts';
import { timeZoneSchema } from '#domain/viewing-date.ts';

function isOrigin(value: string): boolean {
  const url = URL.parse(value);
  if (url?.origin !== value) return false;
  // Passkeys work on plain HTTP only on this computer.
  return url.protocol === 'https:' || url.hostname === 'localhost';
}

/** One exact address, with no pattern in it. */
function isRedirectUri(value: string): boolean {
  const url = URL.parse(value);
  return url?.href === value && url.protocol === 'https:' && !/[*#@]/.test(value);
}

const environmentSchema = z.object({
  INSTANCE_NAME: z.string().trim().min(1).max(60),
  PUBLIC_ORIGIN: z.string().refine(isOrigin),
  // A bare `mailto:` would reach nobody.
  CONTACT_URL: z
    .url({ protocol: /^(https|mailto)$/ })
    .refine((url) => URL.parse(url)?.pathname !== ''),
  WEB_ANALYTICS: z.enum(['on', 'off']),
  // Just what `openssl rand -base64 32` prints. Challenges are signed with a key made from it,
  // so a token that someone thought up could be guessed without ever asking the server.
  SETUP_TOKEN: z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
  TIME_ZONE: timeZoneSchema.default('UTC'),
  // Optional, with a space between addresses. Claude and local programs need no entry.
  EXTRA_REDIRECT_URIS: z
    .string()
    .prefault('')
    .transform((text) => text.split(/\s+/).filter((uri) => uri !== ''))
    .pipe(z.array(z.string().refine(isRedirectUri)).max(20)),
});

/**
 * Every setting of an instance, each of which the deployment has to be given. SOURCE_URL is not
 * one: it belongs to the code, so cloudflare.config.ts says what it is.
 */
export const configurationNames = environmentSchema.keyof().options;

const workerSchema = environmentSchema.extend({
  SOURCE_URL: sourceUrlSchema.default(upstreamSource),
});

export type Configuration = {
  instanceName: string;
  publicOrigin: string;
  contactUrl: string;
  setupToken: string;
  timeZone: string;
  /** Where apps may return to, besides Claude's address and the owner's own computer. */
  redirectUris: string[];
  /** Where the source of this copy is. */
  sourceUrl: string;
};

export type ConfigurationResult =
  | { ok: true; configuration: Configuration }
  /** Names only. A value could be a secret typed into the wrong place. */
  | { ok: false; invalidNames: string[] };

export function readConfiguration(environment: unknown): ConfigurationResult {
  const { success, data, error } = workerSchema.safeParse(environment);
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
      setupToken: data.SETUP_TOKEN,
      timeZone: data.TIME_ZONE,
      redirectUris: data.EXTRA_REDIRECT_URIS,
      sourceUrl: data.SOURCE_URL,
    },
  };
}

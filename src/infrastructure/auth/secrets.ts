import { isoBase64URL } from '@simplewebauthn/server/helpers';
import type { Secrets } from '#application/ports/secrets.ts';

const digest = async (text: string) =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));

/** Looks at every byte, so that the time taken does not show where the two differ. */
function areEqual(a: Uint8Array, b: Uint8Array): boolean {
  return a.reduce((difference, byte, place) => difference | (byte ^ (b[place] ?? 0)), 0) === 0;
}

export function createSecrets(setupToken: string): Secrets {
  return {
    newToken: () => isoBase64URL.fromBuffer(crypto.getRandomValues(new Uint8Array(32))),
    hash: async (token) => isoBase64URL.fromBuffer(await digest(token)),
    // Digests are as long as each other, so the length of the token does not show either.
    isSetupToken: async (token) => areEqual(await digest(token), await digest(setupToken)),
  };
}

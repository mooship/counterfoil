import { isoBase64URL } from '@simplewebauthn/server/helpers';
import type { ChallengeReason, Challenges } from '#application/ports/challenges.ts';

const RANDOM_BYTES = 16;
const TIME_BYTES = 8;
const BODY_BYTES = RANDOM_BYTES + TIME_BYTES;

const algorithm = { name: 'HMAC', hash: 'SHA-256' };

/**
 * A key of its own, made from the setup token and a label. Anyone can ask for a
 * challenge and test guesses at the token against it, which is hopeless only
 * because the token is 32 random bytes. The configuration can check only its form.
 */
async function deriveKey(setupToken: string): Promise<CryptoKey> {
  const text = new TextEncoder();
  const secret = await crypto.subtle.importKey('raw', text.encode(setupToken), 'HKDF', false, [
    'deriveKey',
  ]);
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(),
      info: text.encode('counterfoil passkey challenge v1'),
    },
    secret,
    { ...algorithm, length: 256 },
    false,
    ['sign', 'verify'],
  );
}

function signedPart(body: Uint8Array, { purpose, sessionId, about }: ChallengeReason): Uint8Array {
  const reason = new TextEncoder().encode(JSON.stringify([purpose, sessionId, about]));
  return new Uint8Array([...body, ...reason]);
}

/** A challenge is random bytes, the time it expires, and a signature over both and its reason. */
export function createChallenges(setupToken: string): Challenges {
  let derived: CryptoKey | undefined;
  const key = async () => {
    // Kept once made, but not as a promise: a Worker's requests cannot wait for each other's.
    derived ??= await deriveKey(setupToken);
    return derived;
  };

  return {
    async issue(reason, expiresAt) {
      const body = crypto.getRandomValues(new Uint8Array(BODY_BYTES));
      new DataView(body.buffer).setBigUint64(RANDOM_BYTES, BigInt(expiresAt.getTime()));
      const signature = await crypto.subtle.sign('HMAC', await key(), signedPart(body, reason));
      return isoBase64URL.fromBuffer(new Uint8Array([...body, ...new Uint8Array(signature)]));
    },

    async expiryOf(challenge, reason) {
      if (!isoBase64URL.isBase64URL(challenge)) return undefined;
      const bytes = isoBase64URL.toBuffer(challenge);
      // One challenge must have one spelling, because it is by its spelling that a used one is known.
      if (isoBase64URL.fromBuffer(bytes) !== challenge) return undefined;
      const body = bytes.slice(0, BODY_BYTES);
      const isOurs = await crypto.subtle.verify(
        'HMAC',
        await key(),
        bytes.slice(BODY_BYTES),
        signedPart(body, reason),
      );
      if (!isOurs) return undefined;
      return new Date(Number(new DataView(body.buffer).getBigUint64(RANDOM_BYTES)));
    },
  };
}

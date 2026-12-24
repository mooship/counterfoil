import {
  type AuthenticationResponseJSON,
  generateAuthenticationOptions,
  generateRegistrationOptions,
  type RegistrationResponseJSON,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { COSEALG, decodeClientDataJSON, isoBase64URL } from '@simplewebauthn/server/helpers';
import type { PasskeyCeremony } from '#application/ports/passkey-ceremony.ts';

/** Fixed, and not the library's default, which changes with the runtime and its version. */
const algorithms = [COSEALG.EdDSA, COSEALG.ES256, COSEALG.RS256];

/** The same for every passkey, so that a device keeps one for this site and not a pile of them. */
const ownerHandle = new TextEncoder().encode('owner');

const WAIT_MS = 5 * 60 * 1000;

/** The library throws when a check fails. Its messages repeat what was sent, so they go no further. */
async function unlessItFails<Value>(check: () => Promise<Value>): Promise<Value | undefined> {
  try {
    return await check();
  } catch {
    return undefined;
  }
}

export function createPasskeyCeremony(instance: {
  instanceName: string;
  publicOrigin: string;
}): PasskeyCeremony {
  const rpID = new URL(instance.publicOrigin).hostname;
  const expected = {
    expectedOrigin: instance.publicOrigin,
    expectedRPID: rpID,
    requireUserVerification: true,
  };

  return {
    async askForNew(existing) {
      const options = await generateRegistrationOptions({
        rpName: instance.instanceName,
        rpID,
        userID: ownerHandle,
        userName: instance.instanceName,
        timeout: WAIT_MS,
        attestationType: 'none',
        excludeCredentials: existing.map(({ credentialId, transports }) => ({
          id: credentialId,
          transports,
        })),
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        supportedAlgorithmIDs: algorithms,
      });
      return { challenge: options.challenge, options };
    },

    async askForProof() {
      // Names no passkeys, because anyone may ask.
      const options = await generateAuthenticationOptions({
        rpID,
        timeout: WAIT_MS,
        userVerification: 'required',
      });
      return { challenge: options.challenge, options };
    },

    challengeIn({ response }) {
      try {
        const { challenge, crossOrigin } = decodeClientDataJSON(response.clientDataJSON);
        // No page may frame this app, and the library lets some answers from a frame through.
        return typeof challenge === 'string' && !crossOrigin ? challenge : undefined;
      } catch {
        return undefined;
      }
    },

    async checkNew(answer, challenge) {
      const result = await unlessItFails(() =>
        verifyRegistrationResponse({
          ...expected,
          response: answer as RegistrationResponseJSON,
          expectedChallenge: challenge,
          supportedAlgorithmIDs: algorithms,
        }),
      );
      if (!result?.verified) return undefined;
      const { id, publicKey, counter } = result.registrationInfo.credential;
      return {
        credentialId: id,
        publicKey: isoBase64URL.fromBuffer(publicKey),
        counter,
        transports: answer.response.transports ?? [],
      };
    },

    async checkProof(answer, challenge, passkey) {
      const result = await unlessItFails(() =>
        verifyAuthenticationResponse({
          ...expected,
          response: answer as AuthenticationResponseJSON,
          expectedChallenge: challenge,
          credential: {
            id: passkey.credentialId,
            publicKey: isoBase64URL.toBuffer(passkey.publicKey),
            counter: passkey.counter,
          },
        }),
      );
      return result?.verified ? { counter: result.authenticationInfo.newCounter } : undefined;
    },
  };
}

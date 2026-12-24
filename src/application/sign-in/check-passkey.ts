import type { PasskeyProof } from '#domain/passkey.ts';
import type { ChallengeUse, Passkey } from '../ports/sign-in-store.ts';
import { takeChallenge } from './challenge.ts';
import type { SignInPorts } from './ports.ts';

/** The owner's passkey, if `proof` shows that they have just used it for this reason. */
export async function checkPasskey(
  ports: SignInPorts,
  proof: PasskeyProof,
  reason: Omit<ChallengeUse, 'challenge'>,
): Promise<Passkey | undefined> {
  const challenge = await takeChallenge(ports, proof, reason);
  const passkey = await ports.store.findPasskey(proof.id);
  if (challenge === undefined || !passkey) return undefined;
  const checked = await ports.ceremony.checkProof(proof, challenge, passkey);
  if (!checked) return undefined;
  const recorded = await ports.store.recordPasskeyUse(passkey.id, checked.counter, ports.now());
  return recorded ? passkey : undefined;
}

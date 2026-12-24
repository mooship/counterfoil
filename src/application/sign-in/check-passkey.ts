import type { PasskeyProof } from '#domain/passkey.ts';
import type { ChallengeReason } from '../ports/challenges.ts';
import type { Passkey } from '../ports/sign-in-store.ts';
import { acceptAnswer } from './challenge.ts';
import type { SignInPorts } from './ports.ts';

/** The owner's passkey, if `proof` shows that they have just used it for this reason. */
export async function checkPasskey(
  ports: SignInPorts,
  proof: PasskeyProof,
  reason: ChallengeReason,
): Promise<Passkey | undefined> {
  const checked = await acceptAnswer(ports, proof, reason, async (challenge) => {
    const passkey = await ports.store.findPasskey(proof.id);
    const result = passkey && (await ports.ceremony.checkProof(proof, challenge, passkey));
    return result ? { passkey, counter: result.counter } : undefined;
  });
  if (!checked) return undefined;
  const { passkey, counter } = checked;
  return (await ports.store.recordPasskeyUse(passkey.id, counter, ports.now()))
    ? passkey
    : undefined;
}

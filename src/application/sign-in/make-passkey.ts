import type { NewPasskey } from '#domain/passkey.ts';
import type { ChallengeUse, Passkey } from '../ports/sign-in-store.ts';
import { takeChallenge } from './challenge.ts';
import type { SignInPorts } from './ports.ts';

/** The passkey in a browser's answer, if it is all as it should be. It is not saved yet. */
export async function makePasskey(
  ports: SignInPorts,
  { name, answer }: { name: string; answer: NewPasskey },
  reason: Omit<ChallengeUse, 'challenge'>,
): Promise<Passkey | undefined> {
  const challenge = await takeChallenge(ports, answer, reason);
  if (challenge === undefined) return undefined;
  const credential = await ports.ceremony.checkNew(answer, challenge);
  return (
    credential && {
      ...credential,
      id: ports.newId(),
      name,
      lastUsedAt: null,
      createdAt: ports.now(),
    }
  );
}

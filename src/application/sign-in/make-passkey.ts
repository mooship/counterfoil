import type { NewPasskey } from '#domain/passkey.ts';
import type { ChallengeReason } from '../ports/challenges.ts';
import type { Passkey } from '../ports/sign-in-store.ts';
import { acceptAnswer } from './challenge.ts';
import type { SignInPorts } from './ports.ts';

/** The passkey in a browser's answer, if it is all as it should be. It is not saved yet. */
export async function makePasskey(
  ports: SignInPorts,
  { name, answer }: { name: string; answer: NewPasskey },
  reason: ChallengeReason,
): Promise<Passkey | undefined> {
  const credential = await acceptAnswer(ports, answer, reason, (challenge) =>
    ports.ceremony.checkNew(answer, challenge),
  );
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

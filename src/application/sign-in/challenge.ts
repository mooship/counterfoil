import type { NewPasskey, PasskeyProof } from '#domain/passkey.ts';
import type { CeremonyOptions } from '../ports/passkey-ceremony.ts';
import type { ChallengeUse } from '../ports/sign-in-store.ts';
import type { SignInPorts } from './ports.ts';

const CHALLENGE_LIFE_MS = 5 * 60 * 1000;

type Reason = Omit<ChallengeUse, 'challenge'>;

/** Remembers the challenge in `asked`, and returns the options for the browser. */
export async function issueChallenge(
  { store, now }: SignInPorts,
  { challenge, options }: CeremonyOptions,
  reason: Reason,
): Promise<object> {
  const createdAt = now();
  const expiresAt = new Date(createdAt.getTime() + CHALLENGE_LIFE_MS);
  await store.saveChallenge({ challenge, ...reason }, { createdAt, expiresAt });
  return options;
}

/** Uses up the challenge that `answer` answers, before anything else in it is trusted. */
export async function takeChallenge(
  { store, ceremony, now }: SignInPorts,
  answer: NewPasskey | PasskeyProof,
  reason: Reason,
): Promise<string | undefined> {
  const challenge = ceremony.challengeIn(answer);
  if (challenge === undefined) return undefined;
  return (await store.takeChallenge({ challenge, ...reason }, now())) ? challenge : undefined;
}

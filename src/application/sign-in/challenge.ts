import type { NewPasskey, PasskeyProof } from '#domain/passkey.ts';
import type { ChallengeReason } from '../ports/challenges.ts';
import type { SignInPorts } from './ports.ts';

const CHALLENGE_LIFE_MS = 5 * 60 * 1000;

export function newChallenge(
  { challenges, now }: SignInPorts,
  reason: ChallengeReason,
): Promise<string> {
  return challenges.issue(reason, new Date(now().getTime() + CHALLENGE_LIFE_MS));
}

/**
 * Checks `answer`, and only if it is good uses up its challenge. An answer that
 * fails costs a read at most, so nobody can fill the database without a passkey.
 */
export async function acceptAnswer<Answer extends NewPasskey | PasskeyProof, Accepted>(
  { store, ceremony, challenges, now }: SignInPorts,
  answer: Answer,
  reason: ChallengeReason,
  check: (challenge: string) => Promise<Accepted | undefined>,
): Promise<Accepted | undefined> {
  const challenge = ceremony.challengeIn(answer);
  if (challenge === undefined) return undefined;
  const expiresAt = await challenges.expiryOf(challenge, reason);
  if (!expiresAt || expiresAt <= now()) return undefined;
  const accepted = await check(challenge);
  if (accepted === undefined) return undefined;
  // Two answers can come this far together, and here only one of them goes on.
  return (await store.recordChallengeUse(challenge, expiresAt, now())) ? accepted : undefined;
}

import type { PasskeyProof } from '#domain/passkey.ts';
import type { ChallengeReason, ConfirmedAction } from '../ports/challenges.ts';
import type { Session } from '../ports/sign-in-store.ts';
import { newChallenge } from './challenge.ts';
import { checkPasskey } from './check-passkey.ts';
import type { SignInPorts } from './ports.ts';

const reasonFor = (
  { id }: Session,
  action: ConfirmedAction,
  about: string | undefined,
): ChallengeReason => ({ purpose: action, sessionId: id, ...(about !== undefined && { about }) });

/**
 * Asks for a passkey before `action`. The answer is good for that action only, once,
 * and for nothing but what it is `about`.
 */
export async function askOwnerToConfirm(
  ports: SignInPorts,
  session: Session,
  action: ConfirmedAction,
  about?: string,
): Promise<object> {
  const challenge = await newChallenge(ports, reasonFor(session, action, about));
  return ports.ceremony.askForProof(challenge);
}

/**
 * The fresh passkey check of SPEC.md 7.1. Whatever a borrowed session must not be
 * able to do calls this first, and stops if it returns false.
 */
export async function isConfirmedByOwner(
  ports: SignInPorts,
  session: Session,
  action: ConfirmedAction,
  proof: PasskeyProof,
  about?: string,
): Promise<boolean> {
  const passkey = await checkPasskey(ports, proof, reasonFor(session, action, about));
  return passkey !== undefined;
}

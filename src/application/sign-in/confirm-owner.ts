import type { PasskeyProof } from '#domain/passkey.ts';
import type { ConfirmedAction } from '../ports/challenges.ts';
import type { Session } from '../ports/sign-in-store.ts';
import { newChallenge } from './challenge.ts';
import { checkPasskey } from './check-passkey.ts';
import type { SignInPorts } from './ports.ts';

/** Asks for a passkey before `action`. The answer is good for that action only, once. */
export async function askOwnerToConfirm(
  ports: SignInPorts,
  session: Session,
  action: ConfirmedAction,
): Promise<object> {
  const challenge = await newChallenge(ports, { purpose: action, sessionId: session.id });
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
): Promise<boolean> {
  const passkey = await checkPasskey(ports, proof, { purpose: action, sessionId: session.id });
  return passkey !== undefined;
}

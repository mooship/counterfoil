import type { NewPasskey, PasskeyProof } from '#domain/passkey.ts';
import type { Session } from '../ports/sign-in-store.ts';
import { newChallenge } from './challenge.ts';
import { isConfirmedByOwner } from './confirm-owner.ts';
import { makePasskey } from './make-passkey.ts';
import type { SignInPorts } from './ports.ts';

const reasonFor = ({ id }: Session) => ({ purpose: 'new_passkey', sessionId: id }) as const;

/**
 * Undefined unless `proof` is a fresh check. Without one, a borrowed session could
 * add a passkey of its own, and with that delete the owner's.
 */
export async function startAddingPasskey(
  ports: SignInPorts,
  session: Session,
  proof: PasskeyProof,
): Promise<object | undefined> {
  if (!(await isConfirmedByOwner(ports, session, 'add_passkey', proof))) return undefined;
  const existing = await ports.store.listPasskeys();
  return ports.ceremony.askForNew(await newChallenge(ports, reasonFor(session)), existing);
}

export async function addPasskey(
  ports: SignInPorts,
  session: Session,
  passkey: { name: string; answer: NewPasskey },
): Promise<boolean> {
  const made = await makePasskey(ports, passkey, reasonFor(session));
  return (
    made !== undefined && ports.store.addPasskey(made, { sessionId: session.id, now: ports.now() })
  );
}

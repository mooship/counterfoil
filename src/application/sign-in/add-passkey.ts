import type { NewPasskey } from '#domain/passkey.ts';
import type { Session } from '../ports/sign-in-store.ts';
import { issueChallenge } from './challenge.ts';
import { makePasskey } from './make-passkey.ts';
import type { SignInPorts } from './ports.ts';

const reasonFor = ({ id }: Session) => ({ purpose: 'add_passkey', sessionId: id }) as const;

export async function startAddingPasskey(ports: SignInPorts, session: Session): Promise<object> {
  const existing = await ports.store.listPasskeys();
  return issueChallenge(ports, await ports.ceremony.askForNew(existing), reasonFor(session));
}

export async function addPasskey(
  ports: SignInPorts,
  session: Session,
  passkey: { name: string; answer: NewPasskey },
): Promise<boolean> {
  const made = await makePasskey(ports, passkey, reasonFor(session));
  return made !== undefined && ports.store.addPasskey(made);
}

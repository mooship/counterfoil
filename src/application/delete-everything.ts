import type { PasskeyProof } from '#domain/passkey.ts';
import type { ErrorCode } from './error.ts';
import type { LibraryDeletion } from './ports/library-deletion.ts';
import type { Session } from './ports/sign-in-store.ts';
import { askOwnerToConfirm, isConfirmedByOwner } from './sign-in/confirm-owner.ts';
import type { SignInPorts } from './sign-in/ports.ts';

export const askToDeleteEverything = (ports: SignInPorts, session: Session): Promise<object> =>
  askOwnerToConfirm(ports, session, 'delete_everything');

/** Everything but the way back in, at once, on a passkey used now for this and nothing else. */
export async function deleteEverything(
  { deletion, ...ports }: SignInPorts & { deletion: LibraryDeletion },
  session: Session,
  proof: PasskeyProof,
): Promise<'deleted' | Extract<ErrorCode, 'passkey_refused' | 'not_signed_in'>> {
  if (!(await isConfirmedByOwner(ports, session, 'delete_everything', proof))) {
    return 'passkey_refused';
  }
  const by = { sessionId: session.id, now: ports.now() };
  return (await deletion.deleteEverything(ports.newId(), by)) ? 'deleted' : 'not_signed_in';
}

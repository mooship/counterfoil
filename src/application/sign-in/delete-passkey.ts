import type { PasskeyProof } from '#domain/passkey.ts';
import type { ErrorCode } from '../error.ts';
import type { Session } from '../ports/sign-in-store.ts';
import { isConfirmedByOwner } from './confirm-owner.ts';
import type { SignInPorts } from './ports.ts';

export async function deletePasskey(
  ports: SignInPorts,
  session: Session,
  { id, proof }: { id: string; proof: PasskeyProof },
): Promise<
  'deleted' | Extract<ErrorCode, 'passkey_refused' | 'not_signed_in' | 'not_found' | 'last_passkey'>
> {
  if (!(await isConfirmedByOwner(ports, session, 'delete_passkey', proof, id))) {
    return 'passkey_refused';
  }
  return ports.store.deletePasskey(id, { sessionId: session.id, now: ports.now() });
}

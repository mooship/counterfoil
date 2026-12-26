import type { PasskeyProof } from '#domain/passkey.ts';
import type { Session } from '../ports/sign-in-store.ts';
import { askOwnerToConfirm, isConfirmedByOwner } from '../sign-in/confirm-owner.ts';
import type { SignInPorts } from '../sign-in/ports.ts';
import type { ImportRefusal } from './refusals.ts';
import type { ImportPorts } from './start-import.ts';

/** The answer is good for this one import, which takes no more parts once it has been checked. */
export const askToImport = (ports: SignInPorts, session: Session, id: string): Promise<object> =>
  askOwnerToConfirm(ports, session, 'import', id);

/** Makes what was checked the library, all at once. Undefined if it was done. */
export async function finishImport(
  { imports, ...ports }: SignInPorts & ImportPorts,
  session: Session,
  { id, proof }: { id: string; proof: PasskeyProof },
): Promise<ImportRefusal | undefined> {
  if (!(await isConfirmedByOwner(ports, session, 'import', proof, id))) return 'passkey_refused';
  if (await imports.move(id, ports.now())) return undefined;
  // The answer to an earlier try was lost, and it was done.
  if ((await imports.find()).finished === id) return undefined;
  // An app or another tab may have written something since the file was checked.
  return (await imports.isLibraryEmpty()) ? 'import_gone' : 'library_not_empty';
}

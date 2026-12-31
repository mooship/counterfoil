import type { SignInPorts } from './ports.ts';

/**
 * A name for the library that is here, which a device compares with that of the one it keeps.
 * It stays through any change of passkey, and is another after "Delete everything" and on
 * another database. A digest, as it is made of what stays on the server.
 */
export async function whoseLibrary({ store, secrets }: SignInPorts): Promise<string> {
  const { firstSetup, lastDeletionId } = await store.readLibraryMarks();
  return secrets.hash(
    JSON.stringify([firstSetup?.tokenHash, firstSetup?.usedAt.getTime(), lastDeletionId]),
  );
}

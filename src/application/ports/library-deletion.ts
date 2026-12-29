import type { SessionUse } from './sign-in-store.ts';

export type LibraryDeletion = {
  /**
   * In one step that is done as a whole or not at all: removes the library, its history, what
   * was on its way in, connected apps and every session, and records under `id` when. Passkeys
   * stay. False if the session has ended meanwhile, and then nothing was removed.
   */
  deleteEverything(id: string, by: SessionUse): Promise<boolean>;
};

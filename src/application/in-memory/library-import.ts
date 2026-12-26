import type { LibraryImport } from '../ports/library-import.ts';

/** Takes no file in, for what has nothing to do with one. */
export const createClosedImport = (): LibraryImport => ({
  isLibraryEmpty: async () => false,
  isWaiting: async () => false,
  start: async () => {},
  addPart: async () => 'gone',
  close: async () => false,
  survey: async () => null,
  move: async () => false,
  forget: async () => {},
});

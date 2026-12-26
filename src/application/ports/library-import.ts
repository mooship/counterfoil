import type { ExportAbout, ExportList } from '#domain/library-export.ts';
import type { ImportCounts, ImportPart } from '#domain/library-import.ts';

export type ImportAbout = ExportAbout & { counts: ImportCounts };

/** What records carry with them, which decides with their number how much there is to write. */
export type Carried = {
  genres: number;
  externalIds: number;
  seasons: number;
  /** Series that say which catalogue record their seasons came from. */
  seasonsFrom: number;
  tags: number;
};

export type Survey = {
  about: ImportAbout;
  held: Record<ExportList, number>;
  carried: Carried;
  activeRules: number;
  /** How many records there are that no library could have together, whatever is wrong with them. */
  faults: number;
};

/**
 * Keeps the parts of one file apart from the library until all of them can become the library
 * at once. Only an empty library takes one in: one with no title, taste rule or change. What
 * the owner has set up, such as passkeys, connections and a time zone, does not count.
 */
export type LibraryImport = {
  isLibraryEmpty(): Promise<boolean>;
  /** Whether parts are waiting, of whichever file. */
  isWaiting(): Promise<boolean>;
  /** Forgets whatever was waiting. */
  start(id: string, about: ImportAbout, now: Date): Promise<void>;
  /** `gone` if this import is no longer the one that takes parts, and `full` if it would hold too much. */
  addPart(part: ImportPart, now: Date): Promise<'added' | 'gone' | 'full'>;
  /** From then on it takes no more parts, so that what was checked is what is moved. */
  close(id: string): Promise<boolean>;
  /** Looks at a closed import as a whole. No ID in it may come after `latestId`. */
  survey(id: string, latestId: string): Promise<Survey | null>;
  /**
   * Makes a closed import the library and forgets its parts, all of it or nothing. False, and
   * nothing is written, if it is gone or if the library is empty no longer.
   */
  move(id: string, now: Date): Promise<boolean>;
  /** Forgets what is waiting, or only what was begun before a time. */
  forget(before?: Date): Promise<void>;
};

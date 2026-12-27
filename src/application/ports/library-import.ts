import type { ExportList } from '#domain/export-file.ts';
import type { ExportAbout } from '#domain/library-export.ts';
import type { ImportCounts, ImportPart } from '#domain/library-import.ts';

export type ImportAbout = ExportAbout & { counts: ImportCounts };

export type Survey = {
  about: ImportAbout;
  held: Record<ExportList, number>;
  /** How many rows a database will count as written, which a day's limit is about. */
  rowsToWrite: number;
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
  /** The import whose parts are waiting, and the one that became the library in the last day. */
  find(): Promise<{ waiting: string | null; finished: string | null }>;
  /** Forgets whatever was waiting. */
  start(id: string, about: ImportAbout, now: Date): Promise<void>;
  /** `gone` if this import is no longer the one that takes parts, and `full` if it would hold too much. */
  addPart(part: ImportPart, now: Date): Promise<'added' | 'gone' | 'full'>;
  /** From then on it takes no more parts, so that what was checked is what is moved. */
  close(id: string): Promise<boolean>;
  /** Looks at a closed import as a whole. No ID in it may come after `latestId`. */
  survey(id: string, latestId: string): Promise<Survey | null>;
  /** After a survey that found nothing wrong. Nothing else opens the way to `move`. */
  approve(id: string): Promise<boolean>;
  /**
   * Makes an approved import the library and forgets its parts, all of it or nothing. False, and
   * nothing is written, if it is not there as such or if the library is empty no longer.
   */
  move(id: string, now: Date): Promise<boolean>;
  /** Forgets the parts of one import. That it became the library is remembered. */
  forget(id: string): Promise<void>;
  /** Forgets what was begun before a time, and that an import was done before it. */
  forgetOld(before: Date): Promise<void>;
};

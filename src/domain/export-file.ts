/* Kept apart from the schemas, so that a screen can use them without the schema library. */

export const EXPORT_FORMAT = 'counterfoil-library';

/** The lists of the file, in its order. None comes before what its records point to. */
export const exportLists = [
  'titles',
  'stubs',
  'viewings',
  'suggestions',
  'tasteRules',
  'changes',
] as const;
export type ExportList = (typeof exportLists)[number];

/** Far more than a library of thousands of titles takes, and far less than a database may hold. */
export const MAX_IMPORT_BYTES = 100_000_000;

/** Of JSON in one part. Checking more than this could take the server too long at once. */
export const IMPORT_PART_LENGTH = 45_000;

/**
 * More than a file of the most bytes can need, so that it is the bytes that are too many. Of two
 * parts that follow each other one is more than half full, or the second had gone into the first.
 */
export const MAX_IMPORT_PARTS = 5_000;

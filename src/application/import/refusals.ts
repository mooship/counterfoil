import type { ErrorCode } from '../error.ts';

/** Why a file is not taken in. Nothing was written to the library, whichever it is. */
export type ImportRefusal = Extract<
  ErrorCode,
  | 'import_unknown_file'
  | 'import_too_new'
  | 'import_damaged'
  | 'import_too_big'
  | 'import_gone'
  | 'library_not_empty'
  | 'passkey_refused'
>;

import { MAX_IMPORT_PARTS } from '#domain/export-file.ts';
import type { ImportPart } from '#domain/library-import.ts';
import type { ImportRefusal } from './refusals.ts';
import type { ImportPorts } from './start-import.ts';

const refusals = { gone: 'import_gone', full: 'import_too_big' } as const;

/** Keeps a part that has been read by the rules of the library. Undefined if it was kept. */
export async function addPart(
  { imports, now }: ImportPorts,
  part: ImportPart,
): Promise<ImportRefusal | undefined> {
  if (part.number > MAX_IMPORT_PARTS) return 'import_too_big';
  const result = await imports.addPart(part, now());
  return result === 'added' ? undefined : refusals[result];
}

import { EXPORT_FORMAT } from '#domain/export-file.ts';
import { EXPORT_VERSION, exportAboutSchema } from '#domain/library-export.ts';
import { importCountsSchema } from '#domain/library-import.ts';
import type { LibraryImport } from '../ports/library-import.ts';
import type { NewId } from '../ports/new-id.ts';
import type { ImportRefusal } from './refusals.ts';

export type ImportPorts = { imports: LibraryImport; newId: NewId; now: () => Date };

/** Whether this can be a file of ours at all, before anything else about it is asked. */
function versionOf(about: unknown): number | undefined {
  const { format, version } = (about ?? {}) as { format?: unknown; version?: unknown };
  const isOurs = format === EXPORT_FORMAT && Number.isInteger(version) && Number(version) >= 1;
  return isOurs ? Number(version) : undefined;
}

/**
 * Begins with what a file says of itself. Its records follow in parts, which wait beside the
 * library until the owner has seen what they are.
 */
export async function startImport(
  { imports, newId, now }: ImportPorts,
  file: { about?: unknown; counts?: unknown },
): Promise<{ ok: true; id: string } | { ok: false; code: ImportRefusal }> {
  const version = versionOf(file.about);
  if (version === undefined) return { ok: false, code: 'import_unknown_file' };
  if (version > EXPORT_VERSION) return { ok: false, code: 'import_too_new' };
  const about = exportAboutSchema.safeParse(file.about);
  const counts = importCountsSchema.safeParse(file.counts);
  if (!about.success || !counts.success) return { ok: false, code: 'import_damaged' };
  if (!(await imports.isLibraryEmpty())) return { ok: false, code: 'library_not_empty' };

  const id = newId();
  await imports.start(id, { ...about.data, counts: counts.data }, now());
  return { ok: true, id };
}

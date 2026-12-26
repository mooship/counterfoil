import type { ImportPorts } from './start-import.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

/** What waits is a second copy of somebody's library, so one that was left behind does not stay. */
export const forgetOldImport = ({ imports, now }: Pick<ImportPorts, 'imports' | 'now'>) =>
  imports.forgetOld(new Date(now().getTime() - DAY_MS));

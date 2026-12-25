import { git } from '../migrations/history.ts';

function succeeds(folder: string, ...args: string[]): boolean {
  try {
    git(folder, ...args);
    return true;
  } catch {
    return false;
  }
}

/** What Git knows about the commits that this folder has. */
export function createRepository(folder: string) {
  const contains = (commit: string, earlier: string) =>
    succeeds(folder, 'merge-base', '--is-ancestor', earlier, commit);
  return {
    folder,
    contains,
    head: () => git(folder, 'rev-parse', 'HEAD').trim(),
    relationTo(live: string, head: string) {
      if (live === head) return 'same';
      if (contains(head, live)) return 'newer';
      return contains(live, head) ? 'older' : 'unrelated';
    },
    changedFiles: (from: string, to: string) =>
      // Without renames, a file that moved to a folder without effect still counts where it was.
      git(folder, 'diff', '--name-only', '--no-renames', '-z', from, to)
        .split('\0')
        .filter(Boolean),
  };
}

export type Repository = ReturnType<typeof createRepository>;

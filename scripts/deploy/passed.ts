import type { Storage } from './cloudflare.ts';
import type { LiveVersion } from './live-version.ts';

const KEY = 'passed';

/**
 * The last version that went live and passed its checks. Cloudflare knows only what is
 * live, and a run can be cut off between the two. It is kept beside the backups, which
 * neither the app nor GitHub's logs can reach.
 */
export async function readPassed(storage: Storage): Promise<LiveVersion | undefined> {
  const text = await storage.get(KEY);
  return text === undefined ? undefined : (JSON.parse(text) as LiveVersion);
}

export const recordPassed = (storage: Storage, version: LiveVersion): Promise<void> =>
  storage.put(KEY, JSON.stringify(version));

/** The same code, though a secret changed in the dashboard since then makes another version of it. */
export const isSameCode = (one: LiveVersion, other: LiveVersion | undefined): boolean =>
  one.commit === other?.commit && one.settings === other.settings;

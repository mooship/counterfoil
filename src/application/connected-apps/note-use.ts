import type { ConnectedApp, ConnectedAppStore } from '../ports/connected-apps.ts';

/** So that an app in use costs one write an hour and not one for each request. */
const NOTE_AFTER_MS = 60 * 60 * 1000;

export async function noteUse(
  apps: Pick<ConnectedAppStore, 'recordUse'>,
  { id, lastUsedAt }: ConnectedApp,
  now: Date,
): Promise<void> {
  if (lastUsedAt && now.getTime() - lastUsedAt.getTime() < NOTE_AFTER_MS) return;
  await apps.recordUse(id, now);
}

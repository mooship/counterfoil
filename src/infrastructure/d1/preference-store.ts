import { drizzle } from 'drizzle-orm/d1';
import type { PreferenceStore } from '#application/ports/preferences.ts';
import { preferencesSchema } from '#domain/preferences.ts';
import { withSafeErrors } from './safe-errors.ts';
import { preferences } from './schema.ts';

export function createD1PreferenceStore(d1: D1Database): PreferenceStore {
  const db = drizzle(d1);
  return withSafeErrors<PreferenceStore>({
    async read() {
      const row = await db.select().from(preferences).get();
      // Null, or a zone that the server does not know, leaves it to the environment.
      const { data } = preferencesSchema.safeParse({ timeZone: row?.timeZone });
      return data ?? null;
    },

    async save({ timeZone }, now) {
      await db
        .insert(preferences)
        .values({ id: 'owner', timeZone, createdAt: now, updatedAt: now })
        .onConflictDoUpdate({ target: preferences.id, set: { timeZone, updatedAt: now } });
    },
  });
}

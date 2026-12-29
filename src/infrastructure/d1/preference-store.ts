import { drizzle } from 'drizzle-orm/d1';
import type { PreferenceStore } from '#application/ports/preferences.ts';
import { preferencesSchema } from '#domain/preferences.ts';
import { emptiedSince } from './library-deletion.ts';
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
      // Nothing, if the library was deleted at or after `now`.
      await d1
        .prepare(
          `INSERT INTO preferences (id, time_zone, created_at, updated_at)
          SELECT 'owner', ?1, ?2, ?2 WHERE NOT EXISTS (${emptiedSince.replace('?', '?2')})
          ON CONFLICT (id) DO UPDATE
          SET time_zone = excluded.time_zone, updated_at = excluded.updated_at`,
        )
        .bind(timeZone, now.getTime())
        .run();
    },
  });
}

import type { LibraryDeletion } from '#application/ports/library-deletion.ts';
import { withSafeErrors } from './safe-errors.ts';

/** What goes, children first, as no foreign key cascades. */
export const deletedTables = [
  // Before what it indexes, so that the triggers on the rest find no row to write again.
  'title_search_rows',
  'viewings',
  'stub_tags',
  'stubs',
  'tags',
  'suggestions',
  'title_genres',
  'genres',
  'title_external_ids',
  'seasons',
  'season_refreshes',
  'titles',
  'taste_rules',
  'preferences',
  'changes',
  'idempotency_keys',
  'import_parts',
  'scheduled_jobs',
  'connected_apps',
  // Last, because every step asks whether the owner's session is still open.
  'sessions',
];

/** What stays: the way back in, what stops a proof being used twice, and counts and times. */
export const keptTables = [
  'passkeys',
  'used_challenges',
  'used_setup_tokens',
  'setup_reopenings',
  'recent_registrations',
  'backup_records',
  'deletions',
];

/** As migration 0001 made it, which a test holds it against. It alone lets the history go. */
const CHANGES_ARE_KEPT = `CREATE TRIGGER changes_no_delete BEFORE DELETE ON changes BEGIN
	SELECT RAISE(ABORT, 'changes are append-only, except for undone_at');
END`;

const isOpen = 'EXISTS (SELECT 1 FROM sessions WHERE id = ?1 AND expires_at > ?2)';

/**
 * A row if the library was emptied at or after the time that is bound, which is when a
 * request began. What such a request still writes would fill the empty library again, so the
 * statements that could say this, in the batch that writes. The time of the deletion is the
 * database's and that of the request the Worker's, and Cloudflare keeps both right.
 */
export const emptiedSince = 'SELECT 1 FROM deletions WHERE deleted_at >= ?';

export function createD1LibraryDeletion(d1: D1Database): LibraryDeletion {
  return withSafeErrors<LibraryDeletion>({
    async deleteEverything(id, { sessionId, now }) {
      const session = [sessionId, now.getTime()] as const;
      const empty = (table: string) =>
        d1.prepare(`DELETE FROM ${table} WHERE ${isOpen}`).bind(...session);
      const before = deletedTables.slice(0, -1).flatMap((table) => {
        if (table !== 'changes') return [empty(table)];
        // A batch is one transaction, so the history is never without its trigger.
        return [
          d1.prepare('DROP TRIGGER changes_no_delete'),
          empty(table),
          d1.prepare(CHANGES_ARE_KEPT),
        ];
      });

      const results = await d1.batch([
        empty('title_search'),
        ...before,
        // Or the index would go on holding the words, marked as deleted.
        d1.prepare("INSERT INTO title_search (title_search) VALUES ('rebuild')"),
        // By the database's own clock, as the weekly run compares it with when backups were read.
        d1
          .prepare(
            `INSERT INTO deletions (id, deleted_at)
            SELECT ?3, CAST(unixepoch('subsec') * 1000 AS INTEGER) WHERE ${isOpen}
            RETURNING id`,
          )
          .bind(...session, id),
        empty('sessions'),
      ]);
      return results.at(-2)?.results.length === 1;
    },
  });
}

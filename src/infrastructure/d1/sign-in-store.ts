import { and, asc, desc, eq, gt, lte, type SQL, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import type {
  Passkey,
  Session,
  SessionUse,
  SetupUse,
  SignInStore,
} from '#application/ports/sign-in-store.ts';
import { withSafeErrors } from './safe-errors.ts';
import {
  connectedApps,
  deletions,
  passkeys,
  sessions,
  setupReopenings,
  usedChallenges,
  usedSetupTokens,
} from './schema.ts';

/** Far more than one person needs. The newest come first, because the IDs sort by time. */
const MOST_LISTED = 100;

function toPasskey({ updatedAt: _updatedAt, ...passkey }: typeof passkeys.$inferSelect): Passkey {
  return passkey;
}

function toSession({ tokenHash: _tokenHash, ...session }: typeof sessions.$inferSelect): Session {
  return session;
}

const setupIsOpen = ({ tokenHash, now, reopenedAfter }: SetupUse) => sql`(
  NOT EXISTS (SELECT 1 FROM passkeys)
  OR EXISTS (SELECT 1 FROM setup_reopenings
    WHERE created_at > ${reopenedAfter.getTime()} AND created_at <= ${now.getTime()})
) AND NOT EXISTS (SELECT 1 FROM used_setup_tokens WHERE token_hash = ${tokenHash})`;

const isOpenSession = ({ sessionId, now }: SessionUse) =>
  sql`EXISTS (SELECT 1 FROM sessions WHERE id = ${sessionId} AND expires_at > ${now.getTime()})`;

const isNotTheLast = sql`(SELECT count(*) FROM passkeys) > 1`;

export function createD1SignInStore(d1: D1Database): SignInStore {
  const db = drizzle(d1);

  /**
   * The condition and the new row are one statement, so nothing can come between
   * them. The values are in the order of the table's columns.
   */
  const insertPasskey = (passkey: Passkey, condition: SQL) =>
    db
      .insert(passkeys)
      .select(
        sql`SELECT ${passkey.id}, ${passkey.name}, ${passkey.credentialId}, ${passkey.publicKey},
          ${passkey.counter}, ${JSON.stringify(passkey.transports)}, NULL,
          ${passkey.createdAt.getTime()}, ${passkey.createdAt.getTime()}
        WHERE ${condition}`,
      )
      .onConflictDoNothing()
      .returning({ id: passkeys.id });

  return withSafeErrors<SignInStore>({
    async recordChallengeUse(challenge, expiresAt, now) {
      const [, used] = await db.batch([
        db.delete(usedChallenges).where(lte(usedChallenges.expiresAt, now)),
        db
          .insert(usedChallenges)
          // Not one that has expired since it was checked, whose use may just have been cleared away.
          .select(
            sql`SELECT ${challenge}, ${expiresAt.getTime()}, ${now.getTime()}
              WHERE ${expiresAt.getTime()} > ${now.getTime()}`,
          )
          .onConflictDoNothing()
          .returning({ challenge: usedChallenges.challenge }),
      ]);
      return used.length === 1;
    },

    async isSetupOpen(use) {
      const row = await db.get<{ open: number }>(sql`SELECT (${setupIsOpen(use)}) AS open`);
      return row?.open === 1;
    },

    async addFirstPasskey(passkey, use) {
      // A batch cannot branch, so the later steps look for the passkey that the first one added.
      const isAdded = sql`EXISTS (SELECT 1 FROM passkeys WHERE id = ${passkey.id})`;
      const [added] = await db.batch([
        insertPasskey(passkey, setupIsOpen(use)),
        db
          .insert(usedSetupTokens)
          .select(sql`SELECT ${use.tokenHash}, ${use.now.getTime()} WHERE ${isAdded}`),
        db.delete(setupReopenings).where(isAdded),
      ]);
      return added.length === 1;
    },

    async addPasskey(passkey, by) {
      const added = await insertPasskey(passkey, isOpenSession(by));
      return added.length === 1;
    },

    async findPasskey(credentialId) {
      const row = await db
        .select()
        .from(passkeys)
        .where(eq(passkeys.credentialId, credentialId))
        .get();
      return row ? toPasskey(row) : null;
    },

    async listPasskeys() {
      const rows = await db.select().from(passkeys).orderBy(desc(passkeys.id)).limit(MOST_LISTED);
      return rows.map(toPasskey);
    },

    async recordPasskeyUse(id, counter, now) {
      // Many authenticators never count, and always say 0.
      const { meta } = await db
        .update(passkeys)
        .set({ counter, lastUsedAt: now, updatedAt: now })
        .where(
          and(
            eq(passkeys.id, id),
            sql`(${passkeys.counter} < ${counter} OR (${passkeys.counter} = 0 AND ${counter} = 0))`,
          ),
        );
      return meta.changes === 1;
    },

    async deletePasskey(id, by) {
      const [, deleted, remaining, stillOpen] = await db.batch([
        // The passkey goes first, as its sessions may include the one that asks for this.
        db.run(sql`PRAGMA defer_foreign_keys = ON`),
        db
          .delete(passkeys)
          .where(and(eq(passkeys.id, id), isNotTheLast, isOpenSession(by)))
          .returning({ id: passkeys.id }),
        db.select({ id: passkeys.id }).from(passkeys).where(eq(passkeys.id, id)),
        db
          .select({ id: sessions.id })
          .from(sessions)
          .where(and(eq(sessions.id, by.sessionId), gt(sessions.expiresAt, by.now))),
        db
          .delete(sessions)
          .where(
            and(
              eq(sessions.passkeyId, id),
              sql`NOT EXISTS (SELECT 1 FROM passkeys WHERE id = ${id})`,
            ),
          ),
      ]);
      if (deleted.length > 0) return 'deleted';
      if (stillOpen.length === 0) return 'not_signed_in';
      return remaining.length > 0 ? 'last_passkey' : 'not_found';
    },

    async addSession(session, tokenHash) {
      await db.batch([
        db.delete(sessions).where(lte(sessions.expiresAt, session.createdAt)),
        // Lapsed connections go here too, or one might stay until another app is approved.
        db.delete(connectedApps).where(lte(connectedApps.expiresAt, session.createdAt)),
        db.insert(sessions).values({ ...session, tokenHash }),
      ]);
    },

    async findSession(tokenHash, now) {
      const row = await db
        .select()
        .from(sessions)
        .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)))
        .get();
      return row ? toSession(row) : null;
    },

    async renewSession({ id, expiresAt, updatedAt }) {
      await db
        .update(sessions)
        .set({ expiresAt, updatedAt })
        .where(and(eq(sessions.id, id), gt(sessions.expiresAt, updatedAt)));
    },

    async listSessions(now) {
      const rows = await db
        .select()
        .from(sessions)
        .where(gt(sessions.expiresAt, now))
        .orderBy(desc(sessions.id))
        .limit(MOST_LISTED);
      return rows.map(toSession);
    },

    async deleteSession(id, by) {
      const { meta } = await db.delete(sessions).where(and(eq(sessions.id, id), isOpenSession(by)));
      return meta.changes === 1;
    },

    async readLibraryMarks() {
      const [setups, emptied] = await db.batch([
        db
          .select()
          .from(usedSetupTokens)
          .orderBy(asc(usedSetupTokens.createdAt), asc(usedSetupTokens.tokenHash))
          .limit(1),
        db
          .select({ id: deletions.id })
          .from(deletions)
          .orderBy(desc(deletions.deletedAt), desc(deletions.id))
          .limit(1),
      ]);
      const [first] = setups;
      return {
        firstSetup: first ? { tokenHash: first.tokenHash, usedAt: first.createdAt } : null,
        lastDeletionId: emptied[0]?.id ?? null,
      };
    },
  });
}

import { and, desc, eq, gt, lte, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import type {
  ChallengeUse,
  Passkey,
  Session,
  SetupUse,
  SignInStore,
} from '#application/ports/sign-in-store.ts';
import { withSafeErrors } from './safe-errors.ts';
import { authChallenges, passkeys, sessions, setupReopenings } from './schema.ts';

/** Far more than one person needs. */
const MOST_LISTED = 100;

function toPasskey({
  updatedAt: _updatedAt,
  setupTokenHash: _setupTokenHash,
  ...passkey
}: typeof passkeys.$inferSelect): Passkey {
  return passkey;
}

function toSession({ tokenHash: _tokenHash, ...session }: typeof sessions.$inferSelect): Session {
  return session;
}

const setupIsOpen = ({ tokenHash, reopenedAfter }: SetupUse) => sql`(
  NOT EXISTS (SELECT 1 FROM passkeys)
  OR EXISTS (SELECT 1 FROM setup_reopenings WHERE created_at > ${reopenedAfter.getTime()})
) AND NOT EXISTS (SELECT 1 FROM passkeys WHERE setup_token_hash = ${tokenHash})`;

const isNotTheLast = sql`(SELECT count(*) FROM passkeys) > 1`;

export function createD1SignInStore(d1: D1Database): SignInStore {
  const db = drizzle(d1);

  /**
   * The condition and the new row are one statement, so nothing can come between
   * them. The values are in the order of the table's columns.
   */
  const insertPasskey = (passkey: Passkey, setupTokenHash: string | null, condition = sql`1`) =>
    db
      .insert(passkeys)
      .select(
        sql`SELECT ${passkey.id}, ${passkey.name}, ${passkey.credentialId}, ${passkey.publicKey},
          ${passkey.counter}, ${JSON.stringify(passkey.transports)}, ${setupTokenHash}, NULL,
          ${passkey.createdAt.getTime()}, ${passkey.createdAt.getTime()}
        WHERE ${condition}`,
      )
      .onConflictDoNothing()
      .returning({ id: passkeys.id });

  return withSafeErrors<SignInStore>({
    async saveChallenge(use: ChallengeUse, times) {
      await db.batch([
        db.delete(authChallenges).where(lte(authChallenges.expiresAt, times.createdAt)),
        db.insert(authChallenges).values({ ...use, ...times }),
      ]);
    },

    async takeChallenge({ challenge, purpose, sessionId }, now) {
      // One statement, so of two requests at the same moment only one gets the row.
      const taken = await db
        .delete(authChallenges)
        .where(eq(authChallenges.challenge, challenge))
        .returning()
        .get();
      return (
        taken !== undefined &&
        taken.purpose === purpose &&
        taken.sessionId === sessionId &&
        taken.expiresAt > now
      );
    },

    async isSetupOpen(use) {
      const row = await db.get<{ open: number }>(sql`SELECT (${setupIsOpen(use)}) AS open`);
      return row?.open === 1;
    },

    async addFirstPasskey(passkey, use) {
      const [added] = await db.batch([
        insertPasskey(passkey, use.tokenHash, setupIsOpen(use)),
        db
          .delete(setupReopenings)
          .where(sql`EXISTS (SELECT 1 FROM passkeys WHERE id = ${passkey.id})`),
      ]);
      return added.length === 1;
    },

    async addPasskey(passkey) {
      const added = await insertPasskey(passkey, null);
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
      const rows = await db
        .select()
        .from(passkeys)
        .orderBy(desc(passkeys.createdAt), desc(passkeys.id))
        .limit(MOST_LISTED);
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

    async deletePasskey(id) {
      const [, deleted, remaining] = await db.batch([
        db.delete(sessions).where(and(eq(sessions.passkeyId, id), isNotTheLast)),
        db
          .delete(passkeys)
          .where(and(eq(passkeys.id, id), isNotTheLast))
          .returning({ id: passkeys.id }),
        db.select({ id: passkeys.id }).from(passkeys).where(eq(passkeys.id, id)),
      ]);
      if (deleted.length > 0) return 'deleted';
      return remaining.length > 0 ? 'last_passkey' : 'not_found';
    },

    async addSession(session, tokenHash) {
      await db.batch([
        db.delete(sessions).where(lte(sessions.expiresAt, session.createdAt)),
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
      await db.update(sessions).set({ expiresAt, updatedAt }).where(eq(sessions.id, id));
    },

    async listSessions(now) {
      const rows = await db
        .select()
        .from(sessions)
        .where(gt(sessions.expiresAt, now))
        .orderBy(desc(sessions.createdAt), desc(sessions.id))
        .limit(MOST_LISTED);
      return rows.map(toSession);
    },

    async deleteSession(id) {
      const { meta } = await db.delete(sessions).where(eq(sessions.id, id));
      return meta.changes === 1;
    },
  });
}

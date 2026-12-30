import { and, desc, eq, gt, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/d1';
import {
  CONNECTION_LIFE_MS,
  type ConnectedApp,
  type ConnectedAppStore,
} from '#application/ports/connected-apps.ts';
import { withSafeErrors } from './safe-errors.ts';
import { connectedApps, recentRegistrations } from './schema.ts';

/** Far more than one person needs. The newest come first, because the IDs sort by time. */
const MOST_LISTED = 100;

function toApp({
  updatedAt: _updatedAt,
  refreshTokenHash: kept,
  ...app
}: typeof connectedApps.$inferSelect): ConnectedApp {
  const [refreshTokenHash = null, refreshTokenKey = null] = kept?.split(' ') ?? [];
  return { ...app, refreshTokenHash, refreshTokenKey };
}

export function createD1ConnectedAppStore(d1: D1Database): ConnectedAppStore {
  const db = drizzle(d1);
  /** Approved no earlier than this is still within its life. */
  const oldestApproval = (now: Date) => new Date(now.getTime() - CONNECTION_LIFE_MS);
  const isCurrent = (now: Date) =>
    and(gt(connectedApps.expiresAt, now), gt(connectedApps.createdAt, oldestApproval(now)));
  const isConnected = (id: string, now: Date) => and(eq(connectedApps.id, id), isCurrent(now));

  return withSafeErrors<ConnectedAppStore>({
    async add(app, by) {
      const now = by.now.getTime();
      const [, added] = await db.batch([
        db
          .delete(connectedApps)
          .where(
            or(
              lte(connectedApps.expiresAt, by.now),
              lte(connectedApps.createdAt, oldestApproval(by.now)),
            ),
          ),
        // One statement, so that the session cannot end in between. In the order of the columns.
        db
          .insert(connectedApps)
          .select(
            sql`SELECT ${app.id}, ${app.clientId}, ${app.clientName}, ${app.redirectHost},
              ${JSON.stringify(app.scopes)}, NULL, NULL, NULL, ${app.expiresAt.getTime()},
              ${app.createdAt.getTime()}, ${app.createdAt.getTime()}
              WHERE EXISTS (SELECT 1 FROM sessions WHERE id = ${by.sessionId} AND expires_at > ${now})`,
          )
          .returning({ id: connectedApps.id }),
      ]);
      return added.length === 1;
    },

    async find(id, now) {
      const row = await db.select().from(connectedApps).where(isConnected(id, now)).get();
      return row ? toApp(row) : null;
    },

    async list(now) {
      const rows = await db
        .select()
        .from(connectedApps)
        .where(isCurrent(now))
        .orderBy(desc(connectedApps.id))
        .limit(MOST_LISTED);
      // When it ends if it is used, which its life cuts short. `find` gives the time as stored,
      // which `renew` compares with.
      return rows.map(toApp).map((app) => ({
        ...app,
        expiresAt: new Date(
          Math.min(app.expiresAt.getTime(), app.createdAt.getTime() + CONNECTION_LIFE_MS),
        ),
      }));
    },

    async connect(id, { now, expiresAt }) {
      const { meta } = await db
        .update(connectedApps)
        .set({ connectedAt: now, expiresAt, updatedAt: now })
        .where(and(isConnected(id, now), isNull(connectedApps.connectedAt)));
      return meta.changes === 1;
    },

    async renew(id, seen, { now, expiresAt }) {
      const { meta } = await db
        .update(connectedApps)
        .set({ expiresAt, updatedAt: now })
        .where(
          and(
            isConnected(id, now),
            isNotNull(connectedApps.connectedAt),
            eq(connectedApps.expiresAt, seen),
          ),
        );
      return meta.changes === 1;
    },

    async keepRefreshToken(id, expiresAt, { refreshTokenHash, refreshTokenKey }) {
      const { meta } = await db
        .update(connectedApps)
        .set({
          refreshTokenHash: refreshTokenKey
            ? `${refreshTokenHash} ${refreshTokenKey}`
            : refreshTokenHash,
        })
        .where(and(eq(connectedApps.id, id), eq(connectedApps.expiresAt, expiresAt)));
      return meta.changes === 1;
    },

    async recordUse(id, now) {
      await db
        .update(connectedApps)
        .set({ lastUsedAt: now, updatedAt: now })
        .where(eq(connectedApps.id, id));
    },

    async remove(id) {
      const { meta } = await db.delete(connectedApps).where(eq(connectedApps.id, id));
      return meta.changes === 1;
    },

    async countRegistration({ now, since, most }) {
      const [, counted] = await db.batch([
        db.delete(recentRegistrations).where(lte(recentRegistrations.createdAt, since)),
        db
          .insert(recentRegistrations)
          .values({ id: 'recent', count: 1, createdAt: now, updatedAt: now })
          .onConflictDoUpdate({
            target: recentRegistrations.id,
            set: { count: sql`${recentRegistrations.count} + 1`, updatedAt: now },
            // Once it is full nothing is written, however many more ask.
            setWhere: sql`${recentRegistrations.count} < ${most}`,
          })
          .returning({ count: recentRegistrations.count }),
      ]);
      return counted.length === 1;
    },
  });
}

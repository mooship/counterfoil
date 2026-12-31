import { and, asc, eq } from 'drizzle-orm';
import { type DrizzleD1Database, drizzle } from 'drizzle-orm/d1';
import type { JobState, Jobs } from '#application/ports/jobs.ts';
import { jobRunSchema } from '#domain/scheduled-job.ts';
import { withSafeErrors } from './safe-errors.ts';
import { scheduledJobs } from './schema.ts';

/** Gives a row back only if the state was still the one that was seen. */
export function saveJob(db: DrizzleD1Database, state: JobState, seen: string, now: Date) {
  return db
    .update(scheduledJobs)
    .set({ ...state, updatedAt: now })
    .where(and(eq(scheduledJobs.name, state.name), eq(scheduledJobs.stepId, seen)))
    .returning({ name: scheduledJobs.name });
}

export function createD1JobStore(d1: D1Database): Jobs {
  const db = drizzle(d1);
  return withSafeErrors<Jobs>({
    async find(name) {
      const row = await db.select().from(scheduledJobs).where(eq(scheduledJobs.name, name)).get();
      if (!row) return null;
      const { stepId, position, stepsBegun } = row;
      return { ...jobRunSchema.parse(row), stepId, position, stepsBegun };
    },

    async findSavedAt(name) {
      const row = await db
        .select({ updatedAt: scheduledJobs.updatedAt })
        .from(scheduledJobs)
        .where(eq(scheduledJobs.name, name))
        .get();
      return row?.updatedAt ?? null;
    },

    async save(state, seen, now) {
      const saved =
        seen === null
          ? await db
              .insert(scheduledJobs)
              .values({ ...state, createdAt: now, updatedAt: now })
              .onConflictDoNothing()
              .returning({ name: scheduledJobs.name })
          : await saveJob(db, state, seen, now);
      return saved.length === 1;
    },

    async noteError(name, errorCode, now) {
      await db
        .update(scheduledJobs)
        .set({ errorCode, updatedAt: now })
        .where(eq(scheduledJobs.name, name));
    },

    async listRuns() {
      const rows = await db.select().from(scheduledJobs).orderBy(asc(scheduledJobs.name));
      // One that a newer version wrote, and then was rolled back, is left out.
      return rows.flatMap((row) =>
        jobRunSchema.shape.name.safeParse(row.name).success ? [jobRunSchema.parse(row)] : [],
      );
    },
  });
}

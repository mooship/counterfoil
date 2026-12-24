import type { JobErrorCode, JobName } from '#domain/scheduled-job.ts';
import type { Jobs } from './ports/jobs.ts';

export type ScheduledJob = {
  name: JobName;
  /** Does one small part of the work, and answers false if there is none. */
  step: () => Promise<boolean>;
};

/**
 * Gives one run of the Worker to the first job that has something to do, so that its limits
 * hold for one step. A job that breaks off says so in its own state, and does not hold up
 * the jobs after it.
 */
export async function runNextJob(
  scheduled: readonly ScheduledJob[],
  { jobs, now }: { jobs: Jobs; now: () => Date },
): Promise<JobErrorCode | null> {
  let errorCode: JobErrorCode | null = null;
  for (const { name, step } of scheduled) {
    try {
      if (await step()) break;
    } catch {
      errorCode = 'internal';
      // If the database is what failed, only the log can say so.
      await jobs.noteError(name, errorCode, now()).catch(() => {});
    }
  }
  return errorCode;
}

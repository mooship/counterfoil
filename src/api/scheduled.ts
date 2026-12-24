import type { Jobs } from '#application/ports/jobs.ts';
import { runNextJob, type ScheduledJob } from '#application/run-next-job.ts';
import type { LogEntry } from './api.ts';
import { failureStatus } from './failure.ts';

type ScheduleOptions = {
  /** Undefined if the configuration is not valid, and then nothing runs. */
  schedule: { jobs: Jobs; scheduled: readonly ScheduledJob[] } | undefined;
  log: (entry: LogEntry) => void;
  now: () => number;
  newRequestId: () => string;
};

/** Answers the one cron trigger, and logs it as if it were a request to a route of its own. */
export function createScheduledHandler({ schedule, log, now, newRequestId }: ScheduleOptions) {
  return async (): Promise<void> => {
    const startedAt = now();
    const errorCode = schedule
      ? await runNextJob(schedule.scheduled, { jobs: schedule.jobs, now: () => new Date(now()) })
      : 'misconfigured';
    log({
      requestId: newRequestId(),
      route: 'scheduled',
      status: errorCode ? failureStatus(errorCode) : 200,
      durationMs: now() - startedAt,
      ...(errorCode && { errorCode }),
    });
  };
}

import type { Jobs } from '#application/ports/jobs.ts';
import { runNextJob, type ScheduledJob } from '#application/run-next-job.ts';
import type { LogEntry } from './api.ts';
import { statuses } from './failure.ts';

type ScheduleOptions = {
  /** Undefined if the configuration is not valid, and then nothing runs. */
  schedule:
    | {
        jobs: Jobs;
        scheduled: readonly ScheduledJob[];
        /** Done at every run, as it is no work if there is nothing to tidy. */
        tidy: () => Promise<void>;
      }
    | undefined;
  log: (entry: LogEntry) => void;
  now: () => number;
  newRequestId: () => string;
};

/** Answers the one cron trigger, and logs it as if it were a request to a route of its own. */
export function createScheduledHandler({ schedule, log, now, newRequestId }: ScheduleOptions) {
  return async (): Promise<void> => {
    const startedAt = now();
    let errorCode: 'internal' | 'misconfigured' | null = 'misconfigured';
    if (schedule) {
      const { scheduled, jobs, tidy } = schedule;
      const isTidy = await tidy().then(
        () => true,
        () => false,
      );
      errorCode = await runNextJob(scheduled, { jobs, now: () => new Date(now()) });
      if (!isTidy) errorCode = 'internal';
    }
    log({
      requestId: newRequestId(),
      route: 'scheduled',
      status: errorCode ? statuses[errorCode] : 200,
      durationMs: now() - startedAt,
      ...(errorCode && { errorCode }),
    });
  };
}

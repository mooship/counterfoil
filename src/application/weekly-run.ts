import type { JobErrorCode, JobName } from '#domain/scheduled-job.ts';
import type { JobState, Jobs } from './ports/jobs.ts';
import type { NewId } from './ports/new-id.ts';

const WEEK_MILLISECONDS = 7 * 24 * 60 * 60 * 1000;

export type JobPorts = { jobs: Jobs; newId: NewId; now: () => Date };

/**
 * A week from the start of the last run, whichever way the clock has gone. If a wrong clock
 * once put that start in the far future, the job would otherwise wait until then.
 */
function isDue({ startedAt }: JobState, now: Date): boolean {
  return Math.abs(now.getTime() - startedAt.getTime()) >= WEEK_MILLISECONDS;
}

/**
 * Begins the next step of a job that has work to do once a week: of the run that is under
 * way, or of a new one if it is time. Null if there is nothing to do, which costs one read,
 * or if another step has just begun.
 *
 * It is written down before the work starts, so that of two steps at the same moment one
 * goes on, and so that a step which was cut short, even by the platform, is noticed by the
 * next. That one finds `stepsBegun` above one, and can do less or pass something over.
 */
export async function beginStep(
  { jobs, newId, now }: JobPorts,
  name: JobName,
): Promise<JobState | null> {
  const last = await jobs.find(name);
  const at = now();
  if (last?.finishedAt && !isDue(last, at)) return null;
  const run =
    last && !last.finishedAt
      ? last
      : {
          name,
          startedAt: at,
          finishedAt: null,
          position: null,
          stepsBegun: 0,
          done: 0,
          failed: 0,
          errorCode: null,
        };
  const step = { ...run, stepId: newId(), stepsBegun: run.stepsBegun + 1 };
  return (await jobs.save(step, last?.stepId ?? null, at)) ? step : null;
}

/**
 * Where the job is once a step has done its part, to be saved with what it did. A step that
 * did not get past the position it began at counts as one that was cut short does.
 */
export function completeStep(
  step: JobState,
  made: {
    position: string | null;
    done: number;
    failed: number;
    isLast: boolean;
    errorCode: JobErrorCode | null;
  },
  { newId, now }: Pick<JobPorts, 'newId' | 'now'>,
): JobState {
  return {
    ...step,
    stepId: newId(),
    stepsBegun: made.position === step.position && !made.isLast ? step.stepsBegun : 0,
    position: made.position,
    done: step.done + made.done,
    failed: step.failed + made.failed,
    finishedAt: made.isLast ? now() : null,
    errorCode: made.errorCode ?? step.errorCode,
  };
}

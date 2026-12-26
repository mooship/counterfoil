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

/** A run in which nothing has been done yet. */
const newRun = (name: JobName, at: Date, position: string | null) => ({
  ...{ name, startedAt: at, finishedAt: null, position },
  ...{ stepsBegun: 0, done: 0, failed: 0, errorCode: null },
});

/** Writes down that a step has begun, and gives null if another began just before. */
async function openStep(
  { jobs, newId }: JobPorts,
  { run, last, at }: { run: Omit<JobState, 'stepId'>; last: JobState | null; at: Date },
): Promise<JobState | null> {
  const step = { ...run, stepId: newId(), stepsBegun: run.stepsBegun + 1 };
  return (await jobs.save(step, last?.stepId ?? null, at)) ? step : null;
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
export async function beginStep(ports: JobPorts, name: JobName): Promise<JobState | null> {
  const last = await ports.jobs.find(name);
  const at = ports.now();
  if (last?.finishedAt && !isDue(last, at)) return null;
  const run = last && !last.finishedAt ? last : newRun(name, at, null);
  return openStep(ports, { run, last, at });
}

/**
 * Begins the next step of a job that has work whenever something new is there, and goes on
 * from where it was. `last` is its state as the caller found it, along with the work.
 */
export function goOn(ports: JobPorts, name: JobName, last: JobState | null) {
  const at = ports.now();
  const run = last && !last.finishedAt ? last : newRun(name, at, last?.position ?? null);
  return openStep(ports, { run, last, at });
}

/** Moves such a job past what is not for it, without a step. */
export async function passBy(
  { jobs, newId, now }: JobPorts,
  { name, last, position }: { name: JobName; last: JobState | null; position: string },
): Promise<void> {
  const at = now();
  const { finishedAt, ...run } = last ?? newRun(name, at, null);
  const passed = { ...run, position, stepsBegun: 0, finishedAt: finishedAt ?? at };
  await jobs.save({ ...passed, stepId: newId() }, last?.stepId ?? null, at);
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

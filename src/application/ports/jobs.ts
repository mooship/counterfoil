import type { JobErrorCode, JobName, JobRun } from '#domain/scheduled-job.ts';

/** Where a job is, for its next step to go on from. */
export type JobState = JobRun & {
  /** New with every save, to tell whether another step has been here since. */
  stepId: string;
  /** The last thing dealt with, and null at the start of a run. */
  position: string | null;
  /** Steps begun since the position last moved, so more than one if a step got nowhere. */
  stepsBegun: number;
};

export type Jobs = {
  /** Null for a job that has never run. */
  find(name: JobName): Promise<JobState | null>;
  /** When that state was last written, by the time that was given with it. */
  findSavedAt(name: JobName): Promise<Date | null>;
  /**
   * Replaces the state that has the step ID `seen`, or adds the first if that is null. It
   * answers false, and changes nothing, if that is no longer the state.
   */
  save(state: JobState, seen: string | null, now: Date): Promise<boolean>;
  /** Notes that a step of the run broke off. It leaves the step ID as it is. */
  noteError(name: JobName, code: JobErrorCode, now: Date): Promise<void>;
  /** The last run of every job, by name. */
  listRuns(): Promise<JobRun[]>;
};

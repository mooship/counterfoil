import { z } from 'zod';
import { timestampSchema } from './record.ts';

const jobNameSchema = z.enum(['season_refresh', 'first_seasons', 'record_search']);
export type JobName = z.infer<typeof jobNameSchema>;

const jobErrorCodeSchema = z.enum([
  /** A step broke off. */
  'internal',
  /** Something was left out after every step that tried it failed or was cut short. */
  'passed_over',
]);
export type JobErrorCode = z.infer<typeof jobErrorCodeSchema>;

const countSchema = z.int().min(0);

/** The last run of a job. It holds no names, and nothing that came from outside. */
export const jobRunSchema = z.object({
  name: jobNameSchema,
  startedAt: timestampSchema,
  /** Null while the run is under way, which takes as many steps as there is work. */
  finishedAt: timestampSchema.nullable(),
  done: countSchema,
  failed: countSchema,
  /** The last trouble that this run had, though later steps may have made up for it. */
  errorCode: jobErrorCodeSchema.nullable(),
});
export type JobRun = z.infer<typeof jobRunSchema>;

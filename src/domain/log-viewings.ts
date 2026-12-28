import { z } from 'zod';
import { batchOf } from './batch.ts';
import { ratingSchema } from './rating.ts';
import { reasonsSchema } from './reasons.ts';
import { idSchema, reactionSchema } from './record.ts';
import { statusSchema } from './status.ts';
import { seasonNumberSchema } from './viewing.ts';
import { datePrecisionSchema, viewingDateSchema } from './viewing-date.ts';

/** Only the title is required. What the owner did not say is stored as unknown. */
const viewingToLogSchema = z
  .strictObject({
    titleId: idSchema,
    seasonNumber: seasonNumberSchema.default(null),
    /** A new viewing is taken to be finished. One that is there already is finished only by `true`. */
    completed: z.boolean().optional(),
    watchedOn: z.iso.date().nullable().default(null),
    datePrecision: datePrecisionSchema.default('unknown'),
    rating: ratingSchema.default(null),
    reaction: reactionSchema.nullable().default(null),
    // No default, so that a request from before has the same hash and can be repeated.
    reasons: reasonsSchema.nullable().optional(),
    isRewatch: z.boolean().default(false),
    resultingStatus: statusSchema.optional(),
  })
  // An intersection with the schema of a date would let unknown fields through.
  .refine((viewing) => viewingDateSchema.safeParse(viewing).success, {
    path: ['watchedOn'],
    error: 'A date needs its precision, and an unknown date is null',
  });

export const logViewingsSchema = z.strictObject({ viewings: batchOf(viewingToLogSchema) });
export type LogViewings = z.infer<typeof logViewingsSchema>;

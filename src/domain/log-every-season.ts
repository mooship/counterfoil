import { z } from 'zod';
import { ratingSchema } from './rating.ts';
import { reasonsSchema } from './reasons.ts';
import { idSchema, reactionSchema } from './record.ts';
import { seenStubSchema } from './stub.ts';
import { datePrecisionSchema, viewingDateSchema } from './viewing-date.ts';

/** The rating, reaction and reasons are of the series as a whole, and go on no viewing. */
export const logEverySeasonSchema = z
  .strictObject({
    titleId: idSchema,
    watchedOn: z.iso.date().nullable().default(null),
    datePrecision: datePrecisionSchema.default('unknown'),
    rating: ratingSchema.default(null),
    reaction: reactionSchema.nullable().default(null),
    /** Left out, those of the stub stay. Null or none clears them. */
    reasons: reasonsSchema.nullable().optional(),
    /** The stub that the caller has seen, which it takes to replace what it says. */
    seen: seenStubSchema.optional(),
  })
  // An intersection with the schema of a date would let unknown fields through.
  .refine((said) => viewingDateSchema.safeParse(said).success, {
    path: ['watchedOn'],
    error: 'A date needs its precision, and an unknown date is null',
  });
export type LogEverySeason = z.infer<typeof logEverySeasonSchema>;

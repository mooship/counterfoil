import { z } from 'zod';
import { ratingSchema } from './rating.ts';
import { reasonsSchema } from './reasons.ts';
import { idSchema, reactionSchema } from './record.ts';
import { seenStubSchema } from './stub.ts';
import { seasonNumberSchema } from './viewing.ts';
import { datePrecisionSchema, viewingDateSchema } from './viewing-date.ts';

/** A field that is left out stays as it is, and null clears it. A new date goes with its precision. */
export const editViewingSchema = z
  .strictObject({
    viewingId: idSchema,
    /** The stub that the caller has seen, whose version covers its viewings too. */
    seen: seenStubSchema.optional(),
    seasonNumber: seasonNumberSchema.optional(),
    completed: z.boolean().optional(),
    watchedOn: z.iso.date().nullable().optional(),
    datePrecision: datePrecisionSchema.optional(),
    rating: ratingSchema.optional(),
    reaction: reactionSchema.nullable().optional(),
    reasons: reasonsSchema.nullable().optional(),
  })
  .refine(
    ({ watchedOn, datePrecision }) =>
      (datePrecision === undefined && !watchedOn) ||
      viewingDateSchema.safeParse({ watchedOn, datePrecision }).success,
    { path: ['watchedOn'], error: 'A date needs its precision, and an unknown date is null' },
  )
  .refine(
    ({ viewingId: _viewing, seen: _seen, ...fields }) =>
      Object.values(fields).some((value) => value !== undefined),
    { error: 'There is nothing to change' },
  );
export type EditViewing = z.infer<typeof editViewingSchema>;

import { z } from 'zod';
import { batchOf } from './batch.ts';
import { reasonsSchema } from './reasons.ts';
import { idSchema } from './record.ts';
import { localSeasonDateSchema } from './season.ts';
import { seenStubSchema, stubSchema } from './stub.ts';

const { status, rating, reaction, whereWatched, tags } = stubSchema.shape;

/** A field that is left out stays as it is, and null clears it. A status cannot be cleared. */
const stubUpdateSchema = z
  .strictObject({
    titleId: idSchema,
    /** What the caller has seen, to be told if there is something newer. */
    seen: seenStubSchema.optional(),
    status: status.optional(),
    rating: rating.optional(),
    reaction: reaction.optional(),
    /** All the reasons the stub is to have. */
    reasons: reasonsSchema.nullable().optional(),
    whereWatched: whereWatched.optional(),
    /** The owner's own day for one season, which null clears. Other seasons keep theirs. */
    localSeasonDate: localSeasonDateSchema
      .extend({ date: localSeasonDateSchema.shape.date.nullable() })
      .optional(),
    /** All the tags the stub is to have. */
    tags: tags.nullable().optional(),
  })
  .refine(
    ({ titleId: _title, seen: _seen, ...fields }) =>
      Object.values(fields).some((value) => value !== undefined),
    { error: 'There is nothing to change' },
  );

export const updateStubsSchema = z.strictObject({ stubs: batchOf(stubUpdateSchema) });
export type UpdateStubs = z.infer<typeof updateStubsSchema>;

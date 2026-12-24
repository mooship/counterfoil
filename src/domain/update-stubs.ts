import { z } from 'zod';
import { batchOf } from './batch.ts';
import { idSchema } from './record.ts';
import { stubSchema } from './stub.ts';

const { version, status, rating, reaction, whereWatched, tags } = stubSchema.shape;

/** A field that is left out stays as it is, and null clears it. A status cannot be cleared. */
const stubUpdateSchema = z
  .strictObject({
    titleId: idSchema,
    /** The version that the caller has seen, to be told if there is a newer one. */
    version: version.optional(),
    status: status.optional(),
    rating: rating.optional(),
    reaction: reaction.optional(),
    whereWatched: whereWatched.optional(),
    /** All the tags the stub is to have. */
    tags: tags.nullable().optional(),
  })
  .refine(
    ({ titleId: _title, version: _version, ...fields }) =>
      Object.values(fields).some((value) => value !== undefined),
    { error: 'There is nothing to change' },
  );

export const updateStubsSchema = z.strictObject({ stubs: batchOf(stubUpdateSchema) });
export type UpdateStubs = z.infer<typeof updateStubsSchema>;

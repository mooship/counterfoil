import { z } from 'zod';
import { ratingSchema } from './rating.ts';
import { idSchema, nameSetSchema, reactionSchema, recordSchema, textSchema } from './record.ts';
import { statusSchema } from './status.ts';
import { stubColourSchema } from './stub-colour.ts';

export const stubSchema = recordSchema.extend({
  titleId: idSchema,
  status: statusSchema,
  rating: ratingSchema,
  reaction: reactionSchema.nullable(),
  whereWatched: textSchema(200).nullable(),
  colour: stubColourSchema.nullable(),
  tags: nameSetSchema,
  /** One more with every write to the stub or its viewings. */
  version: z.int().min(1),
});
/** The stub that a caller has seen. A number alone could belong to an earlier stub of the title. */
export const seenStubSchema = z.strictObject({
  id: stubSchema.shape.id,
  version: stubSchema.shape.version,
});

/** Null is for a caller that saw a title with no stub, so that one made since is not written over. */
export function isLatest(seen: z.infer<typeof seenStubSchema> | null, stub: Stub | null): boolean {
  return seen?.id === stub?.id && seen?.version === stub?.version;
}

export type Stub = z.infer<typeof stubSchema>;

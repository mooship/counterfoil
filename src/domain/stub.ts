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
export type Stub = z.infer<typeof stubSchema>;

import { z } from 'zod';
import { ratingSchema } from './rating.ts';
import { reasonsSchema } from './reasons.ts';
import { idSchema, nameSetSchema, reactionSchema, recordSchema, textSchema } from './record.ts';
import { localSeasonDatesSchema } from './season.ts';
import { statusSchema } from './status.ts';
import { stubColourSchema } from './stub-colour.ts';

export const stubSchema = recordSchema.extend({
  titleId: idSchema,
  status: statusSchema,
  rating: ratingSchema,
  reaction: reactionSchema.nullable(),
  /** Why, for the title as a whole. Changes, replies and exports from before have none. */
  reasons: reasonsSchema.default([]),
  whereWatched: textSchema(200).nullable(),
  colour: stubColourSchema.nullable(),
  /**
   * The latest season that was finished when the overall rating or reaction was last written,
   * so later seasons are not covered. Null when it is not known, and for a film. Changes,
   * replies and exports from before have none.
   */
  ratedAfterSeason: z.int().min(1).nullable().default(null),
  /** The owner's own days for seasons of a series. Changes, replies and exports from before have none. */
  localSeasonDates: localSeasonDatesSchema.default([]),
  tags: nameSetSchema,
  /**
   * Where the title is on the watchlist, lowest first. Null unless it is wanted, and for one
   * that has no place yet, which `positionOf` gives. Changes and exports from before have none.
   */
  watchlistPosition: z.int().nullable().default(null),
  /** One more with every write to the stub or its viewings. */
  version: z.int().min(1),
});
/** The stub that a caller has seen. A number alone could belong to an earlier stub of the title. */
export const seenStubSchema = z.strictObject({
  id: stubSchema.shape.id,
  version: stubSchema.shape.version,
});

export function isLatest(seen: z.infer<typeof seenStubSchema>, stub: Stub | null): boolean {
  return seen.id === stub?.id && seen.version === stub.version;
}

export type Stub = z.infer<typeof stubSchema>;

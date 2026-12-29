import { z } from 'zod';
import { MAX_RATING, MAX_SEARCH_LENGTH, MIN_RATING } from './bounds.ts';
import { pageFields } from './page.ts';
import { reasonSchema } from './reasons.ts';
import { textSchema } from './record.ts';
import { statusSchema } from './status.ts';
import { stubOrderSchema } from './stub-order.ts';
import { titleKindSchema } from './title.ts';

const ratingBoundSchema = z.int().min(MIN_RATING).max(MAX_RATING);
const nameSchema = textSchema(100);

const stubFilterSchema = z.strictObject({
  /**
   * Words to find in names, reactions and tags, the last of which may be unfinished.
   * Of a title with very many viewings, not every reaction is searched.
   * Blank text filters nothing, and text with no letters or digits finds nothing.
   */
  text: z.string().max(MAX_SEARCH_LENGTH).optional(),
  statuses: z.array(statusSchema).min(1).max(statusSchema.options.length).readonly().optional(),
  kind: titleKindSchema.optional(),
  minRating: ratingBoundSchema.optional(),
  maxRating: ratingBoundSchema.optional(),
  genre: nameSchema.optional(),
  tag: nameSchema.optional(),
  /** One that the stub has, for the title as a whole. */
  reason: reasonSchema.optional(),
  language: nameSchema.optional(),
  /** Finds stubs with a dated viewing between these days, which are included. */
  watchedFrom: z.iso.date().optional(),
  watchedTo: z.iso.date().optional(),
  /** A series that is being watched, with every season that is out finished and more expected. */
  isUpToDate: z.boolean().optional(),
});
export type StubFilter = z.infer<typeof stubFilterSchema>;

export const listStubsSchema = stubFilterSchema.extend(pageFields);
export type ListStubs = z.infer<typeof listStubsSchema>;

/**
 * A list as the app asks for it. An assistant cannot choose the order, so this is not in
 * the schema that its tools are made from.
 */
export const searchStubsSchema = listStubsSchema.extend({ order: stubOrderSchema.optional() });
export type SearchStubs = z.infer<typeof searchStubsSchema>;

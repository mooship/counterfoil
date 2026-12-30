import { z } from 'zod';
import { providerIdSchema } from './catalogue.ts';
import { libraryRecordSchema } from './library-record.ts';
import { idSchema } from './record.ts';
import { statusSchema } from './status.ts';

/** Why one item of a request was refused. What each means is in `#application/refusals.ts`. */
export const refusalCodeSchema = z.enum([
  'title_not_found',
  'viewing_not_found',
  'change_not_found',
  'season_needed',
  'season_not_allowed',
  'seasons_missing',
  'seasons_old',
  'not_next_season',
  'date_in_future',
  'status_needed',
  'too_many_season_dates',
  'title_exists',
  'not_on_watchlist',
  'too_many_to_move',
  'dismissed_before',
  'seen_before',
  'suggestion_not_found',
  'already_resolved',
  'rule_not_found',
  'too_many_rules',
  'conflict',
  'already_undone',
  'newer_change',
  'record_not_found',
  'catalogue_failed',
  'held_by_another',
  'already_linked',
  'kind_differs',
  'imdb_differs',
]);
export type RefusalCode = z.infer<typeof refusalCodeSchema>;

const acceptedSchema = z.object({
  ok: z.literal(true),
  /** Only `saved` wrote anything. */
  outcome: z.enum(['saved', 'already_logged', 'unchanged']),
  /** What the item was about, as it was once the request was done. An undo shows only some viewings. */
  records: z.array(libraryRecordSchema),
  /** What an undo took away, as it was until then, with only some viewings. Kept replies from before have none. */
  removed: z.array(libraryRecordSchema).default([]),
  /** The status that the request replaced with another, as logging a viewing does unasked. */
  formerStatus: statusSchema.nullable().default(null),
  /** What it filled in of a viewing that was there already. Kept replies from before have none. */
  filled: z.array(z.enum(['rating', 'reaction', 'reasons'])).default([]),
  /**
   * What the item said that is not so in the library, now that the whole request is done. A
   * catalogue is named if its record could not be read, so that nothing came from it.
   */
  notSaved: z.array(
    z.enum([
      ...['completed', 'rating', 'reaction', 'reasons', 'resultingStatus', 'status', 'reason'],
      ...providerIdSchema.options,
    ] as const),
  ),
  /** The write that made the records what they are here, which can be undone as a whole. */
  writeId: idSchema.nullable(),
  /**
   * Whether that write was undone at some point. It may have been brought back since,
   * so the library has to be read to know. Only a repeated request can be told so.
   */
  wasUndone: z.boolean(),
});

const refusedSchema = z.object({
  ok: z.literal(false),
  code: refusalCodeSchema,
  /**
   * The records in question, as they are now, as far as the caller does not know them: not
   * the title that it named, and not every viewing of a stub.
   */
  current: z.array(libraryRecordSchema),
  /** The change to undo first, or to undo instead of one that was undone and brought back. */
  blockedBy: z.object({ changeId: idSchema, operation: z.string() }).nullable(),
});

/** What became of one item of a request. */
export const itemReplySchema = z.discriminatedUnion('ok', [acceptedSchema, refusedSchema]);
export type ItemReply = z.infer<typeof itemReplySchema>;

/** What is kept to answer a repeated request: each reply, and which write it relies on. */
export const keptRepliesSchema = z.array(
  z.object({ reply: itemReplySchema, write: z.int().nullable() }),
);

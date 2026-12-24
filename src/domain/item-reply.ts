import { z } from 'zod';
import { libraryRecordSchema } from './library-record.ts';
import { idSchema } from './record.ts';

/** Why one item of a request was refused. What each means is in `#application/refusals.ts`. */
export const refusalCodeSchema = z.enum([
  'title_not_found',
  'viewing_not_found',
  'change_not_found',
  'season_needed',
  'season_not_allowed',
  'date_in_future',
  'status_needed',
  'title_exists',
  'conflict',
  'already_undone',
  'newer_change',
]);
export type RefusalCode = z.infer<typeof refusalCodeSchema>;

const acceptedSchema = z.object({
  ok: z.literal(true),
  /** Only `saved` wrote anything. */
  outcome: z.enum(['saved', 'already_logged', 'unchanged']),
  /** What the item was about, as it was once the request was done. */
  records: z.array(libraryRecordSchema),
  /** Shared by the items that were written together, and so are undone together. */
  writeId: idSchema.nullable(),
  /** Whether that write was undone later. Only a repeated request can be told so. */
  isUndone: z.boolean(),
});

const refusedSchema = z.object({
  ok: z.literal(false),
  code: refusalCodeSchema,
  /** The records in question, as they are now. */
  current: z.array(libraryRecordSchema),
  /** A newer change that has to be undone first. */
  blockedBy: z.object({ changeId: idSchema, operation: z.string() }).nullable(),
});

/** What became of one item of a request. */
export const itemReplySchema = z.discriminatedUnion('ok', [acceptedSchema, refusedSchema]);
export type ItemReply = z.infer<typeof itemReplySchema>;

/** What is kept to answer a repeated request: each reply, and which write it relies on. */
export const keptRepliesSchema = z.array(
  z.object({ reply: itemReplySchema, write: z.int().nullable() }),
);

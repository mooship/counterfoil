import { z } from 'zod';
import { idSchema, textSchema, timestampSchema } from './record.ts';
import { stubSchema } from './stub.ts';
import { suggestionSchema } from './suggestion.ts';
import { tasteRuleSchema } from './taste-rule.ts';
import { titleSchema } from './title.ts';
import { viewingRecordSchema } from './viewing.ts';

export const actorSchema = z.enum(['owner', 'assistant']);
export type Actor = z.infer<typeof actorSchema>;

/**
 * The operation of the scheduled job that finds a missing Wikidata record, which nothing else
 * uses. Its changes are stored with the actor `owner`, whose instance it acts as, and are shown
 * as Counterfoil's own. A third actor would need the append-only table rebuilt, and a version
 * from before it could not read the rows.
 */
export const FIND_RECORD = 'find_record';

const changeDetailsSchema = z.object({
  id: idSchema,
  actor: actorSchema,
  /** Which app wrote it, which its name does not say. Null for the owner, and for changes from before it was kept. */
  clientId: z.string().min(1).nullable(),
  clientName: textSchema(200).nullable(),
  /** What was asked for, such as "undo". */
  operation: textSchema(100),
  createdAt: timestampSchema,
});

/** `before` is null for a record that was created, and `after` for one that was deleted. */
function changeOf<Entity extends string, Schema extends z.ZodType>(entity: Entity, schema: Schema) {
  return changeDetailsSchema.extend({
    entity: z.literal(entity),
    before: schema.nullable(),
    after: schema.nullable(),
  });
}

/**
 * Only what belongs to the library. Changes are listed, undone and backed up, so
 * nothing about signing in may ever be one. What is recorded stays for good: a
 * field added to one of these records needs a default, or old changes stop being readable.
 */
export const changeSchema = z
  .discriminatedUnion('entity', [
    changeOf('title', titleSchema),
    changeOf('stub', stubSchema),
    changeOf('viewing', viewingRecordSchema),
    changeOf('suggestion', suggestionSchema),
    changeOf('taste_rule', tasteRuleSchema),
  ])
  .refine(
    ({ before, after }) =>
      (before ?? after) !== null && (!before || !after || before.id === after.id),
    { error: 'A change is to one record' },
  );
export type Change = z.infer<typeof changeSchema>;
export type ChangeEntity = Change['entity'];

export function recordIdOf({ before, after }: Pick<Change, 'before' | 'after'>): string {
  const record = before ?? after;
  if (!record) throw new Error('A change is to one record');
  return record.id;
}

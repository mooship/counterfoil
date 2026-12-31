import { z } from 'zod';
import { cut } from '#application/cut-text.ts';
import { listChanges } from '#application/list-changes.ts';
import { actorSchema, type Change, FIND_RECORD } from '#domain/change.ts';
import { cursorText } from '#domain/page.ts';
import { tasteRuleSchema } from '#domain/taste-rule.ts';
import { brief } from './brief.ts';
import { titleRefFields } from './fields.ts';
import { cursorInput, moreText, nextSchema } from './page.ts';
import { dataText, defineTool, withinSize } from './tool.ts';

const input = z.strictObject(cursorInput);

const value = z.union([z.string(), z.number(), z.boolean(), z.null()]);

const output = z.object({
  items: z.array(
    z.object({
      changeId: z.string(),
      writeId: z.string().nullable().describe('Shared by the changes of one write.'),
      actor: actorSchema,
      clientName: z
        .string()
        .nullable()
        .describe(
          'The app that wrote it, as it names itself. Counterfoil, for what it did by itself.',
        ),
      operation: z
        .string()
        .describe(`${FIND_RECORD}: Counterfoil did this by itself, and not the owner.`),
      entity: z.enum(['title', 'stub', 'viewing', 'suggestion', 'taste_rule']),
      action: z.enum(['created', 'changed', 'deleted']),
      createdAt: z.iso.datetime(),
      undoneAt: z.iso.datetime().nullable(),
      title: z.object(titleRefFields).nullable(),
      rule: tasteRuleSchema
        .pick({ id: true, kind: true, text: true, active: true })
        .nullable()
        .describe('The taste rule as this left it, or as it was if it is gone.'),
      fields: z
        .array(z.object({ name: z.string(), before: value, after: value, isCut: z.boolean() }))
        .describe('What differs. Long texts are cut.'),
    }),
  ),
  next: nextSchema,
});

/** Kept by the server, long, or of no use for seeing what a write did. */
const LEFT_OUT = new Set([
  ...[
    'id',
    'createdAt',
    'updatedAt',
    'version',
    'titleId',
    'stubId',
    'colour',
    'watchlistPosition',
  ],
  ...['overview', 'alternativeNames', 'imageRef', 'externalIds'],
  ...['source', 'sourceLicence', 'refreshedAt'],
]);

/** A value of a record, as one that is short and flat. */
function flat(found: unknown): { value: z.infer<typeof value>; isCut: boolean } {
  if (typeof found === 'number' || typeof found === 'boolean') {
    return { value: found, isCut: false };
  }
  const text = Array.isArray(found) ? found.join(', ') : typeof found === 'string' ? found : null;
  const { text: kept, isCut } = cut(text === '' ? null : text);
  return { value: kept, isCut };
}

function fieldsOf({ before, after }: Change) {
  const old: Record<string, unknown> = { ...before };
  const now: Record<string, unknown> = { ...after };
  return Object.keys({ ...old, ...now })
    .filter((name) => !LEFT_OUT.has(name))
    .filter((name) => JSON.stringify(old[name] ?? null) !== JSON.stringify(now[name] ?? null))
    .map((name) => {
      const was = flat(old[name]);
      const is = flat(now[name]);
      return { name, before: was.value, after: is.value, isCut: was.isCut || is.isCut };
    })
    .filter((field) => field.before !== null || field.after !== null);
}

function actionOf({ before, after }: Change): 'created' | 'changed' | 'deleted' {
  if (before === null) return 'created';
  return after === null ? 'deleted' : 'changed';
}

/** Whole, as set_taste_rule takes it to change a rule that is there, or to bring one back. */
function ruleOf(change: Change) {
  const record = change.entity === 'taste_rule' ? (change.after ?? change.before) : null;
  if (!record) return null;
  const { id, kind, text, active } = record;
  return { id, kind, text, active };
}

function shown(change: Awaited<ReturnType<typeof listChanges>>['items'][number]) {
  const { id: changeId, writeId, actor, operation, entity, title } = change;
  // Not an actor of its own: an assistant checks answers against the schema that it read when it
  // connected, and refuses all of an answer with a value that is not in there.
  const clientName = operation === FIND_RECORD ? 'Counterfoil' : change.clientName;
  return {
    ...{ changeId, writeId, actor, clientName, operation, entity },
    action: actionOf(change),
    createdAt: change.createdAt.toISOString(),
    undoneAt: change.undoneAt?.toISOString() ?? null,
    title,
    rule: ruleOf(change),
    fields: fieldsOf(change),
  };
}

/** As much of a value as a line holds, with a mark where there is more. */
const shortened = (found: z.infer<typeof value>) =>
  typeof found === 'string' ? brief(found, 60) : found;

function lineOf({ title, rule, fields, ...item }: ReturnType<typeof shown>) {
  const { changeId, writeId, operation, action, entity, actor, clientName } = item;
  const { createdAt: at, undoneAt } = item;
  const changed = fields.map(({ name, before, after }) => {
    return { name, before: shortened(before), after: shortened(after) };
  });
  const { titleId = null, name = null, year = null } = title ?? {};
  return {
    ...{ changeId, writeId, at, ...(undoneAt !== null && { undoneAt }) },
    ...{ operation, action, entity, actor, ...(clientName !== null && { app: clientName }) },
    ...(rule ? { rule } : { titleId, name, year }),
    changed,
  };
}

export const listChangesTool = defineTool({
  name: 'list_changes',
  title: 'List recent changes',
  description: [
    'Lists recent writes to the library, newest first: who made each, to what, and what differs. Use it to review what was done, or to find a change that was a mistake, which undo_change can put back.',
    'It is not a viewing history: use search_library or get_stub for what the owner watched and thought.',
  ].join('\n'),
  scope: 'library:read',
  input,
  output,
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  async run(ports, asked) {
    return withinSize(asked.limit, 1, async (limit) => {
      const found = await listChanges(ports, { ...asked, limit });
      const items = found.items.map(shown);
      const next = cursorText(found.next);
      const lines = items.map(lineOf);
      const whole = 'get_stub gives the whole of a title as it is now.';
      const heading = `Changes: ${items.length}. ${whole}${moreText(next)}`;
      return { ok: true as const, structured: { items, next }, text: dataText(heading, lines) };
    });
  },
});

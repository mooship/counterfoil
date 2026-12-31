import { z } from 'zod';
import type { RequestResult, Sender } from '#application/answer-request.ts';
import type { LoggedCode } from '#application/error.ts';
import type { TitleRef } from '#application/ports/taste.ts';
import { idempotencyKeySchema } from '#domain/idempotency-key.ts';
import { type ItemReply, itemReplySchema, refusalCodeSchema } from '#domain/item-reply.ts';
import type { LibraryRecord } from '#domain/library-record.ts';
import { titleRefFields } from './fields.ts';
import { wordsForReply } from './refusal-words.ts';
import { shortName, shownRecord, shownRecordSchema } from './shown-record.ts';
import { dataText, defineTool, type McpPorts, type ToolAnswer, withinSize } from './tool.ts';

/** What every tool that writes takes beside what it is to write. */
export const keyField = { idempotencyKey: idempotencyKeySchema };

const KEY_NOTE =
  'A new UUID for each request. Send the same one again only to repeat a request whose answer did not arrive, with everything else unchanged.';

const [acceptedSchema, refusedSchema] = itemReplySchema.options;
const { outcome, filled, notSaved, formerStatus } = acceptedSchema.shape;

const resultSchema = z.object({
  outcome: z.enum([...outcome.options, 'refused']).describe('Only "saved" wrote anything.'),
  code: refusalCodeSchema.nullable().describe('Why it was refused, as refusals explains.'),
  title: z
    .object(titleRefFields)
    .nullable()
    .describe('Check that it is the one that is meant. Null if there is none, or it is not known.'),
  records: z
    .array(shownRecordSchema)
    .describe('As they are after this request. Long texts are cut. An undo may leave none.'),
  formerStatus: formerStatus
    .unwrap()
    .describe('The status that this request replaced, if it did. Tell the owner.'),
  filled: filled
    .unwrap()
    .optional()
    .describe('What was empty in a viewing that was there already, and is filled now.'),
  notSaved: notSaved.describe('What was sent but is not so in the library. Tell the owner.'),
  writeId: z.string().nullable().describe('undo_change takes it.'),
  wasUndone: z
    .boolean()
    .describe('Whether this write was undone since. Read the title before writing again.'),
  blockedBy: refusedSchema.shape.blockedBy.describe('The newer change that is in the way.'),
});

const output = z.object({
  isRepeat: z.boolean().describe('Whether this key came before, so that nothing was written now.'),
  results: z.array(resultSchema).describe('One for each item, in the order sent.'),
  refusals: z
    .array(z.object({ code: refusalCodeSchema, message: z.string(), nextStep: z.string() }))
    .describe('Each code in the results, with what it means and what to do next.'),
});

const undoneSchema = resultSchema.extend({
  removed: z
    .array(shownRecordSchema)
    .optional()
    .describe('What the undo took away, as it was. Of many viewings, only some.'),
});
/** Only for the tool that undoes, as the list of tools is long enough and a model reads it all. */
const undoOutput = output.extend({ results: z.array(undoneSchema) });
type Structured = z.input<typeof undoOutput>;
type Result = Structured['results'][number];

/** Every record that says which title an item was about. */
const recordsOf = (reply: ItemReply): readonly LibraryRecord[] =>
  reply.ok ? [...reply.records, ...reply.removed] : reply.current;

function titleIdIn(records: readonly LibraryRecord[]): string | undefined {
  for (const { entity, record } of records) {
    if (entity === 'title') return record.id;
    if (entity === 'stub' || entity === 'suggestion') return record.titleId;
  }
  return undefined;
}

/** The titles that the items are about, as a wrong ID shows only by the name behind it. */
async function titlesOf(
  { changeLog }: Pick<McpPorts, 'changeLog'>,
  items: readonly ItemReply[],
  sent: readonly string[],
): Promise<(TitleRef | null)[]> {
  const ids = items.map((item, place) => sent[place] ?? titleIdIn(recordsOf(item)));
  const wanted = [...new Set(ids.flatMap((id) => id ?? []))];
  const found = wanted.length > 0 ? await changeLog.findTitlesOf(wanted) : [];
  const titles = new Map(wanted.map((id, place) => [id, found[place] ?? null]));
  return ids.map((id) => titles.get(id ?? '') ?? null);
}

function resultOf(reply: ItemReply, ref: TitleRef | null, length: number): Result {
  const shown = (records: readonly LibraryRecord[]) =>
    records.map((record) => shownRecord(record, length));
  const title = ref && { ...ref, name: shortName(ref.name, length) };
  if (!reply.ok) {
    const { code, blockedBy } = reply;
    const nothing = { formerStatus: null, notSaved: [], writeId: null };
    const records = shown(reply.current);
    return { outcome: 'refused', code, title, records, ...nothing, wasUndone: false, blockedBy };
  }
  const { outcome, formerStatus, filled, notSaved, writeId, wasUndone } = reply;
  const records = {
    records: shown(reply.records),
    ...(reply.removed.length > 0 && { removed: shown(reply.removed) }),
  };
  const became = {
    formerStatus,
    ...(filled.length > 0 && { filled }),
    notSaved,
    writeId,
    wasUndone,
  };
  return { outcome, code: null, title, ...records, ...became, blockedBy: null };
}

/** Whether a field says something, rather than that there is nothing to say. */
const isSaid = (value: unknown) =>
  value !== null && value !== false && !(Array.isArray(value) && value.length === 0);

const saidIn = (fields: object) =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => isSaid(value)));

function recordLine({ entity, ...record }: Result['records'][number]) {
  const { completed, active, tagsLeftOut, ...rest } = {
    ...{ completed: true, active: true, tagsLeftOut: undefined },
    ...record,
  };
  return {
    entity,
    ...saidIn(rest),
    ...(tagsLeftOut && { tagsLeftOut }),
    ...(!completed && { completed }),
    ...(!active && { active }),
  };
}

/** All of one result but what is empty. The words for a refusal are said once, before the lines. */
function lineOf({ title, records, removed = [], ...result }: Result) {
  return {
    ...saidIn(result),
    ...title,
    records: records.map(recordLine),
    ...(removed.length > 0 && { removed: removed.map(recordLine) }),
  };
}

/**
 * What to do if the owner did watch it once more. A day has one viewing of a thing at most,
 * so isRewatch, which settles any vaguer date, would only bring the same answer again.
 */
function loggedBeforeIn(results: readonly Result[]): string[] {
  const logged = results.filter(({ outcome }) => outcome === 'already_logged');
  if (logged.length === 0) return [];
  const isOfDay = ({ records }: Result) =>
    records.some((record) => record.entity === 'viewing' && record.datePrecision === 'day');
  return [
    `Logged before, so not logged again: ${logged.length}.`,
    ...(logged.some(isOfDay)
      ? [
          'The library holds one viewing of a title or season on one day, so a second one on that day cannot be logged. If the owner meant another day, send that in a new request.',
        ]
      : []),
    ...(logged.some((result) => !isOfDay(result))
      ? [
          'Where the day is not known, and the owner says that they watched it once more, send a new request with isRewatch.',
        ]
      : []),
  ];
}

function headingOf({ isRepeat, results, refusals }: Structured): string {
  const count = (wanted: string) => results.filter(({ outcome }) => outcome === wanted).length;
  return [
    ...(isRepeat
      ? [
          'This request came before, so nothing was written now, and this is what became of it then. If it was meant as a new one, send it with a new key.',
        ]
      : []),
    `Saved: ${count('saved')} of ${results.length}.`,
    ...(results.some(({ wasUndone }) => wasUndone)
      ? ['Something of it was undone since: read the title with get_stub before you write again.']
      : []),
    ...(count('unchanged') > 0 ? [`Unchanged, as it was so already: ${count('unchanged')}.`] : []),
    ...loggedBeforeIn(results),
    ...(results.some(({ formerStatus }) => formerStatus !== null)
      ? ['formerStatus is the status that this request replaced: tell the owner.']
      : []),
    ...(results.some(({ filled }) => filled !== undefined)
      ? [
          'Where filled names something, the viewing was there already. That was empty and is saved in it now, and no viewing was added: tell the owner.',
        ]
      : []),
    ...(results.some(({ removed }) => removed !== undefined)
      ? ['What removed lists is no longer in the library: tell the owner.']
      : []),
    ...(results.some(({ notSaved }) => notSaved.length > 0)
      ? ['What notSaved names was left as it is in the library: tell the owner.']
      : []),
    ...(count('refused') > 0 ? [`Refused: ${count('refused')} of ${results.length}.`] : []),
    ...(count('refused') > 0 && count('refused') < results.length
      ? [
          'The others are dealt with, so send only the refused ones again, as each code below says, in a new request with a new key.',
        ]
      : []),
    'get_stub gives all of a title.',
    ...refusals.map(({ code, message, nextStep }) => `${code}: ${message} ${nextStep}`),
  ].join(' ');
}

function troubleIn(
  items: readonly ItemReply[],
): { code: LoggedCode; isWhole: boolean } | undefined {
  const refused = items.flatMap((item) => (item.ok ? [] : [item.code]));
  const [code] = refused;
  if (code === undefined) return undefined;
  const isWhole = refused.length === items.length;
  return { code: isWhole ? code : 'not_all_saved', isWhole };
}

/** How much of each text to give at most. No result may be left out, so the texts get shorter. */
const MAX_TEXT = 100;

async function answered(
  ports: McpPorts,
  { isRepeat, items }: Extract<RequestResult, { ok: true }>,
  sent: readonly string[],
): Promise<ToolAnswer<Structured>> {
  const titles = await titlesOf(ports, items, sent);
  // One entry for each code. Only an undo, which is of one item, has words that vary within one.
  const refused = items.flatMap((item) => (item.ok ? [] : [item]));
  const byCode = new Map(refused.map((item) => [item.code, item]));
  const refusals = [...byCode].map(([code, item]) => ({ code, ...wordsForReply(item) }));
  const read = (length: number) => {
    const results = items.map((item, place) => resultOf(item, titles[place] ?? null, length));
    const structured = { isRepeat, results, refusals };
    return { structured, text: dataText(headingOf(structured), results.map(lineOf)) };
  };
  const answer = await withinSize(MAX_TEXT, 0, read);
  return { ok: true, ...answer, trouble: troubleIn(items) };
}

type WriteParts<Input extends z.ZodType<{ idempotencyKey: string }>> = {
  name: string;
  title: string;
  description: string;
  input: Input;
  fields: Readonly<Record<string, string>>;
  /** Whether it can replace or remove what is there. */
  isDestructive: boolean;
  /** Whether it undoes, and so says what it took away. */
  isUndo?: boolean;
  /** Whether it asks the catalogues. */
  asksOutside?: boolean;
  write(
    ports: McpPorts,
    asked: Omit<z.output<Input>, 'idempotencyKey'>,
    sender: Sender,
    signal: AbortSignal,
  ): Promise<RequestResult>;
  /** The title that each item names, for a tool whose items do. */
  titleIdsIn?(asked: z.output<Input>): string[];
};

/**
 * The only way to make a tool that writes, so that each needs the scope for it and a key,
 * which belongs to the app by its ID, and says of each item what became of it. With the same
 * key, asking again changes nothing, so all of them are idempotent.
 */
export function defineWriteTool<Input extends z.ZodType<{ idempotencyKey: string }>>(
  parts: WriteParts<Input>,
) {
  const { name, title: shownTitle, description, input, fields, write, titleIdsIn } = parts;
  return defineTool({
    ...{ name, title: shownTitle, description, input },
    output: parts.isUndo ? undoOutput : output,
    fields: { ...fields, idempotencyKey: KEY_NOTE },
    scope: 'library:write',
    annotations: {
      readOnlyHint: false,
      destructiveHint: parts.isDestructive,
      idempotentHint: true,
      openWorldHint: parts.asksOutside ?? false,
    },
    async run(ports, sent, { clientId, clientName, begunAt }, signal) {
      const { idempotencyKey: key, ...asked } = sent;
      const sender = { actor: 'assistant', clientId, clientName, key, begunAt } as const;
      const result = await write(ports, asked, sender, signal);
      if (!result.ok) return result;
      return answered(ports, result, titleIdsIn?.(sent) ?? []);
    },
  });
}

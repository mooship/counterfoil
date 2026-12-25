import { z } from 'zod';
import type { RequestResult, Sender } from '#application/answer-request.ts';
import type { LoggedCode } from '#application/error.ts';
import type { TitleRef } from '#application/ports/taste.ts';
import { idempotencyKeySchema } from '#domain/idempotency-key.ts';
import { type ItemReply, itemReplySchema, refusalCodeSchema } from '#domain/item-reply.ts';
import type { LibraryRecord } from '#domain/library-record.ts';
import { titleRefFields } from './fields.ts';
import { wordsFor } from './refusal-words.ts';
import { shortName, shownRecord, shownRecordSchema } from './shown-record.ts';
import { dataText, defineTool, type McpPorts, type ToolAnswer, withinSize } from './tool.ts';

/** What every tool that writes takes beside what it is to write. */
export const keyField = { idempotencyKey: idempotencyKeySchema };

const KEY_NOTE =
  'A new UUID for each request. Send the same one again only to repeat a request whose answer did not arrive, with everything else unchanged.';

const [acceptedSchema, refusedSchema] = itemReplySchema.options;
const { outcome, notSaved } = acceptedSchema.shape;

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
type Structured = z.input<typeof output>;
type Result = Structured['results'][number];

const recordsOf = (reply: ItemReply): readonly LibraryRecord[] =>
  reply.ok ? reply.records : reply.current;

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
  const about = {
    title: ref && { ...ref, name: shortName(ref.name, length) },
    records: recordsOf(reply).map((record) => shownRecord(record, length)),
  };
  if (!reply.ok) {
    const { code, blockedBy } = reply;
    const nothing = { notSaved: [], writeId: null, wasUndone: false };
    return { outcome: 'refused', code, ...about, ...nothing, blockedBy };
  }
  const { outcome, notSaved, writeId, wasUndone } = reply;
  return { outcome, code: null, ...about, notSaved, writeId, wasUndone, blockedBy: null };
}

/** Whether a field says something, rather than that there is nothing to say. */
const isSaid = (value: unknown) =>
  value !== null && value !== false && !(Array.isArray(value) && value.length === 0);

const saidIn = (fields: object) =>
  Object.fromEntries(Object.entries(fields).filter(([, value]) => isSaid(value)));

/** All of one result but what is empty. The words for a refusal are said once, before the lines. */
function lineOf({ title, records, ...result }: Result) {
  const known = records.map(({ entity, ...record }) => {
    const { completed, active } = { completed: true, active: true, ...record };
    return {
      entity,
      ...saidIn(record),
      ...(!completed && { completed }),
      ...(!active && { active }),
    };
  });
  return { ...saidIn(result), ...title, records: known };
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
    ...(count('already_logged') > 0
      ? [
          `Logged before, so not logged again: ${count('already_logged')}. If the owner says that they watched it once more, send a new request with isRewatch.`,
        ]
      : []),
    ...(results.some(({ notSaved }) => notSaved.length > 0)
      ? ['What notSaved names was left as it is in the library: tell the owner.']
      : []),
    ...(count('refused') > 0 ? [`Refused: ${count('refused')} of ${results.length}.`] : []),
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
  const codes = [...new Set(items.flatMap((item) => (item.ok ? [] : item.code)))];
  const refusals = codes.map((code) => ({ code, ...wordsFor(code) }));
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
    ...{ name, title: shownTitle, description, input, output },
    fields: { ...fields, idempotencyKey: KEY_NOTE },
    scope: 'library:write',
    annotations: {
      readOnlyHint: false,
      destructiveHint: parts.isDestructive,
      idempotentHint: true,
      openWorldHint: parts.asksOutside ?? false,
    },
    async run(ports, sent, { clientId, clientName }, signal) {
      const { idempotencyKey: key, ...asked } = sent;
      const sender = { actor: 'assistant', clientId, clientName, key } as const;
      const result = await write(ports, asked, sender, signal);
      if (!result.ok) return result;
      return answered(ports, result, titleIdsIn?.(sent) ?? []);
    },
  });
}

import { z } from 'zod';
import { readTitle } from '#application/read-title.ts';
import { ratingSchema } from '#domain/rating.ts';
import { idSchema, reactionSchema } from '#domain/record.ts';
import { stubSchema } from '#domain/stub.ts';
import { suggestionSchema } from '#domain/suggestion.ts';
import { historyOf } from '#domain/title-history.ts';
import { seasonNumberSchema } from '#domain/viewing.ts';
import { datePrecisionSchema } from '#domain/viewing-date.ts';
import { titleFields } from './fields.ts';
import { moreText, nextSchema, pageInput, sliceOf } from './page.ts';
import { dataText, defineTool, withinSize } from './tool.ts';

const input = z.strictObject({
  titleId: idSchema.describe('From find_title or another result.'),
  ...pageInput(10),
});

const stub = stubSchema.shape;

const viewingSchema = z.object({
  viewingId: z.string(),
  seasonNumber: seasonNumberSchema,
  watchedOn: z.iso.date().nullable(),
  datePrecision: datePrecisionSchema.describe(
    'How much of watchedOn is known. For "month" or "year", the rest of it means nothing.',
  ),
  completed: z.boolean(),
  rating: ratingSchema,
  reaction: reactionSchema.nullable(),
});

const shownSuggestionSchema = z.object({
  suggestionId: z.string(),
  reason: suggestionSchema.shape.reason.describe('Why the assistant suggested it.'),
  outcome: suggestionSchema.shape.outcome,
  outcomeReason: suggestionSchema.shape.outcomeReason.describe("The owner's words."),
  suggestedAt: z.iso.datetime(),
});

const listOf = <Item extends z.ZodType>(item: Item) =>
  z.object({ total: z.int(), items: z.array(item) });

const output = z.object({
  title: z.object(titleFields),
  stub: z
    .object({
      stubId: z.string(),
      version: stub.version,
      status: stub.status,
      rating: stub.rating,
      reaction: stub.reaction.describe("The owner's words on the title as a whole."),
      whereWatched: stub.whereWatched,
      tags: stub.tags,
    })
    .nullable()
    .describe('Null if the title has no stub.'),
  history: z.object({
    isSeen: z.boolean(),
    isDropped: z.boolean(),
    isWatchlisted: z.boolean(),
    isDismissed: z.boolean(),
  }),
  viewings: listOf(viewingSchema).describe('The last logged first.'),
  suggestions: listOf(shownSuggestionSchema).describe('Newest first.'),
  next: nextSchema,
});

type Entry = NonNullable<Awaited<ReturnType<typeof readTitle>>>;

function shown(entry: Entry) {
  const { title, stub: own } = entry;
  const { id: titleId, kind, name, originalName, year, endYear } = title;
  const { runtimeMinutes, originalLanguage, genres } = title;
  return {
    title: {
      ...{ titleId, kind, name, originalName, year, endYear },
      ...{ runtimeMinutes, originalLanguage, genres },
    },
    stub: own && {
      stubId: own.id,
      version: own.version,
      status: own.status,
      rating: own.rating,
      reaction: own.reaction,
      whereWatched: own.whereWatched,
      tags: own.tags,
    },
    history: historyOf(entry),
    viewings: entry.viewings.toReversed().map((viewing) => {
      const { id: viewingId, seasonNumber, watchedOn, datePrecision } = viewing;
      const { completed, rating, reaction } = viewing;
      const when = { viewingId, seasonNumber, watchedOn, datePrecision };
      return { ...when, completed, rating, reaction };
    }),
    suggestions: entry.suggestions.toReversed().map((suggestion) => {
      const { id: suggestionId, reason, outcome, outcomeReason, createdAt } = suggestion;
      const suggestedAt = createdAt.toISOString();
      return { suggestionId, reason, outcome, outcomeReason, suggestedAt };
    }),
  };
}

export const getStubTool = defineTool({
  name: 'get_stub',
  title: 'Read one title',
  description: [
    "Gives one film or series with the owner's stub, every viewing with its rating and reaction, and what was suggested of it and answered. A stub is the owner's record of one title.",
    'It takes a titleId: find it with find_title or search_library first.',
    'Null means that nothing is recorded: say so, and never infer a rating, a reaction or a date. If `next` is not null there are more viewings or suggestions.',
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
  async run(ports, { titleId, limit, after }) {
    const entry = await readTitle(ports, titleId);
    if (!entry) return { ok: false, code: 'title_not_found' };
    const { viewings, suggestions, ...rest } = shown(entry);
    const structured = await withinSize(limit, (count) => {
      const watched = sliceOf(viewings, after, count);
      const suggested = sliceOf(suggestions, after, count);
      return {
        ...rest,
        viewings: { total: viewings.length, items: watched.items },
        suggestions: { total: suggestions.length, items: suggested.items },
        next: watched.next ?? suggested.next,
      };
    });
    const counts = `Viewings: ${viewings.length}. Suggestions: ${suggestions.length}.`;
    const lines = [
      { title: structured.title, stub: structured.stub, history: structured.history },
      ...structured.viewings.items.map((viewing) => ({ viewing })),
      ...structured.suggestions.items.map((suggestion) => ({ suggestion })),
    ];
    const text = dataText(`${counts}${moreText(structured.next)}`, lines);
    return { ok: true, structured, text };
  },
});

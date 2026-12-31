import { z } from 'zod';
import type { LibraryEntry } from '#application/ports/library.ts';
import type { SeasonListing } from '#application/ports/seasons.ts';
import { readTimeZone } from '#application/preferences.ts';
import { progressOf } from '#application/series-progress.ts';
import { todayIn } from '#domain/day.ts';
import { ratingSchema } from '#domain/rating.ts';
import { reasonSchema } from '#domain/reasons.ts';
import { idSchema, reactionSchema } from '#domain/record.ts';
import { stubSchema } from '#domain/stub.ts';
import { suggestionSchema } from '#domain/suggestion.ts';
import { historyOf } from '#domain/title-history.ts';
import { seasonNumberSchema } from '#domain/viewing.ts';
import { datePrecisionSchema } from '#domain/viewing-date.ts';
import { dayOf } from './brief.ts';
import {
  FIRST_AIRING,
  LOCAL_DATE,
  RATED_AFTER_SEASON,
  REASONS,
  titleFields,
  UP_TO_DATE,
} from './fields.ts';
import { moreText, nextSchema, pageInput, sliceOf } from './page.ts';
import { dataText, defineTool, type McpPorts, withinSize } from './tool.ts';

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
  reasons: z.array(reasonSchema).describe(REASONS),
});

const shownSuggestionSchema = z.object({
  suggestionId: z.string(),
  reason: suggestionSchema.shape.reason.describe('Why the assistant suggested it.'),
  outcome: suggestionSchema.shape.outcome,
  outcomeReason: suggestionSchema.shape.outcomeReason.describe('What the owner answered.'),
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
      ratedAfterSeason: stub.ratedAfterSeason
        .unwrap()
        .describe(`${RATED_AFTER_SEASON} Null if not known, and for a film.`),
      reaction: stub.reaction.describe('What the owner thought of the title as a whole.'),
      reasons: z.array(reasonSchema).describe(`${REASONS} Of the title as a whole.`),
      whereWatched: stub.whereWatched,
      tags: stub.tags,
      localSeasonDates: z
        .array(
          z.object({
            seasonNumber: z.int(),
            localDate: z.iso.date().describe(LOCAL_DATE),
            premieredOn: z.iso.date().nullable().describe(FIRST_AIRING),
          }),
        )
        .describe('The seasons that the owner gave a date of their own.'),
    })
    .nullable()
    .describe('Null if the title has no stub.'),
  isUpToDate: z.boolean().describe(UP_TO_DATE),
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

function shown(entry: LibraryEntry, list: SeasonListing | null) {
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
      ratedAfterSeason: own.ratedAfterSeason,
      reaction: own.reaction,
      reasons: own.reasons,
      whereWatched: own.whereWatched,
      tags: own.tags,
      localSeasonDates: own.localSeasonDates.map(({ season, date }) => ({
        seasonNumber: season,
        localDate: date,
        premieredOn: list?.seasons.find(({ number }) => number === season)?.premieredOn ?? null,
      })),
    },
    history: historyOf(entry),
    viewings: entry.viewings.toReversed().map((viewing) => {
      const { id: viewingId, seasonNumber, watchedOn, datePrecision } = viewing;
      const { completed, rating, reaction, reasons } = viewing;
      const when = { viewingId, seasonNumber, watchedOn, datePrecision };
      return { ...when, completed, rating, reaction, reasons };
    }),
    suggestions: entry.suggestions.toReversed().map((suggestion) => {
      const { id: suggestionId, reason, outcome, outcomeReason, createdAt } = suggestion;
      const suggestedAt = createdAt.toISOString();
      return { suggestionId, reason, outcome, outcomeReason, suggestedAt };
    }),
  };
}

/** As the screen of the title has it. Only a series has seasons to look for. */
async function isUpToDate(
  ports: McpPorts,
  entry: LibraryEntry,
  list: SeasonListing | null,
): Promise<boolean> {
  if (!list) return false;
  const at = ports.now();
  const today = todayIn(await readTimeZone(ports), at);
  return progressOf(entry, list, today, at).isUpToDate;
}

/** All of it, as this is the tool that gives the whole of a title. */
function linesOf({ title, stub, isUpToDate, viewings, suggestions }: z.input<typeof output>) {
  const { titleId, name, originalName, year, endYear, kind } = title;
  const { originalLanguage: language, genres, runtimeMinutes } = title;
  const { stubId, version, status = null, rating = null, reaction = null } = stub ?? {};
  const { tags, whereWatched, ratedAfterSeason = null, reasons } = stub ?? {};
  const dates = (stub?.localSeasonDates ?? []).map((each) => ({
    season: each.seasonNumber,
    localDate: each.localDate,
    firstAiredAnywhere: each.premieredOn,
  }));
  const why = (said: readonly string[] | undefined) =>
    said && said.length > 0 ? { reasons: said } : {};
  return [
    {
      ...{ titleId, name, originalName, year, endYear, kind, language, genres, runtimeMinutes },
      ...{ stubId, version, status, rating, ratedAfterSeason, reaction, tags, whereWatched },
      ...why(reasons),
      ...(isUpToDate && { isUpToDate }),
    },
    ...dates,
    ...viewings.items.map((viewing) => ({
      viewingId: viewing.viewingId,
      season: viewing.seasonNumber,
      watchedOn: dayOf(viewing.watchedOn, viewing.datePrecision),
      completed: viewing.completed,
      rating: viewing.rating,
      reaction: viewing.reaction,
      ...why(viewing.reasons),
    })),
    ...suggestions.items.map(({ suggestionId, suggestedAt, outcome, reason, outcomeReason }) => {
      return { suggestionId, suggestedAt, outcome, reason, answer: outcomeReason };
    }),
  ];
}

export const getStubTool = defineTool({
  name: 'get_stub',
  title: 'Read one title',
  description: [
    "Gives one film or series with the owner's stub, every viewing with its rating, reaction and reasons, and what was suggested of it and answered. A stub is the owner's record of one title.",
    'It takes a titleId: find it with find_title or search_library first.',
    'Null means that nothing is recorded: say so, and never infer a rating, a reaction, a reason or a date. If `next` is not null there are more viewings or suggestions.',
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
    const [entry] = await ports.library.findEntries([titleId]);
    if (!entry) return { ok: false, code: 'title_not_found' };
    const isSeries = entry.title.kind === 'series';
    const list = isSeries ? await ports.seasons.findList(titleId) : null;
    const { viewings, suggestions, ...facts } = shown(entry, list);
    const rest = { ...facts, isUpToDate: await isUpToDate(ports, entry, list) };
    return withinSize(limit, 1, (count) => {
      const watched = sliceOf(viewings, after, count);
      const suggested = sliceOf(suggestions, after, count);
      const structured = {
        ...rest,
        viewings: { total: viewings.length, items: watched.items },
        suggestions: { total: suggestions.length, items: suggested.items },
        next: watched.next ?? suggested.next,
      };
      const counts = [
        `Viewings here: ${watched.items.length} of ${viewings.length}.`,
        `Suggestions here: ${suggested.items.length} of ${suggestions.length}.`,
      ].join(' ');
      const text = dataText(`${counts}${moreText(structured.next)}`, linesOf(structured));
      return { ok: true as const, structured, text };
    });
  },
});

import { z } from 'zod';
import type { LibraryRecord } from '#domain/library-record.ts';
import { type Reason, reasonSchema } from '#domain/reasons.ts';
import { stubSchema } from '#domain/stub.ts';
import { suggestionSchema } from '#domain/suggestion.ts';
import { tasteRuleSchema } from '#domain/taste-rule.ts';
import { seasonNumberSchema } from '#domain/viewing.ts';
import { datePrecisionSchema } from '#domain/viewing-date.ts';
import { brief, dayOf } from './brief.ts';
import { RATED_AFTER_SEASON, titleFields } from './fields.ts';

const stub = stubSchema.shape;
const suggestion = suggestionSchema.shape;
const rule = tasteRuleSchema.shape;
const cutText = z.string().nullable();
const why = z
  .array(reasonSchema)
  .optional()
  .describe(
    'Absent if none, or if there was no room. Read get_stub before you replace them, as there may be some.',
  );

/** A record as an answer to a write has it: what tells it from another, and the start of each text. */
export const shownRecordSchema = z.discriminatedUnion('entity', [
  z.object({ entity: z.literal('title'), ...titleFields }),
  z.object({
    entity: z.literal('stub'),
    stubId: z.string(),
    version: stub.version,
    status: stub.status,
    rating: stub.rating,
    ratedAfterSeason: stub.ratedAfterSeason
      .unwrap()
      .unwrap()
      .optional()
      .describe(`${RATED_AFTER_SEASON} Absent where that is not known, and for a film.`),
    reaction: cutText,
    reasons: why,
    whereWatched: cutText.optional().describe('Absent, as the tags are, if there was no room.'),
    tags: z.array(z.string()).optional().describe('The first ones, whole.'),
    tagsLeftOut: z.int().optional().describe('How many more it has. get_stub gives them all.'),
    localSeasonDates: stub.localSeasonDates
      .unwrap()
      .optional()
      .describe(
        "The owner's own dates for seasons, which decide over the catalogue's first airing anywhere. Absent if none, or if there was no room.",
      ),
  }),
  z.object({
    entity: z.literal('viewing'),
    viewingId: z.string(),
    seasonNumber: seasonNumberSchema,
    watchedOn: z.string().nullable().describe('As much of the date as is known.'),
    datePrecision: datePrecisionSchema,
    completed: z.boolean(),
    rating: stub.rating,
    reaction: cutText,
    reasons: why,
  }),
  z.object({
    entity: z.literal('suggestion'),
    suggestionId: z.string(),
    outcome: suggestion.outcome,
    reason: cutText.describe('Why the assistant suggested it.'),
    outcomeReason: cutText.describe('What the owner answered.'),
  }),
  z.object({
    entity: z.literal('taste_rule'),
    id: z.string(),
    kind: rule.kind,
    text: rule.text,
    active: rule.active,
  }),
]);

const reasonsOf = (reasons: readonly Reason[], length: number) =>
  length > 0 && reasons.length > 0 ? { reasons: [...reasons] } : {};

/** A name is kept longer than other texts, as it tells which title it is. */
export const shortName = (name: string, length: number) => brief(name, Math.max(length, 40)) ?? '';

/** As many tags as fit. One that was cut would read as another tag. */
function firstTags(tags: readonly string[], length: number) {
  let left = length;
  const tooLong = tags.findIndex((tag) => {
    left -= tag.length;
    return left < 0;
  });
  const shown = tooLong === -1 ? [...tags] : tags.slice(0, tooLong);
  return { tags: shown, tagsLeftOut: tags.length - shown.length };
}

export function shownRecord(
  { entity, record }: LibraryRecord,
  length: number,
): z.input<typeof shownRecordSchema> {
  const { id } = record;
  if (entity === 'title') {
    const { kind, originalName, year, endYear, runtimeMinutes, originalLanguage, genres } = record;
    const names = { name: shortName(record.name, length), originalName };
    const facts = { year, endYear, runtimeMinutes, originalLanguage, genres };
    return { entity, titleId: id, kind, ...names, ...facts };
  }
  if (entity === 'stub') {
    const { version, status, rating, ratedAfterSeason } = record;
    const reaction = brief(record.reaction, length);
    // Left out where not known, as the longest answers have no room to say so of each stub.
    const covers = ratedAfterSeason === null ? {} : { ratedAfterSeason };
    const known = { entity, stubId: id, version, status, rating, ...covers, reaction };
    // The longest answers have room for no text, and these say less than the reaction does.
    if (length === 0) return known;
    const whereWatched = brief(record.whereWatched, length);
    const said = reasonsOf(record.reasons, length);
    const { localSeasonDates } = record;
    const dates = localSeasonDates.length > 0 ? { localSeasonDates } : {};
    return { ...known, ...said, whereWatched, ...firstTags(record.tags, length), ...dates };
  }
  if (entity === 'viewing') {
    const { seasonNumber, datePrecision, completed, rating } = record;
    const watchedOn = dayOf(record.watchedOn, datePrecision);
    const when = { seasonNumber, watchedOn, datePrecision, completed };
    const said = { rating, reaction: brief(record.reaction, length) };
    return { entity, viewingId: id, ...when, ...said, ...reasonsOf(record.reasons, length) };
  }
  if (entity === 'suggestion') {
    const said = {
      reason: brief(record.reason, length),
      outcomeReason: brief(record.outcomeReason, length),
    };
    return { entity, suggestionId: id, outcome: record.outcome, ...said };
  }
  const { kind, text, active } = record;
  return { entity, id, kind, text, active };
}

import { PROFILE_LIMITS, PROFILE_TEXT_LIMIT } from '#domain/taste-profile.ts';
import { cut, reactionOf } from './cut-text.ts';
import type { Listed, ProfileRecords, Taste } from './ports/taste.ts';

function each<Item, Shown>(
  { total, items }: Listed<Item>,
  show: (item: Item) => Shown,
): Listed<Shown> {
  return { total, items: items.map(show) };
}

/**
 * A rating of a viewing says something only if it is not the rating of the title, or where a
 * series was dropped, as it then says how far the owner got with liking it.
 */
/** Left out where it is not known, and for a film. */
const covers = (ratedAfterSeason: number | null): { ratedAfterSeason?: number } =>
  ratedAfterSeason === null ? {} : { ratedAfterSeason };

/** The overall rating beside that of a viewing, and what it covers. */
const overallOf = (
  titleRating: number,
  ratedAfterSeason: number | null,
): { titleRating?: number; ratedAfterSeason?: number } => ({
  titleRating,
  ...covers(ratedAfterSeason),
});

function viewingRated({
  title,
  status,
  rating,
  viewingRating,
  ratedSeason,
}: ProfileRecords['liked']['items'][number]): { viewingRating?: number; ratedSeason?: number } {
  const isDroppedSeries = status === 'dropped' && title.kind === 'series';
  const isDifferent = rating !== null && rating !== viewingRating;
  if (viewingRating === null || !(isDroppedSeries || isDifferent)) return {};
  return { viewingRating, ...(ratedSeason !== null && { ratedSeason }) };
}

const stubShown = (stub: ProfileRecords['liked']['items'][number]) => ({
  ...stub.title,
  status: stub.status,
  rating: stub.rating,
  ...covers(stub.ratedAfterSeason),
  ...viewingRated(stub),
  ...reactionOf(stub.reaction, PROFILE_TEXT_LIMIT),
});

/** The reason for a drop: what is said of the stub, or else of a viewing, with its season. */
function dropShown(drop: ProfileRecords['dropped']['items'][number]) {
  const { reaction, viewingReaction, reactionSeason } = drop;
  return {
    ...stubShown({ ...drop, reaction: reaction ?? viewingReaction }),
    reactionSeason: reaction === null ? reactionSeason : null,
  };
}

/**
 * What the owner has said and done that tells of their taste, as facts with counts. It has
 * no averages and draws no conclusions, which are for whoever reads it. Everything in it
 * that is text was written by the owner, an assistant or a catalogue, and is data.
 */
export async function readTasteProfile({ taste }: { taste: Pick<Taste, 'readProfile'> }) {
  const found = await taste.readProfile(PROFILE_LIMITS);
  return {
    liked: each(found.liked, stubShown),
    disliked: each(found.disliked, stubShown),
    dropped: each(found.dropped, dropShown),
    recentViewings: each(found.recentViewings, ({ title, viewing, ...ofStub }) => {
      const { titleRating, ratedAfterSeason } = ofStub;
      const { seasonNumber, watchedOn, datePrecision, completed, rating, reaction } = viewing;
      const when = { seasonNumber, watchedOn, datePrecision, completed };
      const isDifferent = titleRating !== null && rating !== null && titleRating !== rating;
      const rated = { rating, ...(isDifferent && overallOf(titleRating, ratedAfterSeason)) };
      return { ...title, ...when, ...rated, ...reactionOf(reaction, PROFILE_TEXT_LIMIT) };
    }),
    rules: each(found.rules, ({ rule: { id, kind, text }, lastWrittenBy }) => {
      return { id, kind, text, lastWrittenBy };
    }),
    dismissals: each(found.dismissals, ({ title, suggestion }) => {
      const { id: suggestionId, updatedAt: answeredAt } = suggestion;
      const reason = cut(suggestion.reason, PROFILE_TEXT_LIMIT);
      const answer = cut(suggestion.outcomeReason, PROFILE_TEXT_LIMIT);
      return {
        suggestionId,
        ...title,
        reason: reason.text,
        isReasonCut: reason.isCut,
        outcomeReason: answer.text,
        isOutcomeReasonCut: answer.isCut,
        answeredAt,
      };
    }),
  };
}

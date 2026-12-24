import { PROFILE_LIMITS, PROFILE_TEXT_LIMIT } from '#domain/taste-profile.ts';
import type { Listed, ProfileRecords, Taste } from './ports/taste.ts';

/** A text as far as a profile gives it, without half a character at the end. */
function cut(text: string | null) {
  const isCut = text !== null && text.length > PROFILE_TEXT_LIMIT;
  const kept = isCut ? text.slice(0, PROFILE_TEXT_LIMIT).replace(/[\uD800-\uDBFF]$/, '') : text;
  return { text: kept, isCut };
}

function reactionOf(reaction: string | null) {
  const { text, isCut } = cut(reaction);
  return { reaction: text, isReactionCut: isCut };
}

function each<Item, Shown>(
  { total, items }: Listed<Item>,
  show: (item: Item) => Shown,
): Listed<Shown> {
  return { total, items: items.map(show) };
}

const stubShown = ({
  title,
  status,
  rating,
  reaction,
}: ProfileRecords['liked']['items'][number]) => ({
  ...title,
  status,
  rating,
  ...reactionOf(reaction),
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
    recentViewings: each(found.recentViewings, ({ title, viewing }) => {
      const { seasonNumber, watchedOn, datePrecision, completed, rating, reaction } = viewing;
      const when = { seasonNumber, watchedOn, datePrecision, completed };
      return { ...title, ...when, rating, ...reactionOf(reaction) };
    }),
    rules: each(found.rules, ({ rule: { id, kind, text }, lastWrittenBy }) => {
      return { id, kind, text, lastWrittenBy };
    }),
    dismissals: each(found.dismissals, ({ title, suggestion }) => {
      const { id: suggestionId, updatedAt: answeredAt } = suggestion;
      const reason = cut(suggestion.reason);
      const answer = cut(suggestion.outcomeReason);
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

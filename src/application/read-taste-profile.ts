import { PROFILE_LIMITS, PROFILE_TEXT_LIMIT } from '#domain/taste-profile.ts';
import type { Listed, ProfileRecords, Taste } from './ports/taste.ts';

/** A reaction as far as a profile gives it, without half a character at the end. */
function cut(reaction: string | null) {
  const isCut = reaction !== null && reaction.length > PROFILE_TEXT_LIMIT;
  const kept = isCut
    ? reaction.slice(0, PROFILE_TEXT_LIMIT).replace(/[\uD800-\uDBFF]$/, '')
    : reaction;
  return { reaction: kept, isReactionCut: isCut };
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
  ...cut(reaction),
});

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
    dropped: each(found.dropped, stubShown),
    recentViewings: each(found.recentViewings, ({ title, viewing }) => {
      const { seasonNumber, watchedOn, datePrecision, completed, rating, reaction } = viewing;
      const when = { seasonNumber, watchedOn, datePrecision, completed };
      return { ...title, ...when, rating, ...cut(reaction) };
    }),
    rules: each(found.rules, ({ id, kind, text }) => ({ id, kind, text })),
    dismissals: each(found.dismissals, ({ title, suggestion }) => {
      const { id: suggestionId, reason, outcomeReason, updatedAt: answeredAt } = suggestion;
      return { suggestionId, ...title, reason, outcomeReason, answeredAt };
    }),
  };
}

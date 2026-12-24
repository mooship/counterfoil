import type { Stub } from './stub.ts';
import type { Suggestion } from './suggestion.ts';
import type { Viewing } from './viewing.ts';

export type TitleHistory = {
  stub: Stub | null;
  viewings: readonly Viewing[];
  suggestions: readonly Suggestion[];
};

/** The suggestion that the owner answered last, which says whether the title is turned down. */
export function latestAnswer(suggestions: readonly Suggestion[]): Suggestion | null {
  const order = (each: Suggestion) => `${each.updatedAt.toISOString()} ${each.id}`;
  return suggestions
    .filter(({ outcome }) => outcome !== 'open')
    .reduce<Suggestion | null>(
      (latest, each) => (latest && order(latest) > order(each) ? latest : each),
      null,
    );
}

/**
 * What the owner has said that still tells against suggesting the title: a dismissal
 * that was the last answer, and having seen it, which no later answer takes back.
 */
export function standingAnswers(suggestions: readonly Suggestion[]): Suggestion[] {
  const latest = latestAnswer(suggestions);
  const seen = latestAnswer(suggestions.filter(({ outcome }) => outcome === 'already_seen'));
  const dismissal = latest?.outcome === 'dismissed' ? latest : null;
  return [dismissal, seen].flatMap((each) => each ?? []);
}

/** What can be said of a title without guessing. It may be several of these at once. */
export function historyOf({ stub, viewings, suggestions }: TitleHistory) {
  const answer = latestAnswer(suggestions);
  return {
    /** Started counts, so a series that was dropped or is being watched is seen. */
    isSeen:
      viewings.length > 0 ||
      (stub !== null && stub.status !== 'want') ||
      suggestions.some(({ outcome }) => outcome === 'already_seen'),
    isDropped: stub?.status === 'dropped',
    isWatchlisted: stub?.status === 'want',
    isDismissed: answer?.outcome === 'dismissed',
  };
}

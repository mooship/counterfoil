import type { Stub } from './stub.ts';
import type { Suggestion } from './suggestion.ts';

/** As much of a suggestion as says what became of it. */
type Answered = Pick<Suggestion, 'id' | 'outcome' | 'updatedAt'>;

export type TitleHistory = {
  stub: Pick<Stub, 'status'> | null;
  /** Only how many there are matters. */
  viewings: { readonly length: number };
  suggestions: readonly Answered[];
};

/** The suggestion that the owner answered last, which says whether the title is turned down. */
export function latestAnswer<Each extends Answered>(suggestions: readonly Each[]): Each | null {
  const order = (each: Answered) => `${each.updatedAt.toISOString()} ${each.id}`;
  return suggestions
    .filter(({ outcome }) => outcome !== 'open')
    .reduce<Each | null>(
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

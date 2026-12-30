import type { LibraryRecord } from '#domain/library-record.ts';
import { joiningPosition } from '#domain/order-watchlist.ts';
import type { ResolveSuggestions } from '#domain/resolve-suggestions.ts';
import type { Stub } from '#domain/stub.ts';
import type { Suggestion } from '#domain/suggestion.ts';
import { latestAnswer } from '#domain/title-history.ts';
import {
  accept,
  answerRequest,
  type Making,
  type PlannedItem,
  type RequestResult,
  refuse,
  type Sender,
  type WritePorts,
} from './answer-request.ts';
import type { Library, Write } from './ports/library.ts';
import type { Taste } from './ports/taste.ts';

export type ResolvePorts = WritePorts & { taste: Pick<Taste, 'findSuggestions'> };

type Answer = ResolveSuggestions['suggestions'][number];
/** A suggestion as the items before have left it. */
type Draft = { before: Suggestion; suggestion: Suggestion };

/** The suggestion as answered, the same one if there is nothing to change, or null if refused. */
function answered(current: Suggestion, { outcome, reason, replace }: Answer): Suggestion | null {
  const isSame = current.outcome === outcome;
  if (isSame && (reason === undefined || reason === current.outcomeReason)) return current;
  const isNew = current.outcome === 'open' || (isSame && current.outcomeReason === null);
  if (!isNew && !replace) return null;
  return { ...current, outcome, outcomeReason: reason ?? null };
}

/** What is there of the titles, which the items add to as they are taken. */
type Titles = {
  stubs: Map<string, Stub>;
  /** Those of the stubs that are to be made. */
  added: Map<string, Stub>;
  /** When the latest answer of each title was given. */
  answeredAt: Map<string, Date>;
};

async function titlesOf(library: Library, drafts: Iterable<Draft>): Promise<Titles> {
  const titleIds = [...new Set([...drafts].map(({ before }) => before.titleId))];
  const found = titleIds.length > 0 ? await library.findEntries(titleIds) : [];
  const titles: Titles = { stubs: new Map(), added: new Map(), answeredAt: new Map() };
  for (const entry of found) {
    if (!entry) continue;
    const { id } = entry.title;
    const answer = latestAnswer(entry.suggestions);
    if (entry.stub) titles.stubs.set(id, entry.stub);
    if (answer) titles.answeredAt.set(id, answer.updatedAt);
  }
  return titles;
}

/**
 * Later than every answer the title has, so that of two in one request, or while the
 * clock stands still, the later one is the later answer.
 */
function answerTime({ answeredAt }: Titles, titleId: string, { at }: Making): Date {
  const last = answeredAt.get(titleId);
  const time = last && last >= at ? new Date(last.getTime() + 1) : at;
  answeredAt.set(titleId, time);
  return time;
}

/** What accepting a title without a stub makes: a place on the watchlist. */
function wanted(titleId: string, { at, newId }: Making, place: number): Stub {
  const made = { id: newId(), createdAt: at, updatedAt: at, titleId, version: 1 };
  const unsaid = { rating: null, reaction: null, ratedAfterSeason: null, whereWatched: null };
  const empty = { reasons: [], colour: null, localSeasonDates: [], tags: [] };
  const watchlistPosition = joiningPosition(at, place);
  return { ...made, ...unsaid, ...empty, status: 'want', watchlistPosition };
}

/** What one item came to, before it is known how the whole request leaves things. */
type Step = { draft: null } | { draft: Draft; outcome: 'saved' | 'unchanged' | 'already_resolved' };

/** Takes one answer, which may add a stub to those there are and those to be made. */
function take(draft: Draft, item: Answer, titles: Titles, make: Making): Step {
  const { stubs, added } = titles;
  const current = draft.suggestion;
  const next = answered(current, item);
  if (!next) return { draft, outcome: 'already_resolved' };
  if (next === current) return { draft, outcome: 'unchanged' };

  // A reason added later leaves the answer as old as it was, so that a newer one stays ahead.
  const updatedAt =
    next.outcome === current.outcome
      ? current.updatedAt
      : answerTime(titles, current.titleId, make);
  draft.suggestion = { ...next, updatedAt };
  const { titleId, outcome } = draft.suggestion;
  if (outcome === 'accepted' && !stubs.has(titleId)) {
    const stub = wanted(titleId, make, added.size);
    stubs.set(titleId, stub);
    added.set(titleId, stub);
  }
  return { draft, outcome: 'saved' };
}

/**
 * One write for each changed suggestion, but one for all of a title that gets a stub, so
 * that no reply shows a stub that another write was to make. Each is under the ID of
 * every suggestion that relies on it.
 */
function writesFor(
  drafts: ReadonlyMap<string, Draft>,
  added: ReadonlyMap<string, Stub>,
  { change }: Making,
): Map<string, Write> {
  const groups = new Map<string, Draft[]>();
  for (const draft of drafts.values()) {
    const { id, titleId } = draft.before;
    const key = added.has(titleId) ? titleId : id;
    groups.set(key, [...(groups.get(key) ?? []), draft]);
  }
  const writes = new Map<string, Write>();
  for (const [key, group] of groups) {
    const stub = added.get(key);
    const changes = [
      ...(stub ? [change('stub', null, stub)] : []),
      ...group
        .filter(({ before, suggestion }) => before !== suggestion)
        .map(({ before, suggestion }) => change('suggestion', before, suggestion)),
    ];
    if (changes.length === 0) continue;
    const write = { changes };
    for (const { before } of group) writes.set(before.id, write);
  }
  return writes;
}

function planned(
  step: Step,
  stubs: ReadonlyMap<string, Stub>,
  writes: ReadonlyMap<string, Write>,
): PlannedItem {
  if (!step.draft) return { reply: refuse('suggestion_not_found') };
  const {
    outcome,
    draft: { suggestion },
  } = step;
  const write = writes.get(suggestion.id);
  const answer = { entity: 'suggestion', record: suggestion } as const;
  if (outcome === 'already_resolved') return { reply: refuse(outcome, [answer]), write };
  const stub = stubs.get(suggestion.titleId);
  const records: LibraryRecord[] = stub ? [answer, { entity: 'stub', record: stub }] : [answer];
  return { reply: accept(outcome, records), write };
}

/**
 * Keeps what the owner said to suggestions. Accepting one puts the title on the watchlist
 * if it has no stub, and leaves a stub that is there as it is. Saying that it was seen
 * makes no stub, because nothing is known of how much was seen or when.
 */
export function resolveSuggestions(
  ports: ResolvePorts,
  input: ResolveSuggestions,
  sender: Sender,
): Promise<RequestResult> {
  const request = { operation: 'resolve_suggestions', input, sender };
  return answerRequest(ports, request, async (make) => {
    const ids = [...new Set(input.suggestions.map(({ suggestionId }) => suggestionId))];
    const found = await ports.taste.findSuggestions(ids);
    const drafts = new Map<string, Draft>(
      found.flatMap((each) => (each ? [[each.id, { before: each, suggestion: each }]] : [])),
    );
    const titles = await titlesOf(ports.library, drafts.values());

    const steps = input.suggestions.map((item): Step => {
      const draft = drafts.get(item.suggestionId);
      return draft ? take(draft, item, titles, make) : { draft: null };
    });
    const writes = writesFor(drafts, titles.added, make);
    return steps.map((step) => planned(step, titles.stubs, writes));
  });
}

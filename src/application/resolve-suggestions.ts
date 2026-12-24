import type { LibraryRecord } from '#domain/library-record.ts';
import type { ResolveSuggestions } from '#domain/resolve-suggestions.ts';
import type { Stub } from '#domain/stub.ts';
import type { Suggestion } from '#domain/suggestion.ts';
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
/** A suggestion as the items before have left it, with the write that does that. */
type Draft = { before: Suggestion; suggestion: Suggestion; write?: Write };

/** The suggestion as answered, the same one if there is nothing to change, or null if refused. */
function answered(current: Suggestion, { outcome, reason, replace }: Answer): Suggestion | null {
  const isSame = current.outcome === outcome;
  if (isSame && (reason === undefined || reason === current.outcomeReason)) return current;
  const isNew = current.outcome === 'open' || (isSame && current.outcomeReason === null);
  if (!isNew && !replace) return null;
  return { ...current, outcome, outcomeReason: reason ?? null };
}

async function stubsOf(library: Library, drafts: Iterable<Draft>): Promise<Map<string, Stub>> {
  const titleIds = [...new Set([...drafts].map(({ before }) => before.titleId))];
  const entries = titleIds.length > 0 ? await library.findEntries(titleIds) : [];
  return new Map(
    entries.flatMap((entry) => (entry?.stub ? [[entry.stub.titleId, entry.stub]] : [])),
  );
}

/** What accepting a title without a stub makes: a place on the watchlist. */
function wanted(titleId: string, { at, newId }: Making): Stub {
  const made = { id: newId(), createdAt: at, updatedAt: at, titleId, version: 1 };
  const unsaid = { rating: null, reaction: null, whereWatched: null, colour: null, tags: [] };
  return { ...made, ...unsaid, status: 'want' };
}

/** What one item came to, before it is known how the whole request leaves things. */
type Step = { draft: null } | { draft: Draft; outcome: 'saved' | 'unchanged' | 'already_resolved' };

/** Takes one answer, which may add a stub to those there are. */
function take(draft: Draft, item: Answer, stubs: Map<string, Stub>, make: Making): Step {
  const { before, suggestion: current, write } = draft;
  const next = answered(current, item);
  if (!next) return { draft, outcome: 'already_resolved' };
  if (next === current) return { draft, outcome: 'unchanged' };

  const suggestion = { ...next, updatedAt: make.at };
  const added =
    suggestion.outcome === 'accepted' && !stubs.has(suggestion.titleId)
      ? wanted(suggestion.titleId, make)
      : null;
  if (added) stubs.set(added.titleId, added);
  // An earlier item may have made the stub in the write that this one adds to.
  const others = write?.changes.filter(({ entity }) => entity !== 'suggestion') ?? [];
  draft.suggestion = suggestion;
  draft.write = Object.assign(write ?? {}, {
    changes: [
      ...others,
      ...(added ? [make.change('stub', null, added)] : []),
      make.change('suggestion', before, suggestion),
    ],
  });
  return { draft, outcome: 'saved' };
}

function planned(step: Step, stubs: ReadonlyMap<string, Stub>): PlannedItem {
  if (!step.draft) return { reply: refuse('suggestion_not_found') };
  const {
    outcome,
    draft: { suggestion, write },
  } = step;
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
    const stubs = await stubsOf(ports.library, drafts.values());

    const steps = input.suggestions.map((item): Step => {
      const draft = drafts.get(item.suggestionId);
      return draft ? take(draft, item, stubs, make) : { draft: null };
    });
    return steps.map((step) => planned(step, stubs));
  });
}

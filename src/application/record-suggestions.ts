import type { LibraryRecord } from '#domain/library-record.ts';
import type { RecordSuggestions } from '#domain/record-suggestions.ts';
import type { Suggestion } from '#domain/suggestion.ts';
import { historyOf, latestAnswer } from '#domain/title-history.ts';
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
import type { LibraryEntry, Write } from './ports/library.ts';

type Item = RecordSuggestions['suggestions'][number];
/** The open suggestion of a title, and the write that makes it if this request does. */
type Open = { suggestion: Suggestion; write?: Write };

const shown = (suggestion: Suggestion) => ({ entity: 'suggestion', record: suggestion }) as const;

function stubOf({ stub }: LibraryEntry): LibraryRecord[] {
  return stub ? [{ entity: 'stub', record: stub }] : [];
}

/** Why the title is not to be suggested without saying so, with what shows it. */
function refusalFor(entry: LibraryEntry) {
  const { isSeen, isDismissed } = historyOf(entry);
  if (!isSeen && !isDismissed) return null;
  const answer = latestAnswer(entry.suggestions);
  const said = answer && answer.outcome !== 'accepted' ? [shown(answer)] : [];
  return refuse(isDismissed ? 'dismissed_before' : 'seen_before', [...said, ...stubOf(entry)]);
}

function unchanged(entry: LibraryEntry, { suggestion, write }: Open, { reason }: Item) {
  const notSaved = suggestion.reason === reason ? [] : (['reason'] as const);
  const records = [shown(suggestion), ...stubOf(entry)];
  return { reply: accept('unchanged', records, [...notSaved]), write };
}

function added(entry: LibraryEntry, { titleId, reason }: Item, { at, newId, change }: Making) {
  const suggestion: Suggestion = {
    id: newId(),
    createdAt: at,
    updatedAt: at,
    titleId,
    reason,
    outcome: 'open',
    outcomeReason: null,
  };
  const write: Write = { changes: [change('suggestion', null, suggestion)] };
  const records = [shown(suggestion), ...stubOf(entry)];
  return { open: { suggestion, write }, planned: { reply: accept('saved', records), write } };
}

/**
 * Keeps what was suggested and why. A title has one open suggestion, which stays as it is.
 * What the owner has seen or turned down is refused with what they did, unless the caller
 * says to suggest it all the same. No earlier answer is ever changed.
 */
export function recordSuggestions(
  ports: WritePorts,
  input: RecordSuggestions,
  sender: Sender,
): Promise<RequestResult> {
  const request = { operation: 'record_suggestions', input, sender };
  return answerRequest(ports, request, async (make) => {
    const titleIds = [...new Set(input.suggestions.map(({ titleId }) => titleId))];
    const found = await ports.library.findEntries(titleIds);
    const entries = new Map(found.flatMap((entry) => (entry ? [[entry.title.id, entry]] : [])));
    const open = new Map<string, Open>();
    for (const [titleId, { suggestions }] of entries) {
      const suggestion = suggestions.find(({ outcome }) => outcome === 'open');
      if (suggestion) open.set(titleId, { suggestion });
    }

    return input.suggestions.map((item): PlannedItem => {
      const entry = entries.get(item.titleId);
      if (!entry) return { reply: refuse('title_not_found') };
      const already = open.get(item.titleId);
      if (already) return unchanged(entry, already, item);
      const refused = item.despiteHistory ? null : refusalFor(entry);
      if (refused) return { reply: refused };
      const made = added(entry, item, make);
      open.set(item.titleId, made.open);
      return made.planned;
    });
  });
}

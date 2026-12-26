import { todayIn } from '#domain/day.ts';
import type { LogViewings } from '#domain/log-viewings.ts';
import { overallRatingAfterViewing } from '#domain/overall-rating.ts';
import type { Rating } from '#domain/rating.ts';
import type { Stub } from '#domain/stub.ts';
import { findRepeat, seasonFitsKind, type Viewing } from '#domain/viewing.ts';
import { knownPartOf, viewingDateSchema } from '#domain/viewing-date.ts';
import { statusAfterViewing } from '#domain/viewing-status.ts';
import {
  answerRequest,
  type Making,
  type RequestResult,
  refuse,
  type Sender,
  type WritePorts,
} from './answer-request.ts';
import { planStubs, type StubDraft } from './plan-stubs.ts';
import { readTimeZone, type TimeZonePorts } from './preferences.ts';

type ViewingToLog = LogViewings['viewings'][number];

export type LogPorts = WritePorts & TimeZonePorts;

function viewingFrom(item: ViewingToLog, stubId: string, { at, newId }: Making): Viewing {
  const { seasonNumber, completed = true, rating, reaction, datePrecision } = item;
  const date = viewingDateSchema.parse({ watchedOn: knownPartOf(item), datePrecision });
  const made = { id: newId(), createdAt: at, updatedAt: at, stubId };
  return { ...made, seasonNumber, completed, rating, reaction, ...date };
}

/**
 * Puts a viewing that is new or changed into the draft, and its effect on the stub.
 * `newRating` is only what the item brought, as the owner may have cleared an older one.
 */
function put(
  draft: StubDraft,
  viewing: Viewing,
  newRating: Rating,
  { resultingStatus }: ViewingToLog,
): void {
  const { kind } = draft.entry.title;
  const others = draft.viewings.filter(({ id }) => id !== viewing.id);
  draft.viewings = [...others, viewing];
  const rating = overallRatingAfterViewing({
    kind,
    overall: draft.stub.rating,
    viewing: newRating,
    isFirstViewing: others.length === 0,
  });
  const status =
    draft.isStatusSaid && !resultingStatus
      ? draft.stub.status
      : statusAfterViewing({ kind, completed: viewing.completed, resultingStatus });
  draft.stub = { ...draft.stub, rating, status };
  draft.isStatusSaid ||= resultingStatus !== undefined;
}

/** What an item says that is not so, once every item has been dealt with. */
function notSavedOf(item: ViewingToLog, viewing: Viewing, stub: Stub) {
  const { completed, rating, reaction, resultingStatus } = item;
  const differs = {
    completed: completed !== undefined && completed !== viewing.completed,
    rating: rating !== null && rating !== viewing.rating,
    reaction: reaction !== null && reaction !== viewing.reaction,
    resultingStatus: resultingStatus !== undefined && resultingStatus !== stub.status,
  };
  return (['completed', 'rating', 'reaction', 'resultingStatus'] as const).filter(
    (field) => differs[field],
  );
}

/**
 * Records viewings. Logging one again writes nothing, except that a viewing which was
 * not finished is finished if the caller says that it was. That fills in the rating and reaction if they are
 * empty, and never replaces them. Each reply says what was not saved.
 */
export function logViewings(
  ports: LogPorts,
  input: LogViewings,
  sender: Sender,
): Promise<RequestResult> {
  const request = { operation: 'log_viewings', input, sender };
  return answerRequest(ports, request, async (make) => {
    const today = todayIn(await readTimeZone(ports), make.at);

    return planStubs(ports.library, input.viewings, make, (item, draft) => {
      const { title } = draft.entry;
      if (!seasonFitsKind(title.kind, item.seasonNumber)) {
        const code = title.kind === 'series' ? 'season_needed' : 'season_not_allowed';
        return { reply: refuse(code) };
      }
      const day = knownPartOf(item);
      if (day !== null && day > today) return { reply: refuse('date_in_future') };

      const notSaved = (viewing: Viewing, stub: Stub) => notSavedOf(item, viewing, stub);
      const logged = findRepeat(item, draft.viewings, make.at);
      if (!logged) {
        const viewing = viewingFrom(item, draft.stub.id, make);
        put(draft, viewing, item.rating, item);
        return { viewingId: viewing.id, notSaved };
      }
      if (logged.completed || !item.completed) {
        return { viewingId: logged.id, isRepeat: true, notSaved };
      }
      const viewing = {
        ...logged,
        completed: true,
        rating: logged.rating ?? item.rating,
        reaction: logged.reaction ?? item.reaction,
        updatedAt: make.at,
      };
      put(draft, viewing, logged.rating === null ? item.rating : null, item);
      return { viewingId: viewing.id, notSaved };
    });
  });
}

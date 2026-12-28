import { todayIn } from '#domain/day.ts';
import type { LogViewings } from '#domain/log-viewings.ts';
import { overallRatingAfterViewing, type Rating } from '#domain/rating.ts';
import { statusAfterViewing } from '#domain/status.ts';
import type { Stub } from '#domain/stub.ts';
import { findRepeat, seasonFitsKind, type Viewing } from '#domain/viewing.ts';
import { knownPartOf, viewingDateSchema } from '#domain/viewing-date.ts';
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
 * Puts a viewing that is new or changed into the draft, and what its rating does to the stub.
 * `newRating` is only what the item brought, as the owner may have cleared an older one.
 */
function put(draft: StubDraft, viewing: Viewing, newRating: Rating): void {
  const { kind } = draft.entry.title;
  const others = draft.viewings.filter(({ id }) => id !== viewing.id);
  draft.viewings = [...others, viewing];
  const rating = overallRatingAfterViewing({
    kind,
    overall: draft.stub.rating,
    viewing: newRating,
    isFirstViewing: others.length === 0,
  });
  draft.stub = { ...draft.stub, rating };
}

/** Moves the status, for a viewing that is new or that has just been finished. */
function moveStatus(
  draft: StubDraft,
  { completed }: Viewing,
  { resultingStatus }: ViewingToLog,
): void {
  if (draft.isStatusSaid && !resultingStatus) return;
  const { kind } = draft.entry.title;
  const status = statusAfterViewing({ kind, completed, resultingStatus });
  draft.stub = { ...draft.stub, status };
  draft.isStatusSaid ||= resultingStatus !== undefined;
}

/** What the item says that the viewing which is there leaves empty. */
const missingFrom = (logged: Viewing, item: ViewingToLog) =>
  (['rating', 'reaction'] as const).filter(
    (field) => logged[field] === null && item[field] !== null,
  );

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
 * Records viewings. Logging one again adds none. It fills in the rating and reaction of the
 * one that is there if they are empty, and never replaces them, and finishes it if it was not
 * finished and the caller says that it was. Only that moves the status. Each reply says what
 * was filled and what was not saved.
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
        put(draft, viewing, item.rating);
        moveStatus(draft, viewing, item);
        return { viewingIds: [viewing.id], notSaved };
      }
      const isNowFinished = !logged.completed && item.completed === true;
      const filled = missingFrom(logged, item);
      if (!isNowFinished && filled.length === 0) {
        return { viewingIds: [logged.id], isRepeat: true, notSaved };
      }
      const viewing = {
        ...logged,
        completed: logged.completed || isNowFinished,
        rating: logged.rating ?? item.rating,
        reaction: logged.reaction ?? item.reaction,
        updatedAt: make.at,
      };
      put(draft, viewing, logged.rating === null ? item.rating : null);
      if (isNowFinished) moveStatus(draft, viewing, item);
      return { viewingIds: [viewing.id], filled, notSaved };
    });
  });
}

import { todayIn } from '#domain/day.ts';
import type { LogEverySeason } from '#domain/log-every-season.ts';
import { isSameReasons } from '#domain/reasons.ts';
import { isLatest, type Stub } from '#domain/stub.ts';
import { findRepeat, type Viewing } from '#domain/viewing.ts';
import { knownPartOf, viewingDateSchema } from '#domain/viewing-date.ts';
import {
  accept,
  answerRequest,
  type RequestResult,
  refuse,
  type Sender,
} from './answer-request.ts';
import type { SeasonPorts } from './finish-season.ts';
import { planStubs } from './plan-stubs.ts';
import { readTimeZone } from './preferences.ts';
import { progressOf, statusOf } from './series-progress.ts';

/** Whether this would put something else in the place of what the stub says. */
function replaces(stub: Stub, { rating, reaction, reasons }: LogEverySeason): boolean {
  const isOther = (is: unknown, said: unknown) => is !== null && said !== null && is !== said;
  const isOtherReasons =
    reasons !== undefined && stub.reasons.length > 0 && !isSameReasons(stub.reasons, reasons ?? []);
  return isOther(stub.rating, rating) || isOther(stub.reaction, reaction) || isOtherReasons;
}

/**
 * Logs a finished viewing of every season that is out and has none, in one write, so that one
 * undo takes all of it back. A rating, reaction or reasons are of the series and goes on the stub alone,
 * and replaces one that is there only for whoever has seen the stub as it is.
 */
export function logEverySeason(
  ports: SeasonPorts,
  input: LogEverySeason,
  sender: Sender,
): Promise<RequestResult> {
  const request = { operation: 'log_every_season', input, sender };
  return answerRequest(ports, request, async (make) => {
    const { at, newId } = make;
    const today = todayIn(await readTimeZone(ports), at);
    const list = await ports.seasons.findList(input.titleId);

    return planStubs(ports.library, [input], make, (said, draft) => {
      const { entry } = draft;
      if (entry.title.kind !== 'series') return { reply: refuse('season_not_allowed') };
      const watchedOn = knownPartOf(said);
      if (watchedOn !== null && watchedOn > today) return { reply: refuse('date_in_future') };
      const { seasonList, unloggedSeasons } = progressOf(entry, list, today, at);
      if (seasonList !== 'known') return { reply: refuse(`seasons_${seasonList}`) };
      const { seen, rating, reaction, reasons } = said;
      const isBlind = !seen && entry.stub !== null && replaces(entry.stub, said);
      if (isBlind || (seen && !isLatest(seen, entry.stub))) return { isStale: true };

      // A stub is not made for words alone, as nothing says what its status would be.
      if (unloggedSeasons.length === 0 && !draft.hasStatus) {
        const hasWords = rating !== null || reaction !== null || !!reasons?.length;
        return { reply: hasWords ? refuse('status_needed') : accept('unchanged', []) };
      }

      const date = viewingDateSchema.parse({ watchedOn, datePrecision: said.datePrecision });
      const viewings = unloggedSeasons.map((seasonNumber): Viewing => {
        const logged = findRepeat({ seasonNumber, ...date }, draft.viewings, at);
        if (logged) return { ...logged, completed: true, updatedAt: at };
        const made = { id: newId(), createdAt: at, updatedAt: at, stubId: draft.stub.id };
        const nothing = { rating: null, reaction: null, reasons: [] };
        return { ...made, seasonNumber, completed: true, ...nothing, ...date };
      });
      const viewingIds = viewings.map(({ id }) => id);
      const others = draft.viewings.filter(({ id }) => !viewingIds.includes(id));
      draft.viewings = [...others, ...viewings];
      draft.stub = {
        ...draft.stub,
        ...(rating !== null && { rating }),
        ...(reaction !== null && { reaction }),
        ...(reasons !== undefined && { reasons: reasons ?? [] }),
        ...(viewings.length > 0 && {
          status: statusOf({ ...entry, viewings: draft.viewings }, list, today),
        }),
      };
      draft.hasStatus = true;
      return { viewingIds };
    });
  });
}

import { todayIn } from '#domain/day.ts';
import type { FinishSeason } from '#domain/finish-season.ts';
import { findRepeat, type Viewing } from '#domain/viewing.ts';
import { answerRequest, type RequestResult, refuse, type Sender } from './answer-request.ts';
import type { LogPorts } from './log-viewings.ts';
import { planStubs } from './plan-stubs.ts';
import { readTimeZone } from './preferences.ts';
import { progressOf, type SeasonListPorts, statusOf } from './series-progress.ts';

export type SeasonPorts = LogPorts & SeasonListPorts;

/**
 * Logs the next season of a series as finished today, without a rating, and moves the status.
 * A season that is finished already is left as it is, so that asking twice writes once.
 */
export function finishSeason(
  ports: SeasonPorts,
  input: FinishSeason,
  sender: Sender,
): Promise<RequestResult> {
  const request = { operation: 'finish_season', input, sender };
  return answerRequest(ports, request, async (make) => {
    const { at, newId } = make;
    const today = todayIn(await readTimeZone(ports), at);
    const list = await ports.seasons.findList(input.titleId);

    return planStubs(ports.library, [input], make, ({ seasonNumber }, draft) => {
      const { entry } = draft;
      if (entry.title.kind !== 'series') return { reply: refuse('season_not_allowed') };
      const finished = draft.viewings.findLast(
        (viewing) => viewing.completed && viewing.seasonNumber === seasonNumber,
      );
      if (finished) return { viewingIds: [finished.id], isRepeat: true };

      const { seasonList, nextSeason } = progressOf(entry, list, today, at);
      if (seasonList !== 'known') return { reply: refuse(`seasons_${seasonList}`) };
      if (seasonNumber !== nextSeason) return { reply: refuse('not_next_season') };

      const date = { watchedOn: today, datePrecision: 'day' } as const;
      const logged = findRepeat({ seasonNumber, ...date }, draft.viewings, at);
      const made = { id: newId(), createdAt: at, stubId: draft.stub.id };
      const viewing: Viewing = logged
        ? { ...logged, completed: true, updatedAt: at }
        : {
            ...made,
            updatedAt: at,
            seasonNumber,
            completed: true,
            rating: null,
            reaction: null,
            reasons: [],
            ...date,
          };
      draft.viewings = [...draft.viewings.filter(({ id }) => id !== viewing.id), viewing];
      const status = statusOf({ ...entry, viewings: draft.viewings }, list, today);
      draft.stub = { ...draft.stub, status };
      draft.hasStatus = true;
      return { viewingIds: [viewing.id] };
    });
  });
}

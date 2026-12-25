import { useQuery } from '@tanstack/react-query';
import { statusAfterViewing } from '#domain/viewing-status.ts';
import { type TitleEntry, titleQuery } from '../server/queries.ts';
import type { About, Bodies, Change } from './change.ts';
import { useMade, useQueue } from './queue.ts';

export type ShownViewing = TitleEntry['viewings'][number] & {
  /** Not in the library like this yet. */
  isWaiting?: boolean;
};
export type ShownEntry = Omit<TitleEntry, 'viewings'> & { viewings: ShownViewing[] };

/** A title that is not in the library, or of which no more is on the device than its name. */
export const entryOf = (
  { titleId, ...about }: About,
  stub: TitleEntry['stub'] = null,
): TitleEntry => ({
  title: {
    id: titleId,
    ...about,
    originalName: null,
    alternativeNames: [],
    originalLanguage: null,
    runtimeMinutes: null,
    overview: null,
    genres: [],
    source: 'manual',
    hasImage: false,
  } as unknown as TitleEntry['title'],
  stub,
  viewings: [],
  suggestions: [],
  seasons: [],
  credits: [],
});

/** The parts of a viewing that a correction of it says. */
export function saidOf({ viewingId: _, seen: __, ...said }: Bodies['edit']) {
  return Object.fromEntries(
    Object.entries(said).filter(([, value]) => value !== undefined),
  ) as Partial<ShownViewing>;
}

/** A title as it will be once what waits has been sent, as far as this device can know. */
export function withPending(entry: TitleEntry, queue: readonly Change[]): ShownEntry {
  const { id: titleId, kind } = entry.title;
  const undone = new Set(queue.flatMap((each) => (each.kind === 'undo' ? each.body.writeId : [])));
  let { stub } = entry;
  let viewings: ShownViewing[] = entry.viewings;

  for (const change of queue) {
    if (change.about.titleId !== titleId || undone.has(change.id)) continue;
    // Refused, the library is shown as it is. A viewing that is only here is shown all the same.
    const isRefused = change.refusal !== null;
    if (isRefused && (change.kind !== 'log' || change.refusal?.code === 'already_logged')) continue;
    const { id, body } = change;
    const time = new Date(change.madeAt).toISOString();
    // Its ID and no version say that it is what the change is to make.
    const blank = {
      ...{ id, titleId, version: 0, status: 'want', rating: null, reaction: null },
      ...{ whereWatched: null, colour: null, tags: [], createdAt: time, updatedAt: time },
    } as NonNullable<TitleEntry['stub']>;
    if (change.kind === 'want') {
      stub = { ...(stub ?? blank), status: 'want' };
    } else if (change.kind === 'log') {
      const [said] = change.body.viewings;
      if (!said) continue;
      const { completed = true, rating = null, reaction = null, seasonNumber = null } = said;
      const status = statusAfterViewing({ kind, completed });
      stub = { ...(stub ?? blank), status };
      const { watchedOn = null, datePrecision = 'unknown' } = said;
      const made = { id, stubId: stub.id, createdAt: time, updatedAt: time, isWaiting: true };
      const viewing = { ...made, completed, rating, reaction, seasonNumber };
      viewings = [...viewings, { ...viewing, watchedOn, datePrecision } as ShownViewing];
    } else if (change.kind === 'edit') {
      const { viewingId } = change.body;
      const said = saidOf(change.body);
      viewings = viewings.map((each) =>
        each.id === viewingId ? ({ ...each, ...said, isWaiting: true } as ShownViewing) : each,
      );
    } else if (change.kind === 'delete') {
      const { viewingId } = body as Bodies['delete'];
      viewings = viewings.filter((each) => each.id !== viewingId);
    }
  }
  return { ...entry, stub, viewings };
}

/** Whether something that was done to a title has not reached the library. */
export const useIsPending = (titleId: string) =>
  useQueue().some(({ about }) => about.titleId === titleId);

/**
 * Everything about a title, with what waits to be sent. It may be one that is still to be added,
 * whose ID is that of the change that adds it, also for a while after that is done.
 */
export function useEntry(id: string, isEnabled = true) {
  const queue = useQueue();
  const titleId = useMade().get(id)?.titleId ?? id;
  const adding = queue.find((change) => change.id === titleId);
  const query = useQuery({
    ...titleQuery(titleId),
    enabled: isEnabled && titleId !== '' && adding === undefined,
  });
  const { error, isRefetchError, refetch } = query;
  const known = adding ? entryOf(adding.about) : query.data;
  return {
    titleId,
    data: known && withPending(known, queue),
    /** Whether it is in the library, and not only on this device. */
    isNew: adding !== undefined,
    error,
    isRefetchError,
    refetch,
  };
}

type Viewed = {
  watchedOn: string | null;
  createdAt: string;
  seasonNumber: number | null;
  rating: number | null;
};

/** By the day watched, and among those with none or the same, by when they were logged. */
export function newestFirst<Viewing extends Viewed>(viewings: readonly Viewing[]): Viewing[] {
  const order = ({ watchedOn, createdAt }: Viewed) => `${watchedOn ?? ''} ${createdAt}`;
  return [...viewings].sort((one, other) => order(other).localeCompare(order(one)));
}

/**
 * One row for each season that a catalogue or a viewing knows of, specials last. The
 * rating of a season is that of its newest viewing that has one.
 */
export function seasonRows<Season extends { number: number }>(
  seasons: readonly Season[],
  viewings: readonly Viewed[],
  dated: readonly { seasonNumber: number }[] = [],
) {
  const newest = newestFirst(viewings);
  const numbers = new Set([
    ...seasons.map(({ number }) => number),
    ...viewings.flatMap(({ seasonNumber }) => seasonNumber ?? []),
    ...dated.map(({ seasonNumber }) => seasonNumber),
  ]);
  const place = (number: number) => (number === 0 ? Number.MAX_SAFE_INTEGER : number);
  return [...numbers]
    .sort((one, other) => place(one) - place(other))
    .map((number) => {
      const own = newest.filter(({ seasonNumber }) => seasonNumber === number);
      return {
        number,
        season: seasons.find((season) => season.number === number) ?? null,
        isWatched: own.length > 0,
        rating: own.find(({ rating }) => rating !== null)?.rating ?? null,
      };
    });
}

/**
 * The season to choose beforehand: the first one out that no finished viewing is of. With all
 * of them seen, the last; and with none known, the one after the last that was watched.
 */
export function nextSeason(
  seasons: readonly { number: number; isDue?: boolean }[],
  viewings: readonly { seasonNumber: number | null; completed: boolean }[],
): number {
  const watched = new Set(
    viewings.filter(({ completed }) => completed).map(({ seasonNumber }) => seasonNumber),
  );
  const known = seasons.map(({ number }) => number).filter((number) => number > 0);
  if (known.length === 0) return Math.max(0, ...[...watched].map((number) => number ?? 0)) + 1;
  const out = seasons.filter(({ number, isDue }) => number > 0 && !isDue);
  const next = out
    .map(({ number }) => number)
    .sort((one, other) => one - other)
    .find((number) => !watched.has(number));
  return next ?? Math.max(...(out.length > 0 ? out.map(({ number }) => number) : known));
}

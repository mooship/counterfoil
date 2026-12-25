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
) {
  const newest = newestFirst(viewings);
  const numbers = new Set([
    ...seasons.map(({ number }) => number),
    ...viewings.flatMap(({ seasonNumber }) => seasonNumber ?? []),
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

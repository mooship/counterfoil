import type { ExternalId } from '#domain/title.ts';

/**
 * Whether two records, or a title and a record, both have IMDb IDs and none in common.
 * They are then taken for two titles, whatever else says they are one: a match missed
 * can be seen and put right, but two series mixed into one cannot.
 */
export function imdbIdsDisagree(one: readonly ExternalId[], other: readonly ExternalId[]): boolean {
  const imdbOf = (ids: readonly ExternalId[]) =>
    ids.filter(({ provider }) => provider === 'imdb').map(({ externalId }) => externalId);
  const ones = imdbOf(one);
  const others = imdbOf(other);
  return ones.length > 0 && others.length > 0 && !ones.some((id) => others.includes(id));
}

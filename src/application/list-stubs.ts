import { todayIn } from '#domain/day.ts';
import type { SearchStubs } from '#domain/stub-filter.ts';
import type { Library } from './ports/library.ts';
import { readTimeZone, type TimeZonePorts } from './preferences.ts';

export type ListStubsPorts = TimeZonePorts & {
  library: Pick<Library, 'listStubs'>;
  now: () => Date;
};

/** The stubs that fit. Which are up to date depends on the day where the owner is. */
export async function listStubs(
  { library, now, ...timeZonePorts }: ListStubsPorts,
  { limit, after, order, ...filter }: SearchStubs,
) {
  const today = todayIn(await readTimeZone(timeZonePorts), now());
  return library.listStubs(filter, { limit, after, order }, today);
}

import { todayIn } from '#domain/day.ts';
import type { Library } from './ports/library.ts';
import { readTimeZone, type TimeZonePorts } from './preferences.ts';

/** One title as the lists have it, for whoever holds a copy of them. */
export async function readListedStub(
  {
    library,
    now,
    ...timeZonePorts
  }: TimeZonePorts & { library: Pick<Library, 'findListed'>; now: () => Date },
  titleId: string,
) {
  const today = todayIn(await readTimeZone(timeZonePorts), now());
  return library.findListed(titleId, today);
}

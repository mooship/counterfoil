import { askCatalogue } from './ask-catalogue.ts';
import type { CatalogueProvider } from './ports/catalogue-provider.ts';
import type { LinkedSeries, RefreshedSeries } from './ports/seasons.ts';

/** Few, because one run of the Worker may have only 10 ms of CPU time to read the answers in. */
export const SERIES_PER_STEP = 5;

/**
 * How many steps in a row may get nowhere with a series, whether the provider was down or
 * the step was cut short, before it is passed over until the next run. At six steps an hour,
 * a day without the provider costs some twenty series, and one bad series costs an hour.
 */
export const MAX_STEPS_PER_SERIES = 6;

/**
 * Asks for one series after another, as the rate limit is shared with everyone at the same
 * address. If the provider is down or busy, this one and the rest are left for the next step.
 */
export async function askInTurn<Series extends LinkedSeries>(
  series: readonly Series[],
  catalogue: CatalogueProvider,
  signal: AbortSignal,
) {
  const refreshed: RefreshedSeries[] = [];
  const unanswered: LinkedSeries[] = [];
  let passed = 0;
  for (const { titleId, externalId } of series) {
    const answer = await askCatalogue(() => catalogue.getTitle(externalId, signal));
    if (!answer.ok && answer.reason !== 'bad_response') break;
    passed += 1;
    if (answer.ok && answer.value) {
      const { endYear, seasons } = answer.value;
      refreshed.push({ titleId, externalId, endYear, seasons });
    } else unanswered.push({ titleId, externalId });
  }
  return { refreshed, unanswered, passed: series.slice(0, passed) };
}

import { askCatalogue } from './ask-catalogue.ts';
import type { CatalogueProvider } from './ports/catalogue-provider.ts';
import type { LinkedSeries, RefreshedSeries, Seasons } from './ports/seasons.ts';
import { beginStep, completeStep, type JobPorts } from './weekly-run.ts';

/** Few, because one run of the Worker may have only 10 ms of CPU time to read the answers in. */
export const SERIES_PER_STEP = 5;

/**
 * How many steps in a row may get nowhere with a series, whether the provider was down or
 * the step was cut short, before it is passed over until the next run. At six steps an hour,
 * a day without the provider costs some twenty series, and one bad series costs an hour.
 */
export const MAX_STEPS_PER_SERIES = 6;

/** How long a series is left alone once the provider says that it is over, as that may be wrong. */
const REST_MILLISECONDS = 12 * 7 * 24 * 60 * 60 * 1000;

/**
 * Asks for one series after another, as the rate limit is shared with everyone at the same
 * address. If the provider is down or busy, this one and the rest are left for the next step.
 */
async function askInTurn(
  series: readonly LinkedSeries[],
  catalogue: CatalogueProvider,
  signal: AbortSignal,
) {
  const refreshed: RefreshedSeries[] = [];
  let passed = 0;
  for (const { titleId, externalId } of series) {
    const answer = await askCatalogue(() => catalogue.getTitle(externalId, signal));
    if (!answer.ok && answer.reason !== 'bad_response') break;
    passed += 1;
    if (answer.ok && answer.value) {
      const { endYear, seasons } = answer.value;
      refreshed.push({ titleId, externalId, endYear, seasons });
    }
  }
  return { refreshed, passed: series.slice(0, passed) };
}

/**
 * One small step of the weekly run that looks for new seasons, and false if there is
 * nothing to do. The catalogue must be the provider itself and not its cache.
 */
export async function refreshSeasons(
  ports: JobPorts & { seasons: Seasons; catalogue: CatalogueProvider },
  signal: AbortSignal,
): Promise<boolean> {
  const { seasons, catalogue, now } = ports;
  const step = await beginStep(ports, 'season_refresh');
  if (!step) return false;

  // After a step that got nowhere, one series at a time finds the one that did it, if any.
  // In the end it is passed over without being asked for, as asking may be what ends a step.
  const limit = step.stepsBegun === 1 ? SERIES_PER_STEP : 1;
  const series = await seasons.listOngoing({
    provider: catalogue.id,
    after: step.position,
    year: now().getUTCFullYear(),
    askedBefore: new Date(now().getTime() - REST_MILLISECONDS),
    limit,
  });
  const isPassedOver = step.stepsBegun > MAX_STEPS_PER_SERIES && series.length > 0;
  const { refreshed, passed } = isPassedOver
    ? { refreshed: [], passed: series }
    : await askInTurn(series, catalogue, signal);

  const job = completeStep(
    step,
    {
      position: passed.at(-1)?.titleId ?? step.position,
      done: refreshed.length,
      failed: passed.length - refreshed.length,
      isLast: series.length < limit && passed.length === series.length,
      errorCode: isPassedOver ? 'passed_over' : null,
    },
    ports,
  );
  await seasons.saveStep({
    provider: catalogue.id,
    refreshed,
    job,
    seen: step.stepId,
    now: now(),
  });
  return true;
}

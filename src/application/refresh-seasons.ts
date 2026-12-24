import { askCatalogue } from './ask-catalogue.ts';
import type { CatalogueProvider } from './ports/catalogue-provider.ts';
import type { LinkedSeries, RefreshedSeries, Seasons } from './ports/seasons.ts';
import { beginStep, completeStep, type JobPorts } from './weekly-run.ts';

/** Few, because one run of the Worker may have only 10 ms of CPU time to read the answers in. */
export const SERIES_PER_STEP = 5;

/**
 * Asks for one series after another, as the rate limit is shared with everyone at the same
 * address. If the provider is down or busy, the rest is left for the next step. The one that
 * was asked for counts as failed even so, as it may be what the provider cannot answer.
 */
async function askInTurn(
  series: readonly LinkedSeries[],
  catalogue: CatalogueProvider,
  signal: AbortSignal,
) {
  const refreshed: RefreshedSeries[] = [];
  let asked = 0;
  for (const { titleId, externalId } of series) {
    asked += 1;
    const answer = await askCatalogue(() => catalogue.getTitle(externalId, signal));
    if (answer.ok && answer.value) {
      const { endYear, seasons } = answer.value;
      refreshed.push({ titleId, externalId, endYear, seasons });
    }
    if (!answer.ok && answer.reason !== 'bad_response') break;
  }
  return { refreshed, passed: series.slice(0, asked) };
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

  // After a step that was cut short, one series at a time finds the one that did it, if any.
  // If that is cut short as well, the series is passed over without being asked for.
  const limit = step.stepsBegun === 1 ? SERIES_PER_STEP : 1;
  const series = await seasons.listOngoing({
    provider: catalogue.id,
    after: step.position,
    year: now().getUTCFullYear(),
    limit,
  });
  const { refreshed, passed } =
    step.stepsBegun > 2
      ? { refreshed: [], passed: series }
      : await askInTurn(series, catalogue, signal);

  const job = completeStep(
    step,
    {
      position: passed.at(-1)?.titleId ?? step.position,
      done: refreshed.length,
      failed: passed.length - refreshed.length,
      isLast: series.length < limit && passed.length === series.length,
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

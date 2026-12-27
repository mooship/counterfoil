import { askInTurn, MAX_STEPS_PER_SERIES, SERIES_PER_STEP } from './ask-about-series.ts';
import type { CatalogueProvider } from './ports/catalogue-provider.ts';
import type { Seasons } from './ports/seasons.ts';
import { beginStep, completeStep, type JobPorts } from './scheduled-run.ts';

/** How long a series is left alone once the provider says that it is over, as that may be wrong. */
const REST_MILLISECONDS = 12 * 7 * 24 * 60 * 60 * 1000;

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
  // One that is over and passed over here is not asked about for ever.
  const { refreshed, unanswered, passed } = isPassedOver
    ? { refreshed: [], unanswered: series, passed: series }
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
    unanswered,
    job,
    seen: step.stepId,
    now: now(),
  });
  return true;
}

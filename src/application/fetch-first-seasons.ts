import { askInTurn, MAX_STEPS_PER_SERIES, SERIES_PER_STEP } from './ask-about-series.ts';
import type { CatalogueProvider } from './ports/catalogue-provider.ts';
import type { Seasons } from './ports/seasons.ts';
import { completeStep, goOn, type JobPorts, passBy } from './scheduled-run.ts';

const NAME = 'first_seasons';

/**
 * One small step of asking for the seasons of series that were just added, or that were
 * linked to another record, and false if there are none. The weekly run would get to them
 * too, but up to a week later. It goes through the audit trail, where every new series and
 * stub is, so that a step with nothing to do need not look through the library. A change that
 * was saved out of its order can be missed, and is then left to the weekly run.
 */
export async function fetchFirstSeasons(
  ports: JobPorts & { seasons: Seasons; catalogue: CatalogueProvider },
  signal: AbortSignal,
): Promise<boolean> {
  const { jobs, seasons, catalogue, now } = ports;
  const last = await jobs.find(NAME);
  const found = await seasons.listUnasked({
    provider: catalogue.id,
    after: last?.position ?? null,
    limit: SERIES_PER_STEP,
  });
  if (found.series.length === 0) {
    if (found.through) await passBy(ports, { name: NAME, last, position: found.through });
    return false;
  }
  const step = await goOn(ports, NAME, last);
  if (!step) return false;

  // After a step that got nowhere, one at a time, and in the end passed over without asking.
  const series = step.stepsBegun === 1 ? found.series : found.series.slice(0, 1);
  const isPassedOver = step.stepsBegun > MAX_STEPS_PER_SERIES;
  // What is passed over here is left to the weekly run.
  const { refreshed, unanswered, passed } = isPassedOver
    ? { refreshed: [], unanswered: [], passed: series }
    : await askInTurn(series, catalogue, signal);
  const isLast = passed.length === found.series.length && passed.length < SERIES_PER_STEP;
  const job = completeStep(
    step,
    {
      position: (isLast ? found.through : passed.at(-1)?.changeId) ?? step.position,
      done: refreshed.length,
      failed: passed.length - refreshed.length,
      isLast,
      errorCode: isPassedOver ? 'passed_over' : null,
    },
    ports,
  );
  const answers = { provider: catalogue.id, refreshed, unanswered };
  await seasons.saveStep({ ...answers, job, seen: step.stepId, now: now() });
  return true;
}

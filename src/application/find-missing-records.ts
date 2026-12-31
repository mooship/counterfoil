import { type Change, FIND_RECORD } from '#domain/change.ts';
import { externalIdKey, type Title } from '#domain/title.ts';
import { withLaterRecord } from './add-from-catalogues.ts';
import { MAX_STEPS_PER_SERIES } from './ask-about-series.ts';
import { askCatalogue } from './ask-catalogue.ts';
import type { CatalogueTitle, RecordSearch } from './ports/catalogue-provider.ts';
import type { Library, Write } from './ports/library.ts';
import { completeStep, goOn, type JobPorts, passBy } from './scheduled-run.ts';

const NAME = 'record_search';

/** Asked about in one question, and few, as one run has only 10 ms of CPU time to read in. */
export const TITLES_PER_STEP = 3;

type Ports = JobPorts & {
  library: Pick<Library, 'listUnrecorded' | 'findEntries' | 'findEntriesByExternalId' | 'save'>;
  catalogue: RecordSearch;
};

/**
 * The write that gives a title its record, if exactly one of those found shares an ID with it,
 * and that one is certainly it, by the rule for adding the same match again.
 */
async function writeFor(
  { library, newId }: Ports,
  title: Title,
  records: readonly CatalogueTitle[],
  at: Date,
): Promise<Write | null> {
  const own = new Set(title.externalIds.map(externalIdKey));
  const [record, ...others] = records.filter(({ externalIds }) =>
    externalIds.some((id) => own.has(externalIdKey(id))),
  );
  if (!record || others.length > 0) return null;
  // The title's own IDs first, so that it is the first holder.
  const held = await library.findEntriesByExternalId([...title.externalIds, ...record.externalIds]);
  const holders = held.flatMap((entry) => entry?.title ?? []);
  const later = withLaterRecord(holders, record, at);
  if (!later) return null;
  const change: Change = {
    id: newId(),
    actor: 'owner',
    clientId: null,
    clientName: null,
    operation: FIND_RECORD,
    createdAt: at,
    entity: 'title',
    ...later,
  };
  return { changes: [change] };
}

/**
 * Looks for the records of these titles and saves those that are certain, each in a write of
 * its own. It answers how many were saved, and how many titles from the first are done with:
 * one that changed meanwhile, and those after it, are for another step.
 */
async function record(
  ports: Ports,
  titles: readonly (Title | undefined)[],
  records: readonly CatalogueTitle[],
  at: Date,
) {
  const planned: { write: Write; place: number }[] = [];
  for (const [place, title] of titles.entries()) {
    const write = title && (await writeFor(ports, title, records, at));
    if (write) planned.push({ write, place });
  }
  if (planned.length === 0) return { saved: 0, passed: titles.length };
  // Nothing is written if the whole library was deleted since the step began.
  const result = await ports.library.save(
    planned.map(({ write }) => write),
    undefined,
    at,
  );
  const saved = result.outcome === 'done' ? result.results.map((each) => each.saved) : [];
  const refused = planned.find((_, index) => !saved[index]);
  return { saved: saved.filter(Boolean).length, passed: refused?.place ?? titles.length };
}

/**
 * One small step of looking for the Wikidata records of titles that were saved without one, and
 * false if there are none left to look at. Each title is asked about once: the job goes through
 * them by ID, and new ones come after. A catalogue that is down or busy is asked again later.
 */
export async function findMissingRecords(ports: Ports, signal: AbortSignal): Promise<boolean> {
  const { jobs, library, catalogue, newId, now } = ports;
  const last = await jobs.find(NAME);
  const found = await library.listUnrecorded({
    after: last?.position ?? null,
    limit: TITLES_PER_STEP,
  });
  if (found.titleIds.length === 0) {
    if (found.through) await passBy(ports, { name: NAME, last, position: found.through });
    return false;
  }
  const at = now();
  const step = await goOn(ports, NAME, last);
  if (!step) return false;

  // As for seasons: after a step that got nowhere one at a time, and in the end passed over.
  const ids = step.stepsBegun === 1 ? found.titleIds : found.titleIds.slice(0, 1);
  const isPassedOver = step.stepsBegun > MAX_STEPS_PER_SERIES;
  let outcome = { saved: 0, passed: ids.length };
  if (!isPassedOver) {
    const entries = await library.findEntries(ids);
    const titles = entries.map((entry) => entry?.title);
    const externalIds = titles.flatMap((title) => title?.externalIds ?? []);
    const answer = await askCatalogue(() => catalogue.findByExternalIds(externalIds, signal));
    if (!answer.ok) {
      // An answer that cannot be read may be about one title, so it counts as a step that got
      // nowhere. Trouble that passes does not, or an outage would leave titles out for good.
      if (answer.reason !== 'bad_response') {
        await jobs.save({ ...step, stepId: newId(), stepsBegun: 0 }, step.stepId, now());
      }
      return true;
    }
    outcome = await record(ports, titles, answer.value, at);
  }

  const { saved, passed } = outcome;
  const isLast = passed === found.titleIds.length && passed < TITLES_PER_STEP;
  const job = completeStep(
    step,
    {
      position: (isLast ? found.through : ids[passed - 1]) ?? step.position,
      done: saved,
      failed: isPassedOver ? passed : 0,
      isLast,
      errorCode: isPassedOver ? 'passed_over' : null,
    },
    ports,
  );
  await jobs.save(job, step.stepId, now());
  return true;
}

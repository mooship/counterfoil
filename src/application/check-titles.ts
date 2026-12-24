import type { CheckTitles } from '#domain/check-titles.ts';
import type { Title } from '#domain/title.ts';
import { historyOf, latestAnswer } from '#domain/title-history.ts';
import type { Library, LibraryEntry } from './ports/library.ts';

/** Enough to choose from. */
const MAX_CANDIDATES = 5;

type Named = Extract<CheckTitles['titles'][number], { name: string }>;
type NameMatches = Awaited<ReturnType<Library['matchNames']>>[number];

/** What is known of one title, and what tells it from another of the same name. */
function reportOf(entry: LibraryEntry) {
  const { title, stub, viewings, suggestions } = entry;
  const { id: titleId, kind, name, year, runtimeMinutes } = title;
  const answer = latestAnswer(suggestions);
  const seasons = viewings.flatMap(({ seasonNumber }) => seasonNumber ?? []);
  const dates = viewings.flatMap(({ watchedOn }) => watchedOn ?? []).sort();
  return {
    titleId,
    kind,
    name,
    year,
    runtimeMinutes,
    ...historyOf(entry),
    status: stub?.status ?? null,
    rating: stub?.rating ?? null,
    seasonsWatched: [...new Set(seasons)].sort((one, other) => one - other),
    lastWatchedOn: dates.at(-1) ?? null,
    openSuggestionId: suggestions.find(({ outcome }) => outcome === 'open')?.id ?? null,
    answer: answer && {
      suggestionId: answer.id,
      outcome: answer.outcome,
      reason: answer.outcomeReason,
    },
  };
}

type Report = ReturnType<typeof reportOf>;

export type TitleCheck =
  | { outcome: 'found'; title: Report }
  /** Any of these may be the one meant, or none. `total` counts those that were compared. */
  | { outcome: 'ambiguous'; candidates: Report[]; total: number; isCutShort: boolean }
  /** Nothing fits. `sameName` has titles of other years, such as the film a remake was made of. */
  | { outcome: 'unknown'; sameName: Report[] };

/** Whether the title could be what is meant, although its year is not the one given. */
function mayBeMeant({ kind, year, endYear }: Title, wanted: number): boolean {
  if (year === null || Math.abs(year - wanted) <= 1) return true;
  // A series is often dated by a later season, and one with no last year may still run.
  return kind === 'series' && wanted > year && (endYear === null || wanted <= endYear);
}

function yearsApart({ title }: LibraryEntry, wanted: number): number {
  return title.year === null ? Number.MAX_SAFE_INTEGER : Math.abs(title.year - wanted);
}

/** Never guesses: only one title of that year, with nothing else close to it, is found. */
function matchOf({ year, kind }: Named, { entries, isCutShort }: NameMatches): TitleCheck {
  const named = entries
    .filter(({ title }) => kind === undefined || title.kind === kind)
    .sort(
      (one, other) =>
        yearsApart(one, year) - yearsApart(other, year) || (one.title.id < other.title.id ? -1 : 1),
    );
  const possible = named.filter(({ title }) => mayBeMeant(title, year));
  const shown = (from: LibraryEntry[]) => from.slice(0, MAX_CANDIDATES).map(reportOf);
  const [only] = possible;
  if (!isCutShort && possible.length === 1 && only?.title.year === year) {
    return { outcome: 'found', title: reportOf(only) };
  }
  if (!isCutShort && possible.length === 0) return { outcome: 'unknown', sameName: shown(named) };
  return { outcome: 'ambiguous', candidates: shown(possible), total: possible.length, isCutShort };
}

/** Says for each title what the library knows of it, in the order asked. It writes nothing. */
export async function checkTitles(
  { library }: { library: Pick<Library, 'findEntries' | 'matchNames'> },
  { titles }: CheckTitles,
): Promise<TitleCheck[]> {
  const ids = titles.flatMap((item) => ('titleId' in item ? [item.titleId] : []));
  const names = titles.flatMap((item) => ('name' in item ? [item.name] : []));
  const byId = ids.length > 0 ? await library.findEntries(ids) : [];
  const byName = names.length > 0 ? await library.matchNames(names) : [];
  const nextId = byId.values();
  const nextName = byName.values();

  return titles.map((item) => {
    if ('name' in item) return matchOf(item, nextName.next().value as NameMatches);
    const entry = nextId.next().value;
    return entry
      ? { outcome: 'found', title: reportOf(entry) }
      : { outcome: 'unknown', sameName: [] };
  });
}

import { recordIdOf } from '#domain/change.ts';
import { isReorder, isWatchlist } from '#domain/order-watchlist.ts';
import { holdsWords, nameKey, wordsIn } from '#domain/search-text.ts';
import type { Viewing } from '#domain/viewing.ts';
import { positionOf } from '#domain/watchlist-place.ts';
import type { ChangeLog } from '../ports/change-log.ts';
import type { Jobs } from '../ports/jobs.ts';
import {
  type CheckedEntry,
  type Library,
  type LibraryEntry,
  type ListedStub,
  MAX_LABELS,
  MAX_NAME_MATCHES,
  MAX_TITLES_READ,
} from '../ports/library.ts';
import type { NewId } from '../ports/new-id.ts';
import type { PreferenceStore } from '../ports/preferences.ts';
import type { Seasons } from '../ports/seasons.ts';
import type { Taste } from '../ports/taste.ts';
import { progressOf } from '../series-progress.ts';
import { createInMemoryPreferences } from './preferences.ts';
import { readProfile, refOf } from './profile.ts';
import { findRepeat, save } from './save.ts';
import { createInMemoryJobs, createInMemorySeasons, refreshOf } from './seasons.ts';
import { byId, entriesIn, type InMemoryState, pageOf, recordsOf } from './state.ts';
import { passes } from './stub-filter.ts';
import { orderedPageOf, watchlistOf, watchlistPageOf } from './stub-order.ts';

/** By day, and of one day by ID. */
const sortKey = ({ watchedOn, id }: Viewing) => `${watchedOn} ${id}`;

/** Whether the series of an entry is up to date on a day, which the list of stubs says. */
function isUpToDateIn(state: InMemoryState, entry: LibraryEntry, today: string): boolean {
  const { title } = entry;
  if (title.kind !== 'series') return false;
  const seasons = state.seasons.get(title.id)?.seasons ?? [];
  const list = { seasons, refresh: refreshOf(state, title) };
  // Neither the day nor the time of asking makes a list too old to say this.
  return progressOf(entry, list, today, new Date(`${today}T00:00:00Z`)).isUpToDate;
}

function listed(entry: LibraryEntry, isUpToDate: boolean): ListedStub[] {
  const { title, stub, viewings } = entry;
  if (!stub) return [];
  const [newest] = viewings
    .filter(({ watchedOn }) => watchedOn !== null)
    .sort((one, other) => (sortKey(one) < sortKey(other) ? 1 : -1));
  return [
    {
      title,
      stub,
      lastWatchedOn: newest?.watchedOn ?? null,
      lastWatchedPrecision: newest?.datePrecision ?? 'unknown',
      isUpToDate,
    },
  ];
}

function nameKeysOf({ title }: LibraryEntry): string[] {
  return [title.name, title.originalName ?? title.name, ...title.alternativeNames].map(nameKey);
}

function checkedOf({ title, stub, viewings, suggestions }: LibraryEntry): CheckedEntry {
  const { id, kind, name, year, endYear, runtimeMinutes } = title;
  const seasons = viewings.flatMap(({ seasonNumber }) => seasonNumber ?? []);
  const dates = viewings.flatMap(({ watchedOn }) => watchedOn ?? []).sort();
  return {
    title: { id, kind, name, year, endYear, runtimeMinutes },
    stub: stub && { status: stub.status, rating: stub.rating, reasons: stub.reasons },
    watched: {
      times: viewings.length,
      seasons: [...new Set(seasons)].sort((one, other) => one - other),
      lastOn: dates.at(-1) ?? null,
    },
    suggestions: suggestions.map(({ id, outcome, outcomeReason, updatedAt }) => {
      return { id, outcome, outcomeReason, updatedAt };
    }),
  };
}

/** Whether one of the names holds these words. */
function isFoundBy({ title }: LibraryEntry, text: string): boolean {
  const names = [title.name, title.originalName ?? title.name, ...title.alternativeNames];
  return names.some((name) => holdsWords(name, text));
}

/** What tests of the use cases store things in. It keeps the same contract as D1. */
export function createInMemoryStorage(newId: NewId): {
  library: Library;
  changeLog: ChangeLog;
  taste: Taste;
  seasons: Seasons;
  jobs: Jobs;
  preferences: PreferenceStore;
} {
  let state: InMemoryState = {
    records: new Map(),
    changes: [],
    requests: new Map(),
    seasons: new Map(),
    jobs: new Map(),
  };
  const store = {
    read: () => state,
    write: (next: InMemoryState) => {
      state = next;
    },
  };
  const entryWhere = (matches: (entry: LibraryEntry) => boolean) =>
    entriesIn(state).find(matches) ?? null;

  const library: Library = {
    findEntries: async (ids) => ids.map((id) => entryWhere(({ title }) => title.id === id)),
    findEntryOfViewing: async (id) =>
      entryWhere(({ viewings }) => viewings.some((viewing) => viewing.id === id)),
    findEntriesByExternalId: async (ids) =>
      ids.map((id) =>
        entryWhere(({ title }) =>
          title.externalIds.some(
            (own) => own.provider === id.provider && own.externalId === id.externalId,
          ),
        ),
      ),
    async listUnrecorded({ after, limit }) {
      const read = entriesIn(state)
        .map(({ title }) => title)
        .filter(({ id }) => after === null || id > after)
        .sort(byId)
        .slice(0, MAX_TITLES_READ);
      const fromWikidata = (source: string) => source.split('+').includes('wikidata');
      const rejected = new Set(
        state.changes.flatMap((change) =>
          change.entity === 'title' && change.undoneAt && change.after
            ? fromWikidata(change.after.source)
              ? [change.after.id]
              : []
            : [],
        ),
      );
      const titleIds = read
        .filter(
          ({ id, source, externalIds }) =>
            !fromWikidata(source) &&
            externalIds.some(({ provider }) => ['imdb', 'tvmaze', 'wikidata'].includes(provider)) &&
            !rejected.has(id),
        )
        .slice(0, limit)
        .map(({ id }) => id);
      return { titleIds, through: read.at(-1)?.id ?? null };
    },
    matchNames: async (names) =>
      names.map((name) => {
        const key = nameKey(name);
        const entries = entriesIn(state).map((entry) => ({ entry, keys: nameKeysOf(entry) }));
        const containing = entries.filter(({ keys }) =>
          wordsIn(name).length > 0
            ? keys.some((own) => ` ${own} `.includes(` ${key} `))
            : keys.includes(key),
        );
        return {
          entries: containing
            .filter(({ keys }) => keys.includes(key))
            .slice(0, MAX_NAME_MATCHES)
            .map(({ entry }) => entry),
          isCutShort: containing.length > MAX_NAME_MATCHES,
        };
      }),
    findChecked: async (ids) =>
      (await library.findEntries(ids)).map((entry) => entry && checkedOf(entry)),
    matchChecked: async (names) =>
      (await library.matchNames(names)).map(({ entries, isCutShort }) => {
        return { entries: entries.map(checkedOf), isCutShort };
      }),
    searchNames: async ({ text, kind }, limit) => {
      const found = entriesIn(state)
        .filter((entry) => !kind || entry.title.kind === kind)
        .filter((entry) => isFoundBy(entry, text))
        .sort((one, other) => one.title.name.length - other.title.name.length);
      const entries = found.slice(0, limit).map(({ title, stub }) => ({ title, stub }));
      return { entries, isCutShort: found.length > limit };
    },
    listStubs: async (filter, page, today) => {
      const found = entriesIn(state)
        .filter((entry) => passes(entry, filter))
        .flatMap((entry) => {
          const isUpToDate = isUpToDateIn(state, entry, today);
          const isWanted = filter.isUpToDate ?? isUpToDate;
          return isWanted === isUpToDate ? listed(entry, isUpToDate) : [];
        });
      if (page.order) return orderedPageOf(state, found, page.order, page);
      if (isWatchlist(filter)) return watchlistPageOf(found, page);
      return pageOf(
        found,
        ({ stub, lastWatchedOn }) => ({ sortedBy: lastWatchedOn, id: stub.id }),
        page,
      );
    },
    findListed: async (titleId, today) => {
      const entry = entriesIn(state).find(({ title }) => title.id === titleId);
      return (entry && listed(entry, isUpToDateIn(state, entry, today))[0]) ?? null;
    },
    listWatchlist: async () =>
      watchlistOf(
        entriesIn(state).flatMap((entry) =>
          entry.stub?.status === 'want' ? listed(entry, false) : [],
        ),
      ).map(({ title, stub }) => ({
        titleId: title.id,
        stubId: stub.id,
        position: positionOf(stub),
      })),
    countLabels: async () => {
      const listing = entriesIn(state).filter(({ stub }) => stub !== null);
      const count = (namesOf: (entry: LibraryEntry) => readonly string[]) => {
        const names = listing.flatMap(namesOf);
        return [...new Set(names)]
          .map((name) => ({ name, titles: names.filter((each) => each === name).length }))
          .sort((one, other) => other.titles - one.titles || (one.name < other.name ? -1 : 1))
          .slice(0, MAX_LABELS);
      };
      return {
        genres: count(({ title }) => title.genres),
        tags: count(({ stub }) => stub?.tags ?? []),
        languages: count(({ title }) => (title.originalLanguage ? [title.originalLanguage] : [])),
      };
    },
    listViewings: async (page) =>
      pageOf(
        entriesIn(state).flatMap(({ title, viewings }) =>
          viewings
            .filter(({ watchedOn }) => watchedOn !== null)
            .map((viewing) => ({ title, viewing })),
        ),
        ({ viewing }) => ({ sortedBy: viewing.watchedOn, id: viewing.id }),
        page,
      ),
    async save(writes, request) {
      const saved = save(state, newId, writes, request);
      state = saved.state;
      return saved.result;
    },
    findRepeat: async (request) => findRepeat(state, request),
  };

  const changeLog: ChangeLog = {
    findChange: async (id) => state.changes.find((change) => change.id === id) ?? null,
    findWrite: async (writeId) =>
      state.changes
        .filter((change) => change.writeId === writeId)
        .sort((one, other) => (one.id < other.id ? -1 : 1)),
    findTitlesOf: async (ids) => {
      const lastOf = (id: string) => {
        const last = state.changes
          .filter((change) => recordIdOf(change) === id)
          .sort(byId)
          .at(-1);
        return last?.after ?? last?.before;
      };
      return ids.map((id) => {
        const record = lastOf(id);
        const title = record && 'titleId' in record ? lastOf(record.titleId) : record;
        return title && 'alternativeNames' in title ? refOf(title) : null;
      });
    },
    listReordersAfter: async (changeId) =>
      state.changes.filter((change) => change.id > changeId && isReorder(change)).sort(byId),
    listChanges: async ({ recordId }, page) =>
      pageOf(
        state.changes.filter((change) => recordId === undefined || recordIdOf(change) === recordId),
        ({ id }) => ({ sortedBy: null, id }),
        page,
      ),
  };

  const taste: Taste = {
    readProfile: async (limits) => readProfile(state, limits),
    findSuggestions: async (ids) =>
      ids.map((id) => recordsOf(state, 'suggestion').find((each) => each.id === id) ?? null),
    listSuggestions: async (outcome, page) =>
      pageOf(
        entriesIn(state).flatMap(({ title, suggestions }) =>
          suggestions
            .filter((suggestion) => suggestion.outcome === outcome)
            .map((suggestion) => ({ title, suggestion })),
        ),
        ({ suggestion }) => ({ sortedBy: suggestion.updatedAt.getTime(), id: suggestion.id }),
        page,
      ),
    findTasteRule: async (id) =>
      recordsOf(state, 'taste_rule').find((rule) => rule.id === id) ?? null,
    listTasteRules: async ({ active }, page) =>
      pageOf(
        recordsOf(state, 'taste_rule').filter((rule) => rule.active === active),
        ({ createdAt, id }) => ({ sortedBy: createdAt.getTime(), id }),
        page,
      ),
  };

  return {
    library,
    changeLog,
    taste,
    seasons: createInMemorySeasons(store, newId),
    jobs: createInMemoryJobs(store),
    preferences: createInMemoryPreferences(),
  };
}

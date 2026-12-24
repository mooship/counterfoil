import { recordIdOf } from '#domain/change.ts';
import { isSameName } from '#domain/search-text.ts';
import type { ChangeLog } from '../ports/change-log.ts';
import type { Library, LibraryEntry, ListedStub } from '../ports/library.ts';
import type { NewId } from '../ports/new-id.ts';
import type { Taste } from '../ports/taste.ts';
import { save } from './save.ts';
import { entriesIn, type InMemoryState, pageOf, recordsOf } from './state.ts';
import { passes } from './stub-filter.ts';

function listed({ title, stub, viewings }: LibraryEntry): ListedStub[] {
  const dates = viewings.flatMap(({ watchedOn }) => watchedOn ?? []).sort();
  return stub ? [{ title, stub, lastWatchedOn: dates.at(-1) ?? null }] : [];
}

/** What tests of the use cases store things in. It keeps the same contract as D1. */
export function createInMemoryStorage(newId: NewId): {
  library: Library;
  changeLog: ChangeLog;
  taste: Taste;
} {
  let state: InMemoryState = { records: new Map(), changes: [], responses: new Map() };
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
    matchNames: async (names) =>
      names.map((name) =>
        entriesIn(state).filter(({ title }) =>
          [title.name, title.originalName ?? '', ...title.alternativeNames].some((own) =>
            isSameName(own, name),
          ),
        ),
      ),
    listStubs: async (filter, page) =>
      pageOf(
        entriesIn(state)
          .filter((entry) => passes(entry, filter))
          .flatMap(listed),
        ({ stub, lastWatchedOn }) => ({ sortedBy: lastWatchedOn, id: stub.id }),
        page,
      ),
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
    async save(writes, response) {
      const saved = save(state, newId, writes, response);
      state = saved.state;
      return saved.result;
    },
    async findResponse(key, now) {
      const stored = state.responses.get(key);
      return stored && stored.expiresAt > now ? stored : null;
    },
  };

  const changeLog: ChangeLog = {
    findChange: async (id) => state.changes.find((change) => change.id === id) ?? null,
    findWrite: async (writeId) =>
      state.changes
        .filter((change) => change.writeId === writeId)
        .sort((one, other) => (one.id < other.id ? -1 : 1)),
    listChanges: async ({ recordId }, page) =>
      pageOf(
        state.changes.filter((change) => recordId === undefined || recordIdOf(change) === recordId),
        ({ id }) => ({ sortedBy: null, id }),
        page,
      ),
  };

  const taste: Taste = {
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

  return { library, changeLog, taste };
}

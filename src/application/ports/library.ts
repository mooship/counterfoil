import type { Change } from '#domain/change.ts';
import type { LibraryRecord } from '#domain/library-record.ts';
import type { Placed } from '#domain/order-watchlist.ts';
import type { Stub } from '#domain/stub.ts';
import type { StubFilter } from '#domain/stub-filter.ts';
import type { StubOrder } from '#domain/stub-order.ts';
import type { Suggestion } from '#domain/suggestion.ts';
import type { ExternalId, Title, TitleKind } from '#domain/title.ts';
import type { Viewing } from '#domain/viewing.ts';
import type { DatePrecision } from '#domain/viewing-date.ts';
import type { Page, PageRequest } from './page.ts';

/** Everything the library knows about one title. Viewings and suggestions are oldest first. */
export type LibraryEntry = {
  title: Title;
  stub: Stub | null;
  viewings: Viewing[];
  suggestions: Suggestion[];
};

/** What it takes to say whether a title has been seen, which is far less than an entry. */
export type CheckedEntry = {
  title: Pick<Title, 'id' | 'kind' | 'name' | 'year' | 'endYear' | 'runtimeMinutes'>;
  stub: Pick<Stub, 'status' | 'rating' | 'reasons'> | null;
  /** Of its viewings: how many, which seasons in order, and the newest dated one. */
  watched: { times: number; seasons: number[]; lastOn: string | null };
  /** Oldest first. */
  suggestions: Pick<Suggestion, 'id' | 'outcome' | 'outcomeReason' | 'updatedAt'>[];
};

export type ListedStub = {
  title: Title;
  stub: Stub;
  lastWatchedOn: string | null;
  /** A month or a year is stored as its first day, which nobody may take for the day it was. */
  lastWatchedPrecision: DatePrecision;
  /** As `seasonProgress` has it, on the day that was asked about. */
  isUpToDate: boolean;
};

type ListedViewing = { title: Title; viewing: Viewing };

/** One item of a batch: its changes are all made and recorded, or none are. */
export type Write = {
  changes: readonly Change[];
  /** Changes that this write reverses, which are marked as undone. */
  undoes?: readonly string[] | undefined;
  /**
   * Refuses the write if a change of the watchlist's order has been made after `after`, other
   * than those `known`, and is not undone: one that landed since they were read.
   */
  unlessReordered?: { after: string; known: readonly string[] } | undefined;
};

export type WriteResult =
  /** The write ID finds what was written, through `ChangeLog.findWrite`. */
  | { saved: true; writeId: string }
  /**
   * Something else changed first. These are the records in question, as they are
   * now and if they still exist, oldest first.
   */
  | { saved: false; current: LibraryRecord[] };

/** A request that may be sent again, such as after its answer was lost. */
export type KeyedRequest = {
  key: string;
  /** Stands for all that the request says, to tell another request with the same key. */
  requestHash: string;
  createdAt: Date;
  expiresAt: Date;
  /** Kept with the key and given back when the request is repeated. */
  reply: string;
};

export type SaveResult =
  | { outcome: 'done'; results: WriteResult[] }
  /** The same request came before. Nothing was written now, and this is what happened then. */
  | {
      outcome: 'repeated';
      results: WriteResult[];
      reply: string;
      /** The IDs of those writes that have been undone since. */
      undone: string[];
    }
  /** Another request came before with this key. Nothing was written. */
  | { outcome: 'key_reused' };

type NameMatches<Entry = LibraryEntry> = {
  entries: Entry[];
  /** Whether more titles hold these words than were looked at, so that one may be missing. */
  isCutShort: boolean;
};

export const MAX_NAME_MATCHES = 50;

/** How many titles one call of `listUnrecorded` looks at, at most. */
export const MAX_TITLES_READ = 200;

/**
 * How many viewings of one title have their reactions searched: of those that have one, the
 * ones logged last. All of them together would not fit in one row of the search index. The view `title_search_text`
 * has the same number.
 */
export const MAX_SEARCHED_VIEWINGS = 100;
/** What titles with a stub have, and how many of them have it. */
type LabelCount = { name: string; titles: number };
type Labels = Record<'genres' | 'tags' | 'languages', LabelCount[]>;

/** More than anyone would look through in a list. */
export const MAX_LABELS = 200;

export type Library = {
  /** One result for each ID, in the same order. */
  findEntries(titleIds: readonly string[]): Promise<(LibraryEntry | null)[]>;
  findEntryOfViewing(viewingId: string): Promise<LibraryEntry | null>;
  findEntriesByExternalId(ids: readonly ExternalId[]): Promise<(LibraryEntry | null)[]>;
  /**
   * Of the next titles after `after`, by ID, the first that may be given a Wikidata record: one
   * that has an ID at IMDb, TVmaze or Wikidata, has nothing from Wikidata now, and of which no
   * undone change left it with something from there, whoever made it. `through` is the last title
   * looked at, and null if there is none after `after`.
   */
  listUnrecorded(query: {
    after: string | null;
    limit: number;
  }): Promise<{ titleIds: string[]; through: string | null }>;
  /**
   * For each name, every title called that, give or take case, diacritics and
   * punctuation. Which one is meant, such as by its year, is for the caller. At most
   * `MAX_NAME_MATCHES` titles that hold the words are looked at for each name.
   */
  matchNames(names: readonly string[]): Promise<NameMatches[]>;
  /** As `findEntries`, with no more of each title than a check needs. */
  findChecked(titleIds: readonly string[]): Promise<(CheckedEntry | null)[]>;
  /** As `matchNames`, in the same way. */
  matchChecked(names: readonly string[]): Promise<NameMatches<CheckedEntry>[]>;
  /**
   * Titles of which one name, be it the main, the original or another, holds all the words,
   * the last of which may be unfinished. The closest come first. Text with no words finds
   * nothing, and of very many titles with the words, not all are looked at.
   */
  searchNames(
    query: { text: string; kind?: TitleKind | undefined },
    limit: number,
  ): Promise<NameMatches<Pick<LibraryEntry, 'title' | 'stub'>>>;
  /**
   * By newest viewing, then those with no dated viewing, newest stub first. With an `order`,
   * as `sortedBy` says, then by name and then by ID, and a cursor holds no name: it is looked
   * up by the ID, which is a stub's. Without an order, a list of what is only wanted is the
   * watchlist, in its own order, and a cursor from any other list means its first page. `today` is the day where the owner is, which says which
   * series are up to date.
   */
  listStubs(
    filter: StubFilter,
    page: PageRequest & { order?: StubOrder | undefined },
    today: string,
  ): Promise<Page<ListedStub>>;
  /** One title as `listStubs` gives it. Null if it has no stub, or there is no such title. */
  findListed(titleId: string, today: string): Promise<ListedStub | null>;
  /** Every title that is wanted, in the order of the watchlist. */
  listWatchlist(): Promise<(Placed & { stubId: string })[]>;
  /** The most used first, then by name, and at most `MAX_LABELS` of each kind. */
  countLabels(): Promise<Labels>;
  /** Dated viewings only, newest first. */
  listViewings(page: PageRequest): Promise<Page<ListedViewing>>;
  /**
   * Makes each change and records it, which cannot be done separately. The changes
   * of one write are recorded under one new write ID, and a change ID is used once.
   *
   * A write is refused if anything it relies on has changed: a record is no longer as
   * its `before` says, its title has gone or changed kind, a title to be deleted has
   * gained a stub or suggestion, or another record has what only one may have. It is
   * also refused if an earlier write in the same save would take away what it relies on.
   *
   * The key of a request is used up whatever becomes of its writes. A save with no
   * writes is allowed, and uses up the key too.
   *
   * `begunAt` is when the request began that asks for this. If the whole library was deleted
   * at or after that time, nothing is written, the key is not used up, and this throws.
   */
  save(writes: readonly Write[], request?: KeyedRequest, begunAt?: Date): Promise<SaveResult>;
  /** What `save` would answer if this request came before, and null if it is new. */
  findRepeat(
    request: Pick<KeyedRequest, 'key' | 'requestHash' | 'createdAt'>,
  ): Promise<Exclude<SaveResult, { outcome: 'done' }> | null>;
};

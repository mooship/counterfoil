import type { Change } from '#domain/change.ts';
import type { LibraryRecord } from '#domain/library-record.ts';
import type { Status } from '#domain/status.ts';
import type { Stub } from '#domain/stub.ts';
import type { Suggestion } from '#domain/suggestion.ts';
import type { ExternalId, Title, TitleKind } from '#domain/title.ts';
import type { Viewing } from '#domain/viewing.ts';
import type { Page, PageRequest } from './page.ts';

/** Everything the library knows about one title. Viewings and suggestions are oldest first. */
export type LibraryEntry = {
  title: Title;
  stub: Stub | null;
  viewings: Viewing[];
  suggestions: Suggestion[];
};

export type StubFilter = {
  /**
   * Words to find in names, reactions and tags, the last of which may be unfinished.
   * Of a title with very many viewings, only `MAX_SEARCHED_VIEWINGS` are searched.
   * Blank text filters nothing, and text with no letters or digits finds nothing.
   */
  text?: string | undefined;
  statuses?: readonly Status[] | undefined;
  kind?: TitleKind | undefined;
  minRating?: number | undefined;
  maxRating?: number | undefined;
  genre?: string | undefined;
  tag?: string | undefined;
  language?: string | undefined;
  /** Finds stubs with a dated viewing between these days, which are included. */
  watchedFrom?: string | undefined;
  watchedTo?: string | undefined;
};

export type ListedStub = { title: Title; stub: Stub; lastWatchedOn: string | null };

type ListedViewing = { title: Title; viewing: Viewing };

/** One item of a batch: its changes are all made and recorded, or none are. */
export type Write = {
  changes: readonly Change[];
  /** Changes that this write reverses, which are marked as undone. */
  undoes?: readonly string[] | undefined;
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

type NameMatches = {
  entries: LibraryEntry[];
  /** Whether more titles hold these words than were looked at, so that one may be missing. */
  isCutShort: boolean;
};

export const MAX_NAME_MATCHES = 50;

/**
 * How many viewings of one title have their reactions searched: of those that have one, the
 * ones logged last. All of them together would not fit in one row of the search index. The view `title_search_text`
 * has the same number.
 */
export const MAX_SEARCHED_VIEWINGS = 100;

export type Library = {
  /** One result for each ID, in the same order. */
  findEntries(titleIds: readonly string[]): Promise<(LibraryEntry | null)[]>;
  findEntryOfViewing(viewingId: string): Promise<LibraryEntry | null>;
  findEntriesByExternalId(ids: readonly ExternalId[]): Promise<(LibraryEntry | null)[]>;
  /**
   * For each name, every title called that, give or take case, diacritics and
   * punctuation. Which one is meant, such as by its year, is for the caller. At most
   * `MAX_NAME_MATCHES` titles that hold the words are looked at for each name.
   */
  matchNames(names: readonly string[]): Promise<NameMatches[]>;
  /** By newest viewing, then those with no dated viewing, newest stub first. */
  listStubs(filter: StubFilter, page: PageRequest): Promise<Page<ListedStub>>;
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
   */
  save(writes: readonly Write[], request?: KeyedRequest): Promise<SaveResult>;
  /** What `save` would answer if this request came before, and null if it is new. */
  findRepeat(
    request: Pick<KeyedRequest, 'key' | 'requestHash' | 'createdAt'>,
  ): Promise<Exclude<SaveResult, { outcome: 'done' }> | null>;
};

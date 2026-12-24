import type { Change } from '#domain/change.ts';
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

type RecordOf<OneChange> = OneChange extends Change
  ? { entity: OneChange['entity']; record: NonNullable<OneChange['after']> }
  : never;
export type LibraryRecord = RecordOf<Change>;

export type WriteResult =
  | { saved: true }
  /** Something else changed first. These are the records in question as they are now, if they still exist. */
  | { saved: false; current: LibraryRecord[] };

/** What was answered to a request with an idempotency key, for when it is sent again. */
export type StoredResponse = {
  key: string;
  requestHash: string;
  /** Anything that JSON can hold. */
  response: unknown;
  createdAt: Date;
  expiresAt: Date;
};

export type SaveResult =
  | { outcome: 'done'; results: WriteResult[] }
  /** The key was used first by another request, so nothing was written. */
  | { outcome: 'answered_before'; stored: StoredResponse };

export type Library = {
  /** One result for each ID, in the same order. */
  findEntries(titleIds: readonly string[]): Promise<(LibraryEntry | null)[]>;
  findEntryOfViewing(viewingId: string): Promise<LibraryEntry | null>;
  findEntriesByExternalId(ids: readonly ExternalId[]): Promise<(LibraryEntry | null)[]>;
  /**
   * For each name, every title called that, give or take case, diacritics and
   * punctuation. Which one is meant, such as by its year, is for the caller.
   */
  matchNames(names: readonly string[]): Promise<LibraryEntry[][]>;
  /** By newest viewing, then those with no dated viewing, newest stub first. */
  listStubs(filter: StubFilter, page: PageRequest): Promise<Page<ListedStub>>;
  /** Dated viewings only, newest first. */
  listViewings(page: PageRequest): Promise<Page<ListedViewing>>;
  /**
   * Makes each change and records it, which cannot be done separately. The changes
   * of one write are recorded under one new write ID. A write is refused if a record
   * is no longer as its `before` says, or a title it deletes has gained a stub or
   * suggestion. `response` is stored
   * with the writes, but only if none was refused: if one was, store the response
   * that says so by saving it with no writes.
   */
  save(writes: readonly Write[], response?: StoredResponse): Promise<SaveResult>;
  findResponse(key: string, now: Date): Promise<StoredResponse | null>;
};

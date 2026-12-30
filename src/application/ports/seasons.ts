import type { ProviderId } from '#domain/catalogue.ts';
import type { Season } from '#domain/season.ts';
import type { SeasonRefresh } from '#domain/season-progress.ts';
import type { StubColour } from '#domain/stub-colour.ts';
import type { Title } from '#domain/title.ts';
import type { JobState } from './jobs.ts';
import type { Page, PageRequest } from './page.ts';

export type LinkedSeries = { titleId: string; externalId: string };

/** With the last change to it or its stub. */
export type UnaskedSeries = LinkedSeries & { changeId: string };

/** How many changes `listUnasked` looks through at most. */
export const MAX_CHANGES_READ = 500;

/** When the seasons of a series were first had, in milliseconds, if they never were. */
export const NEVER_ANSWERED = 0;

/** What the catalogue now says of a series. */
export type RefreshedSeries = LinkedSeries & {
  endYear: number | null;
  seasons: readonly Season[];
};

export type RefreshStep = {
  provider: ProviderId;
  refreshed: readonly RefreshedSeries[];
  /** Series that were given up on without an answer, to be noted as asked about. */
  unanswered?: readonly LinkedSeries[];
  /** Where the job is once this is saved, and the step ID it has until then. */
  job: JobState;
  seen: string;
  now: Date;
};

/** With the owner's own day for it, which decides where there is one. */
type ListedSeason = Season & { localDate: string | null };

/** With the stock that the owner chose for the stub, if any. */
type NewSeason = { title: Title; colour: StubColour | null; season: ListedSeason };

type TitleSeason = ListedSeason & { isNew: boolean };

export type SeasonListing = {
  seasons: readonly Pick<Season, 'number' | 'premieredOn'>[];
  refresh: SeasonRefresh | null;
};

/**
 * The seasons of series. They are what a catalogue says and not what the owner did, so they
 * are in no audit trail, and no undo brings them back: a series that returns gets its
 * seasons again from the next step that asks for new ones. Deleting a title deletes them.
 */
export type Seasons = {
  /**
   * Series that may get new seasons: with a stub that is not dropped, linked to the
   * provider, and not known to have ended by the close of `year`. What the title says of
   * that stands, and what the provider said only if it was asked after `askedBefore`. One
   * whose link was never asked about is among them, whether it has ended or not. By title
   * ID, from the one after `after`.
   */
  listOngoing(from: {
    provider: ProviderId;
    after: string | null;
    year: number;
    askedBefore: Date;
    limit: number;
  }): Promise<LinkedSeries[]>;
  /**
   * Series with a stub that is not dropped and a link to the provider that was never asked
   * about, among those that the changes after `after` are to, or to their stubs. Each comes
   * once, by its last change. It looks through a limited number of changes, and `through` is
   * the last of those, or null if there was none.
   */
  listUnasked(from: {
    provider: ProviderId;
    after: string | null;
    limit: number;
  }): Promise<{ series: UnaskedSeries[]; through: string | null }>;
  /**
   * Saves what a step found together with where the job is, or nothing at all and answers
   * false if another step has been there since. It adds and corrects, and never removes a
   * season or blanks a fact, unless the series is linked to another record than before. Only
   * the end year is as the last answer has it, so that a mistaken one does not stay. A series
   * that has gone or lost the link in the meantime is passed over.
   *
   * One in `unanswered` then counts as asked about, so one that is over is left alone. What
   * is known of the same record stays, and the first answer that does come counts as the
   * first.
   */
  saveStep(step: RefreshStep): Promise<boolean>;
  /**
   * Seasons that came after the latest one that the owner has watched, newest first. That
   * is the one with the highest number, and a special is neither watched nor listed here. A
   * season counts if its number is higher and it premiered, or will, after the day that the
   * owner first watched the latest one, so that watching an old one again hides nothing.
   * One with no date counts from the day it was announced, if it was not there when the
   * seasons were first asked for. A viewing of some month or year is taken to be as late as
   * it can have been, which is never after the day it was logged. One with no date at all may
   * have been long before it was logged, so for that a season counts if it came within the
   * twelve months before `today`, or after the day it was logged if that was earlier still.
   * `today` is the day where the owner is. A season with a day of the owner's own, on the
   * stub, counts from that and is sorted by it.
   *
   * A series with no viewing, that is `watching`, `watched` or `paused`, counts instead from
   * the day it was first recorded as one of those, by a change that was not undone.
   */
  listNew(
    filter: { includeDropped: boolean; today: string },
    page: PageRequest,
  ): Promise<Page<NewSeason>>;
  /**
   * Every season of one series, by number. New is as `listNew` has it, and is said of a
   * dropped series too, which that list leaves out unless asked.
   */
  findSeasons(titleId: string, today: string): Promise<TitleSeason[]>;
  /**
   * The seasons of one series with what says how far they can be relied on. `refresh` is null
   * if the catalogue never answered for a record that the title is linked to now.
   */
  findList(titleId: string): Promise<SeasonListing>;
};

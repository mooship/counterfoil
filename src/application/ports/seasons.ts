import type { ProviderId } from '#domain/catalogue.ts';
import type { Season } from '#domain/season.ts';
import type { StubColour } from '#domain/stub-colour.ts';
import type { Title } from '#domain/title.ts';
import type { JobState } from './jobs.ts';
import type { Page, PageRequest } from './page.ts';

export type LinkedSeries = { titleId: string; externalId: string };

/** What the catalogue now says of a series. */
export type RefreshedSeries = LinkedSeries & {
  endYear: number | null;
  seasons: readonly Season[];
};

export type RefreshStep = {
  provider: ProviderId;
  refreshed: readonly RefreshedSeries[];
  /** Where the job is once this is saved, and the step ID it has until then. */
  job: JobState;
  seen: string;
  now: Date;
};

/** With the stock that the owner chose for the stub, if any. */
type NewSeason = { title: Title; colour: StubColour | null; season: Season };

type TitleSeason = Season & { isNew: boolean };

/**
 * The seasons of series. They are what a catalogue says and not what the owner did, so they
 * are in no audit trail, and no undo brings them back: a series that returns gets its
 * seasons again from the next run. Deleting a title deletes them.
 */
export type Seasons = {
  /**
   * Series that may get new seasons: with a stub that is not dropped, linked to the
   * provider, and not known to have ended by the close of `year`. What the title says of
   * that stands, and what the provider said only if it was asked after `askedBefore`. By
   * title ID, from the one after `after`.
   */
  listOngoing(from: {
    provider: ProviderId;
    after: string | null;
    year: number;
    askedBefore: Date;
    limit: number;
  }): Promise<LinkedSeries[]>;
  /**
   * Saves what a step found together with where the job is, or nothing at all and answers
   * false if another step has been there since. It adds and corrects, and never removes a
   * season or blanks a fact, unless the series is linked to another record than before. Only
   * the end year is as the last answer has it, so that a mistaken one does not stay. A series
   * that has gone or lost the link in the meantime is passed over.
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
   * `today` is the day where the owner is.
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
};

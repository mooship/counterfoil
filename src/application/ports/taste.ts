import type { Actor } from '#domain/change.ts';
import type { Stub } from '#domain/stub.ts';
import type { Suggestion, SuggestionOutcome } from '#domain/suggestion.ts';
import type { TasteRule } from '#domain/taste-rule.ts';
import type { Title } from '#domain/title.ts';
import type { Viewing } from '#domain/viewing.ts';
import type { Page, PageRequest } from './page.ts';

/** Enough of a title to know which one is meant. */
export type TitleRef = { titleId: string } & Pick<Title, 'kind' | 'name' | 'year'>;

/** How many there are in all, and as many of them as were asked for. */
export type Listed<Item> = { total: number; items: Item[] };

type ProfiledStub = { title: TitleRef } & Pick<
  Stub,
  'status' | 'rating' | 'reaction' | 'reasons' | 'ratedAfterSeason'
> & {
    /**
     * Of the latest viewing of the stub that has a rating, in the order of `viewingReaction`,
     * with its season. Both are null if none has one, and the season for a film.
     */
    viewingRating: number | null;
    ratedSeason: number | null;
  };

export type ProfileRecords = {
  /** Rated at or above `MIN_LIKED_RATING`: highest first, then the newest stub. */
  liked: Listed<ProfiledStub>;
  /** Rated at or below `MAX_DISLIKED_RATING`: lowest first, then the newest stub. */
  disliked: Listed<ProfiledStub>;
  /**
   * Last changed first, then the newest stub. With each comes the reaction of the latest
   * viewing that has one: of the highest season, then the last date, then the newest.
   */
  dropped: Listed<
    ProfiledStub & {
      viewingReaction: string | null;
      reactionSeason: number | null;
      /** Those of the latest viewing that has any, in the same order, with its season. */
      viewingReasons: Stub['reasons'];
      reasonsSeason: number | null;
      /** The rating of that viewing, which says whether they explain the rating of a film. */
      reasonsRating: number | null;
    }
  >;
  /** Dated viewings only, newest first. */
  recentViewings: Listed<{
    title: TitleRef;
    /** The overall rating of the stub. */
    titleRating: number | null;
    /** Of the stub, which says what its overall rating covers. */
    ratedAfterSeason: number | null;
    viewing: Pick<
      Viewing,
      | 'seasonNumber'
      | 'watchedOn'
      | 'datePrecision'
      | 'completed'
      | 'rating'
      | 'reaction'
      | 'reasons'
    >;
  }>;
  /** Active ones, newest first, with who wrote each last. */
  rules: Listed<{
    rule: Pick<TasteRule, 'id' | 'kind' | 'text'>;
    lastWrittenBy: { actor: Actor; clientName: string | null };
  }>;
  /** Titles whose last answer was a dismissal, with that suggestion, last answered first. */
  dismissals: Listed<{
    title: TitleRef;
    suggestion: Pick<Suggestion, 'id' | 'updatedAt' | 'reason' | 'outcomeReason'>;
  }>;
};

export type ProfileLimits = Record<keyof ProfileRecords, number>;

type ListedSuggestion = { title: Title; suggestion: Suggestion };

/** What was suggested and what the owner prefers. `Library.save` writes both. */
export type Taste = {
  /**
   * Everything a taste profile is made of, as it is at one moment. A reaction or reason
   * longer than `PROFILE_TEXT_LIMIT` may be cut to one letter more, to say that it was.
   */
  readProfile(limits: ProfileLimits): Promise<ProfileRecords>;
  /** One result for each ID, in the same order. */
  findSuggestions(ids: readonly string[]): Promise<(Suggestion | null)[]>;
  /** Last changed first. */
  listSuggestions(outcome: SuggestionOutcome, page: PageRequest): Promise<Page<ListedSuggestion>>;
  findTasteRule(id: string): Promise<TasteRule | null>;
  /** Newest first. */
  listTasteRules(filter: { active: boolean }, page: PageRequest): Promise<Page<TasteRule>>;
};

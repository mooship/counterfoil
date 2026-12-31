import type { CatalogueQuery, ProviderId } from '#domain/catalogue.ts';
import type { Season } from '#domain/season.ts';
import type { ExternalId, Title } from '#domain/title.ts';

/** Enough to tell one match from another. Its text has been cleaned by the provider. */
export type CatalogueCandidate = Pick<
  Title,
  | 'kind'
  | 'name'
  | 'originalName'
  | 'year'
  | 'endYear'
  | 'originalLanguage'
  | 'genres'
  | 'externalIds'
> & {
  /** The provider's own ID, which `getTitle` takes. */
  externalId: string;
  source: ProviderId;
  sourceLicence: string;
};

/** All that the provider knows. What it does not know is null or empty. */
export type CatalogueTitle = CatalogueCandidate &
  Pick<Title, 'alternativeNames' | 'runtimeMinutes' | 'overview' | 'imageRef'> & {
    /** In order, each number once. Empty for a film. */
    seasons: Season[];
  };

export type CatalogueFailureReason = 'rate_limited' | 'timed_out' | 'unavailable' | 'bad_response';

/** How a provider says that it could not answer. The message holds nothing that was asked. */
export class CatalogueError extends Error {
  readonly provider: ProviderId;
  readonly reason: CatalogueFailureReason;
  /** Whether it refused the client, which says nothing of what was asked. */
  readonly isBlocked: boolean;

  constructor(
    provider: ProviderId,
    reason: CatalogueFailureReason,
    { isBlocked = false }: { isBlocked?: boolean } = {},
  ) {
    super(`${provider}: ${reason}`);
    this.provider = provider;
    this.reason = reason;
    this.isBlocked = isBlocked;
  }
}

/** Throws `CatalogueError` if the provider fails, and the signal's reason if it aborts. */
export type CatalogueProvider = {
  readonly id: ProviderId;
  search(query: CatalogueQuery, signal: AbortSignal): Promise<CatalogueCandidate[]>;
  /** Null if there is no film or series with this ID. */
  getTitle(externalId: string, signal: AbortSignal): Promise<CatalogueTitle | null>;
};

/** A catalogue that can be asked which of its records hold an ID. */
export type RecordSearch = {
  /**
   * Every film and series that holds any of these IDs, each whole. It fails as `bad_response`
   * if there are more than it can give, so that no two are ever taken for one. Fails and aborts
   * as a provider does.
   */
  findByExternalIds(ids: readonly ExternalId[], signal: AbortSignal): Promise<CatalogueTitle[]>;
};

export type Catalogues = Readonly<Record<ProviderId, CatalogueProvider>>;

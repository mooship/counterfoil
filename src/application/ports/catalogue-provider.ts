import type { CatalogueQuery, ProviderId } from '#domain/catalogue.ts';
import type { Title } from '#domain/title.ts';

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

export type CatalogueSeason = {
  number: number;
  name: string | null;
  episodeCount: number | null;
  /** A day, as in `2004-03-01`, which may be still to come. */
  premieredOn: string | null;
};

/** All that the provider knows. What it does not know is null or empty. */
export type CatalogueTitle = CatalogueCandidate &
  Pick<Title, 'alternativeNames' | 'runtimeMinutes' | 'overview' | 'imageRef'> & {
    /** In order, each number once. Empty for a film. */
    seasons: CatalogueSeason[];
  };

export type CatalogueFailureReason = 'rate_limited' | 'timed_out' | 'unavailable' | 'bad_response';

/** How a provider says that it could not answer. The message holds nothing that was asked. */
export class CatalogueError extends Error {
  readonly provider: ProviderId;
  readonly reason: CatalogueFailureReason;

  constructor(provider: ProviderId, reason: CatalogueFailureReason) {
    super(`${provider}: ${reason}`);
    this.provider = provider;
    this.reason = reason;
  }
}

/** Throws `CatalogueError` if the provider fails, and the signal's reason if it aborts. */
export type CatalogueProvider = {
  readonly id: ProviderId;
  search(query: CatalogueQuery, signal: AbortSignal): Promise<CatalogueCandidate[]>;
  /** Null if there is no film or series with this ID. */
  getTitle(externalId: string, signal: AbortSignal): Promise<CatalogueTitle | null>;
};

export type Catalogues = Readonly<Record<ProviderId, CatalogueProvider>>;

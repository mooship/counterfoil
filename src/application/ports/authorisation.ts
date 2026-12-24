import type { Scope } from '#domain/access.ts';

/** An app's request to be let in, checked as far as it can be without the owner. */
export type AuthorisationRequest = {
  clientId: string;
  clientName: string;
  /** The site that publishes the app's details, or null if it only registered itself. */
  publishedBy: string | null;
  /** Where the browser goes with the code, and whether that is a program on the owner's own computer. */
  redirect: { host: string; origin: string; isLocal: boolean };
  wantsToWrite: boolean;
  /** Makes a code that the app can exchange for tokens. Returns the address that hands it over. */
  grant(id: string, scopes: Scope[]): Promise<string>;
  /** The address that tells the app it was turned down. */
  decline(): string;
};

export type Authorisation = {
  /**
   * `query` is what follows the `?` at /authorize. A request that is refused has an
   * address only if the app may be told, and is otherwise for the owner alone to see.
   */
  readRequest(
    query: string,
  ): Promise<
    { ok: true; request: AuthorisationRequest } | { ok: false; redirectTo: string | null }
  >;
};

import type { Scope } from '#domain/access.ts';
import type { SessionUse } from './sign-in-store.ts';

/** An app that the owner has let in, for as long as it is stored. */
export type ConnectedApp = {
  id: string;
  /** Stays the same for one client, whatever it calls itself. */
  clientId: string;
  clientName: string;
  redirectHost: string;
  scopes: Scope[];
  /** Of the refresh token given out last, or null if there was none yet. */
  refreshTokenHash: string | null;
  /** Null until the app has collected its first tokens. */
  connectedAt: Date | null;
  /** To within an hour, because it is not written on every request. */
  lastUsedAt: Date | null;
  expiresAt: Date;
  createdAt: Date;
};

/** What a tool of the MCP server knows about the app that calls it. */
export type CallingApp = Pick<ConnectedApp, 'clientId' | 'clientName'> & {
  /** Those of this token, which can be fewer than the owner granted. */
  scopes: Scope[];
  /** When the request began that the app makes. */
  begunAt?: Date;
};

type Renewal = { now: Date; expiresAt: Date };

/**
 * The one record of who is connected. An app that is not here, or has expired, is
 * refused, whatever tokens it holds.
 */
export type ConnectedAppStore = {
  /** False if the owner's session has ended. */
  add(app: ConnectedApp, by: SessionUse): Promise<boolean>;
  find(id: string, now: Date): Promise<ConnectedApp | null>;
  /** Those too that were approved and have not collected their tokens yet. */
  list(now: Date): Promise<ConnectedApp[]>;
  /** Lets an app collect its first tokens. Of any number of tries, one succeeds. */
  connect(id: string, renewal: Renewal): Promise<boolean>;
  /**
   * `seen` is when the app was to expire, as last read. False if that has changed,
   * because another renewal was quicker or the app is no longer connected.
   */
  renew(id: string, seen: Date, renewal: Renewal): Promise<boolean>;
  /** False if there was another renewal since the one that set `expiresAt`, or the app has gone. */
  keepRefreshTokenHash(id: string, expiresAt: Date, hash: string): Promise<boolean>;
  recordUse(id: string, now: Date): Promise<void>;
  /** False if there was none. */
  remove(id: string): Promise<boolean>;
  /** Counts a new registration, or returns false if there have been `most` since `since`. */
  countRegistration(limit: { now: Date; since: Date; most: number }): Promise<boolean>;
};

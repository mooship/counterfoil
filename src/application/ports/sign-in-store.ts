export type Passkey = {
  id: string;
  name: string;
  /** The authenticator's own ID for it. */
  credentialId: string;
  publicKey: string;
  counter: number;
  transports: string[];
  lastUsedAt: Date | null;
  createdAt: Date;
};

export type Session = {
  id: string;
  passkeyId: string;
  expiresAt: Date;
  createdAt: Date;
  /** When it was last renewed, so last used within a day of this. */
  updatedAt: Date;
};

/** When setup may enrol a passkey: with an unused token, if there is no passkey or it was reopened. */
export type SetupUse = { tokenHash: string; now: Date; reopenedAfter: Date };

/**
 * On whose word something is done. It is done only if that session is still open as it
 * is written, because the session may have been ended since the request began.
 */
export type SessionUse = { sessionId: string; now: Date };

/** What tells one library from another. All of it is kept for good. */
export type LibraryMarks = {
  /** The first setup token that was ever used here. */
  firstSetup: { tokenHash: string; usedAt: Date } | null;
  /** Of the last time that everything was deleted. */
  lastDeletionId: string | null;
};

/** Whatever must happen only once is decided by the store in one step, and never by a check before it. */
export type SignInStore = {
  /** False if it was used before or has expired. A used one is remembered until it expires. */
  recordChallengeUse(challenge: string, expiresAt: Date, now: Date): Promise<boolean>;

  isSetupOpen(use: SetupUse): Promise<boolean>;
  /** Uses up the token for good and closes setup, or returns false. */
  addFirstPasskey(passkey: Passkey, use: SetupUse): Promise<boolean>;
  /** False if it is already there, or the session has ended. */
  addPasskey(passkey: Passkey, by: SessionUse): Promise<boolean>;
  findPasskey(credentialId: string): Promise<Passkey | null>;
  listPasskeys(): Promise<Passkey[]>;
  /** False if the counter has not moved on, which can mean a copied passkey, or it has been deleted. */
  recordPasskeyUse(id: string, counter: number, now: Date): Promise<boolean>;
  /** Ends its sessions too. The last one stays, or the owner would be locked out. */
  deletePasskey(
    id: string,
    by: SessionUse,
  ): Promise<'deleted' | 'not_signed_in' | 'not_found' | 'last_passkey'>;

  addSession(session: Session, tokenHash: string): Promise<void>;
  findSession(tokenHash: string, now: Date): Promise<Session | null>;
  /** Does nothing to a session that has ended. */
  renewSession(session: Session): Promise<void>;
  listSessions(now: Date): Promise<Session[]>;
  deleteSession(id: string, by: SessionUse): Promise<boolean>;

  readLibraryMarks(): Promise<LibraryMarks>;
};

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

/** Whatever must happen only once is decided by the store in one step, and never by a check before it. */
export type SignInStore = {
  /** False if it was used before. Remembered until it expires, and is then refused anyway. */
  recordChallengeUse(challenge: string, expiresAt: Date, now: Date): Promise<boolean>;

  isSetupOpen(use: SetupUse): Promise<boolean>;
  /** Uses up the token for good and closes setup, or returns false. */
  addFirstPasskey(passkey: Passkey, use: SetupUse): Promise<boolean>;
  /** False if it is already there. */
  addPasskey(passkey: Passkey): Promise<boolean>;
  findPasskey(credentialId: string): Promise<Passkey | null>;
  listPasskeys(): Promise<Passkey[]>;
  /** False if the counter has not moved on, which can mean a copied passkey, or it has been deleted. */
  recordPasskeyUse(id: string, counter: number, now: Date): Promise<boolean>;
  /** Ends its sessions too. The last one stays, or the owner would be locked out. */
  deletePasskey(id: string): Promise<'deleted' | 'not_found' | 'last_passkey'>;

  addSession(session: Session, tokenHash: string): Promise<void>;
  findSession(tokenHash: string, now: Date): Promise<Session | null>;
  renewSession(session: Session): Promise<void>;
  listSessions(now: Date): Promise<Session[]>;
  deleteSession(id: string): Promise<boolean>;
};

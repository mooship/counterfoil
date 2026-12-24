/** Actions that need the owner's passkey again, however recently they signed in. */
export type ConfirmedAction = 'delete_passkey';

export type ChallengePurpose = 'setup' | 'sign_in' | 'add_passkey' | ConfirmedAction;

/** A challenge can be used once, before it expires, for the purpose and session it was made for. */
export type ChallengeUse = {
  challenge: string;
  purpose: ChallengePurpose;
  /** Null before anyone has signed in. */
  sessionId: string | null;
};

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
export type SetupUse = { tokenHash: string; reopenedAfter: Date };

/** Whatever must happen only once is decided by the store in one step, and never by a check before it. */
export type SignInStore = {
  saveChallenge(use: ChallengeUse, times: { createdAt: Date; expiresAt: Date }): Promise<void>;
  /** Whether the challenge was good. It no longer is, whatever the answer. */
  takeChallenge(use: ChallengeUse, now: Date): Promise<boolean>;

  isSetupOpen(use: SetupUse): Promise<boolean>;
  /** Uses up the token and closes setup, or returns false. */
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

/** Actions that need the owner's passkey again, however recently they signed in. */
export type ConfirmedAction =
  'add_passkey' | 'delete_passkey' | 'connect_app' | 'export' | 'import' | 'delete_everything';

/** What a challenge is for. It is of no use for anything else, or in another session. */
export type ChallengeReason = {
  purpose: 'setup' | 'sign_in' | 'new_passkey' | 'consent' | 'export_parts' | ConfirmedAction;
  /** Null before anyone has signed in. */
  sessionId: string | null;
  /** What exactly it is for, if the purpose alone does not say. */
  about?: string;
};

/**
 * Challenges that carry their own proof of who made them, so that asking for one
 * writes nothing. Anyone may ask, and the plan allows only so many writes a day.
 */
export type Challenges = {
  issue(reason: ChallengeReason, expiresAt: Date): Promise<string>;
  /** When the challenge expires, or undefined if it was not issued here for this reason. */
  expiryOf(challenge: string, reason: ChallengeReason): Promise<Date | undefined>;
};

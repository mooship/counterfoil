export type Secrets = {
  /** Impossible to guess. */
  newToken(): string;
  /** Fit only for tokens that are impossible to guess, and not for passwords. */
  hash(token: string): Promise<string>;
  /** Takes as long whether or not the token is right. */
  isSetupToken(token: string): Promise<boolean>;
};

import type { NewPasskey, PasskeyProof } from '#domain/passkey.ts';
import type { Passkey } from './sign-in-store.ts';

/** For the browser, with a new challenge inside. */
export type CeremonyOptions = { challenge: string; options: object };

/** What a browser and an authenticator do to make a passkey or to prove that they hold one. */
export type PasskeyCeremony = {
  askForNew(existing: readonly Passkey[]): Promise<CeremonyOptions>;
  askForProof(): Promise<CeremonyOptions>;
  /** The challenge an answer claims to answer, which proves nothing yet. */
  challengeIn(answer: NewPasskey | PasskeyProof): string | undefined;
  /** Undefined unless every check passes. */
  checkNew(
    answer: NewPasskey,
    challenge: string,
  ): Promise<Pick<Passkey, 'credentialId' | 'publicKey' | 'counter' | 'transports'> | undefined>;
  checkProof(
    answer: PasskeyProof,
    challenge: string,
    passkey: Passkey,
  ): Promise<{ counter: number } | undefined>;
};

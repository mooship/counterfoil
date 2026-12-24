import type { Challenges } from '../ports/challenges.ts';
import type { NewId } from '../ports/new-id.ts';
import type { PasskeyCeremony } from '../ports/passkey-ceremony.ts';
import type { Secrets } from '../ports/secrets.ts';
import type { SignInStore } from '../ports/sign-in-store.ts';

export type SignInPorts = {
  store: SignInStore;
  ceremony: PasskeyCeremony;
  challenges: Challenges;
  secrets: Secrets;
  newId: NewId;
  now: () => Date;
};

import type { NewPasskey } from '#domain/passkey.ts';
import type { SetupUse } from '../ports/sign-in-store.ts';
import { newChallenge } from './challenge.ts';
import { makePasskey } from './make-passkey.ts';
import type { SignInPorts } from './ports.ts';

/** How long setup stays open after the owner reopens it (docs/recovering-access.md). */
const REOPENED_FOR_MS = 15 * 60 * 1000;

const reason = { purpose: 'setup', sessionId: null } as const;

/** Undefined if the token is wrong or setup is closed, and nothing says which. */
async function openSetup(
  { store, secrets, now }: SignInPorts,
  token: string,
): Promise<SetupUse | undefined> {
  const isRight = await secrets.isSetupToken(token);
  const time = now();
  const use = {
    tokenHash: await secrets.hash(token),
    now: time,
    reopenedAfter: new Date(time.getTime() - REOPENED_FOR_MS),
  };
  const isOpen = await store.isSetupOpen(use);
  return isRight && isOpen ? use : undefined;
}

export async function startSetup(ports: SignInPorts, token: string): Promise<object | undefined> {
  if (!(await openSetup(ports, token))) return undefined;
  const existing = await ports.store.listPasskeys();
  return ports.ceremony.askForNew(await newChallenge(ports, reason), existing);
}

/** Enrols a passkey without signing in, which is then the first thing it is used for. */
export async function finishSetup(
  ports: SignInPorts,
  { token, ...passkey }: { token: string; name: string; answer: NewPasskey },
): Promise<boolean> {
  const use = await openSetup(ports, token);
  if (!use) return false;
  const made = await makePasskey(ports, passkey, reason);
  return made !== undefined && ports.store.addFirstPasskey(made, use);
}

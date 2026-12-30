import type { PasskeyProof } from '#domain/passkey.ts';
import type { Session } from '../ports/sign-in-store.ts';
import { newChallenge } from './challenge.ts';
import { checkPasskey } from './check-passkey.ts';
import type { SignInPorts } from './ports.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const SESSION_LIFE_MS = 30 * DAY_MS;
const LONGEST_SESSION_MS = 90 * DAY_MS;
/** So that a session in use costs one write a day and not one for each request. */
const RENEW_AFTER_MS = DAY_MS;

const reason = { purpose: 'sign_in', sessionId: null } as const;

function expiryFrom(now: Date, createdAt: Date): Date {
  return new Date(
    Math.min(now.getTime() + SESSION_LIFE_MS, createdAt.getTime() + LONGEST_SESSION_MS),
  );
}

export async function startSignIn(ports: SignInPorts): Promise<object> {
  return ports.ceremony.askForProof(await newChallenge(ports, reason));
}

/** Ends the session that a token belongs to, if it is still open. */
async function endSessionOf({ store, secrets }: SignInPorts, token: string, now: Date) {
  const session = await store.findSession(await secrets.hash(token), now);
  if (session) await store.deleteSession(session.id, { sessionId: session.id, now });
}

/**
 * The token is for the owner's browser alone, and is not kept here. The one that the browser
 * came with, if it did, is of no use afterwards, so a copy of it does not outlive the sign-in.
 */
export async function signIn(
  ports: SignInPorts,
  proof: PasskeyProof,
  previousToken?: string,
): Promise<{ token: string; expiresAt: Date } | undefined> {
  const passkey = await checkPasskey(ports, proof, reason);
  if (!passkey) return undefined;
  const now = ports.now();
  const expiresAt = expiryFrom(now, now);
  const token = ports.secrets.newToken();
  await ports.store.addSession(
    { id: ports.newId(), passkeyId: passkey.id, expiresAt, createdAt: now, updatedAt: now },
    await ports.secrets.hash(token),
  );
  if (previousToken) await endSessionOf(ports, previousToken, now);
  return { token, expiresAt };
}

/** The session a token belongs to, renewed if it is time to. */
export async function recogniseSession(
  { store, secrets, now }: SignInPorts,
  token: string,
): Promise<{ session: Session; isRenewed: boolean } | undefined> {
  const time = now();
  const session = await store.findSession(await secrets.hash(token), time);
  if (!session) return undefined;
  if (time.getTime() - session.updatedAt.getTime() < RENEW_AFTER_MS)
    return { session, isRenewed: false };
  const renewed = { ...session, updatedAt: time, expiresAt: expiryFrom(time, session.createdAt) };
  await store.renewSession(renewed);
  return { session: renewed, isRenewed: true };
}

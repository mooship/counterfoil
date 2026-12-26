import { m } from '../paraglide/messages.js';
import { RequestFailed } from '../sign-in/requests.ts';
import { dropLibrary } from './kept-library.ts';
import { amendHeld, type Owner, ownerNow, readHeld, timesForgotten } from './queue.ts';
import { REQUEST_PATIENCE, within } from './within.ts';

const badAnswer = () => new RequestFailed({ message: m.failure_bad_answer() });

/** Null where nobody is signed in. Throws where the server does not say. */
async function get(path: string): Promise<Record<string, unknown> | null> {
  const response = await fetch(path, { signal: within(REQUEST_PATIENCE) }).catch(() => {
    throw new RequestFailed({ message: m.failure_unreachable() });
  });
  if (response.status === 401) return null;
  const body = response.ok && (await response.json().catch(() => null));
  if (!body) throw badAnswer();
  return body;
}

type Session = { id: string; passkeyId: string; isCurrent: boolean; expiresAt: string };

/** Whether it may still be signed in, as far as can be known without the server. */
export const mayBeIn = (owner: Owner | null): owner is Owner =>
  owner !== null && !owner.hasEnded && owner.endsAt > Date.now();

/**
 * Asks the server who is signed in, and notes it. The library is the one that is on the device
 * already if its passkey is one of this owner's, which only the server can say: one address may
 * come to have another library, as when an instance is set up again.
 */
export async function askOwner(): Promise<Owner | null> {
  const times = timesForgotten();
  const asked = get('/api/sessions');
  // Handled below, but perhaps only once the device has answered.
  asked.catch(() => {});
  await readHeld();
  const before = ownerNow();
  const answer = await asked;
  if (!answer) return null;
  const sessions = answer['sessions'] as Session[] | undefined;
  const session = Array.isArray(sessions) && sessions.find(({ isCurrent }) => isCurrent);
  if (!session) throw badAnswer();
  const { id: sessionId, passkeyId } = session;
  let library = before?.library ?? passkeyId;
  if (before && before.passkeyId !== passkeyId) {
    const others = (await get('/api/passkeys'))?.['passkeys'] as { id: string }[] | undefined;
    if (!Array.isArray(others)) throw badAnswer();
    if (!others.some(({ id }) => id === before.passkeyId)) library = passkeyId;
  }
  const endsAt = Date.parse(session.expiresAt);
  const owner: Owner = { library, passkeyId, sessionId, endsAt, hasEnded: false };

  let noted: Owner | null = null;
  await amendHeld((held) => {
    // Signed out while the server was asked, so its answer is about what is over.
    if (times !== timesForgotten()) return held;
    const isAsRead = held.owner?.passkeyId === before?.passkeyId;
    // The device could not be read before, and turns out to know this passkey.
    const isKnown = held.owner?.passkeyId === passkeyId;
    if (!isAsRead && !isKnown) return held;
    noted = { ...owner, library: isKnown && held.owner ? held.owner.library : library };
    return { ...held, owner: noted };
  });
  if (times !== timesForgotten()) return null;
  // Another tab has noted someone else in the meantime.
  if (!noted) return askOwner();
  if (before && before.library !== ownerNow()?.library) await dropLibrary();
  return noted;
}

/**
 * Notes that a sign-in has run out by its own limits, so that it stays so if the clock is put
 * back. Decided by what is there then, as the server may have said otherwise in the meantime.
 */
export function noteRunOut(): Promise<void> {
  // The time it is now, as the device may take this down only once the clock is another.
  const now = Date.now();
  return amendHeld((held) =>
    held.owner && !held.owner.hasEnded && held.owner.endsAt <= now
      ? { ...held, owner: { ...held.owner, hasEnded: true } }
      : held,
  );
}

/** Notes that a sign-in has ended, if it is still the one that is known here. */
export function noteEnded(): Promise<void> {
  const ended = ownerNow()?.sessionId;
  return amendHeld((held) =>
    held.owner && !held.owner.hasEnded && held.owner.sessionId === ended
      ? { ...held, owner: { ...held.owner, hasEnded: true } }
      : held,
  );
}

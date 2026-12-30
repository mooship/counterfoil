import { type Access, scopesOf } from '#domain/access.ts';
import type { Consent } from '#domain/consent.ts';
import type { PasskeyProof } from '#domain/passkey.ts';
import type { ErrorCode } from '../error.ts';
import type { AuthorisationRequest } from '../ports/authorisation.ts';
import type { ChallengeReason } from '../ports/challenges.ts';
import type { Session } from '../ports/sign-in-store.ts';
import { askOwnerToConfirm, isConfirmedByOwner } from '../sign-in/confirm-owner.ts';
import type { ConnectPorts } from './ports.ts';

/** Long enough to read the page and find the phone, and no longer. */
const PAGE_LIFE_MS = 15 * 60 * 1000;
/** How long the app has to collect its first tokens, which is as long as its code works. */
const COLLECT_WITHIN_MS = 10 * 60 * 1000;

type Refusal = Extract<
  ErrorCode,
  'app_refused' | 'consent_expired' | 'passkey_refused' | 'not_signed_in'
>;
/** The page adds the name of the instance. */
type Shown = Omit<Extract<Consent, { kind: 'ask' }>, 'instanceName'>;
type Answered = { ok: true; redirectTo: string } | { ok: false; code: Refusal };

/** What the owner saw. If any of it has changed since, the answer was to something else. */
function shown(
  session: Session,
  query: string,
  { clientName, publishedBy }: AuthorisationRequest,
): ChallengeReason {
  const about = JSON.stringify([query, clientName, publishedBy]);
  return { purpose: 'consent', sessionId: session.id, about };
}

/** The whole request, so with the client, the address it returns to, its state and its code challenge. */
const chosen = (query: string, access: Access) => JSON.stringify([query, access]);

export async function showConsent(
  { authorisation, challenges, now }: ConnectPorts,
  session: Session,
  query: string,
): Promise<
  { ok: true; consent: Shown; redirectOrigin: string } | { ok: false; redirectTo: string | null }
> {
  const read = await authorisation.readRequest(query);
  if (!read.ok) return read;
  const { request } = read;
  const { clientName, publishedBy, redirect, wantsToWrite } = request;
  return {
    ok: true,
    consent: {
      kind: 'ask',
      clientName,
      publishedBy,
      redirectHost: redirect.host,
      isLocal: redirect.isLocal,
      wantsToWrite,
      token: await challenges.issue(
        shown(session, query, request),
        new Date(now().getTime() + PAGE_LIFE_MS),
      ),
    },
    redirectOrigin: redirect.origin,
  };
}

/** Asks for the owner's passkey. The answer is good for this request and this choice only. */
export function askToConnect(
  ports: ConnectPorts,
  session: Session,
  { query, access }: { query: string; access: Access },
): Promise<object> {
  return askOwnerToConfirm(ports, session, 'connect_app', chosen(query, access));
}

async function readAnswered(
  { authorisation, challenges, now }: ConnectPorts,
  session: Session,
  { query, token }: { query: string; token: string },
): Promise<AuthorisationRequest | Refusal> {
  const read = await authorisation.readRequest(query);
  if (!read.ok) return 'app_refused';
  const expiresAt = await challenges.expiryOf(token, shown(session, query, read.request));
  return expiresAt && expiresAt > now() ? read.request : 'consent_expired';
}

/**
 * Lets an app in. The passkey is asked for however recently the owner signed in,
 * because the connection outlives the session: with a borrowed session alone,
 * someone could otherwise let themselves in for good.
 */
export async function connectApp(
  ports: ConnectPorts,
  session: Session,
  answer: { query: string; token: string; access: Access; proof: PasskeyProof },
): Promise<Answered> {
  const request = await readAnswered(ports, session, answer);
  if (typeof request === 'string') return { ok: false, code: request };
  const { query, access, proof } = answer;
  if (access === 'write' && !request.wantsToWrite) return { ok: false, code: 'app_refused' };
  if (!(await isConfirmedByOwner(ports, session, 'connect_app', proof, chosen(query, access))))
    return { ok: false, code: 'passkey_refused' };

  const now = ports.now();
  const id = ports.newId();
  const scopes = scopesOf[access];
  const isAdded = await ports.apps.add(
    {
      id,
      clientId: request.clientId,
      clientName: request.clientName,
      redirectHost: request.redirect.host,
      scopes,
      refreshTokenHash: null,
      refreshTokenKey: null,
      connectedAt: null,
      lastUsedAt: null,
      expiresAt: new Date(now.getTime() + COLLECT_WITHIN_MS),
      createdAt: now,
    },
    { sessionId: session.id, now },
  );
  if (!isAdded) return { ok: false, code: 'not_signed_in' };
  return { ok: true, redirectTo: await request.grant(id, scopes) };
}

export async function declineApp(
  ports: ConnectPorts,
  session: Session,
  answer: { query: string; token: string },
): Promise<Answered> {
  const request = await readAnswered(ports, session, answer);
  return typeof request === 'string'
    ? { ok: false, code: request }
    : { ok: true, redirectTo: request.decline() };
}

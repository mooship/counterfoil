import { todayIn } from '#domain/day.ts';
import type { ExportKind } from '#domain/library-export.ts';
import type { PasskeyProof } from '#domain/passkey.ts';
import type { ChallengeReason } from '../ports/challenges.ts';
import type { Session } from '../ports/sign-in-store.ts';
import { readTimeZone, type TimeZonePorts } from '../preferences.ts';
import { askOwnerToConfirm, confirmingPasskey } from '../sign-in/confirm-owner.ts';
import type { SignInPorts } from '../sign-in/ports.ts';
import { exportFiles } from './files.ts';

/** Enough for a large library on a slow connection, begun again a few times. */
const TICKET_LIFE_MS = 10 * 60 * 1000;

const ticketReason = ({ id }: Session, kind: ExportKind, passkeyId: string): ChallengeReason => ({
  purpose: 'export_parts',
  sessionId: id,
  about: JSON.stringify([kind, passkeyId]),
});

export const askToExport = (
  ports: SignInPorts,
  session: Session,
  kind: ExportKind,
): Promise<object> => askOwnerToConfirm(ports, session, 'export', kind);

/**
 * Undefined unless `proof` is a fresh check. A library can be too large for one answer, and a
 * check is good for one request, so it is exchanged for a ticket that opens the parts of this
 * one kind of file, in this session, while the passkey exists and for a short time. It is signed
 * and not stored, and begins with the ID of the passkey.
 */
export async function startExport(
  ports: SignInPorts & TimeZonePorts,
  session: Session,
  { kind, proof }: { kind: ExportKind; proof: PasskeyProof },
): Promise<{ ticket: string; fileName: string } | undefined> {
  const passkey = await confirmingPasskey(ports, session, 'export', proof, kind);
  if (!passkey) return undefined;
  const now = ports.now();
  const { name, extension } = exportFiles[kind];
  const today = todayIn(await readTimeZone(ports), now);
  const signed = await ports.challenges.issue(
    ticketReason(session, kind, passkey.id),
    new Date(now.getTime() + TICKET_LIFE_MS),
  );
  return {
    ticket: `${passkey.id}.${signed}`,
    fileName: `counterfoil-${name}-${today}.${extension}`,
  };
}

export async function isTicketGood(
  { challenges, store, now }: SignInPorts,
  session: Session,
  { kind, ticket }: { kind: ExportKind; ticket: string },
): Promise<boolean> {
  const end = ticket.lastIndexOf('.');
  const passkeyId = ticket.slice(0, Math.max(end, 0));
  const reason = ticketReason(session, kind, passkeyId);
  const expiresAt = await challenges.expiryOf(ticket.slice(end + 1), reason);
  if (!expiresAt || expiresAt <= now()) return false;
  // Removing a passkey ends what it opened, as it ends its sessions.
  return (await store.listPasskeys()).some(({ id }) => id === passkeyId);
}

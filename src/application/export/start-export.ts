import { todayIn } from '#domain/day.ts';
import type { ExportKind } from '#domain/library-export.ts';
import type { PasskeyProof } from '#domain/passkey.ts';
import type { ChallengeReason } from '../ports/challenges.ts';
import type { Session } from '../ports/sign-in-store.ts';
import { readTimeZone, type TimeZonePorts } from '../preferences.ts';
import { askOwnerToConfirm, isConfirmedByOwner } from '../sign-in/confirm-owner.ts';
import type { SignInPorts } from '../sign-in/ports.ts';
import { exportFiles } from './files.ts';

/** Enough for a large library on a slow connection, begun again a few times. */
const TICKET_LIFE_MS = 10 * 60 * 1000;

const ticketReason = ({ id }: Session, kind: ExportKind): ChallengeReason => ({
  purpose: 'export_parts',
  sessionId: id,
  about: kind,
});

export const askToExport = (
  ports: SignInPorts,
  session: Session,
  kind: ExportKind,
): Promise<object> => askOwnerToConfirm(ports, session, 'export', kind);

/**
 * Undefined unless `proof` is a fresh check. A library can be too large for one answer, and a
 * check is good for one request, so it is exchanged for a ticket that opens the parts of this
 * one kind of file, in this session and for a short time. It is signed and not stored.
 */
export async function startExport(
  ports: SignInPorts & TimeZonePorts,
  session: Session,
  { kind, proof }: { kind: ExportKind; proof: PasskeyProof },
): Promise<{ ticket: string; fileName: string } | undefined> {
  if (!(await isConfirmedByOwner(ports, session, 'export', proof, kind))) return undefined;
  const now = ports.now();
  const { name, extension } = exportFiles[kind];
  const today = todayIn(await readTimeZone(ports), now);
  return {
    ticket: await ports.challenges.issue(
      ticketReason(session, kind),
      new Date(now.getTime() + TICKET_LIFE_MS),
    ),
    fileName: `counterfoil-${name}-${today}.${extension}`,
  };
}

export async function isTicketGood(
  { challenges, now }: SignInPorts,
  session: Session,
  { kind, ticket }: { kind: ExportKind; ticket: string },
): Promise<boolean> {
  const expiresAt = await challenges.expiryOf(ticket, ticketReason(session, kind));
  return expiresAt !== undefined && expiresAt > now();
}

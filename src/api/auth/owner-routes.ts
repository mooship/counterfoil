import { Hono } from 'hono';
import { z } from 'zod';
import { addPasskey, startAddingPasskey } from '#application/sign-in/add-passkey.ts';
import { askOwnerToConfirm } from '#application/sign-in/confirm-owner.ts';
import { deletePasskey } from '#application/sign-in/delete-passkey.ts';
import type { SignInPorts } from '#application/sign-in/ports.ts';
import { newPasskeySchema, passkeyNameSchema, passkeyProofSchema } from '#domain/passkey.ts';
import { type ApiEnvironment, failure } from '../failure.ts';
import { readJsonBody } from '../json-body.ts';
import type { SessionCookie } from './session-cookie.ts';

const confirmedSchema = z.object({ proof: passkeyProofSchema });
/** Which passkey the owner is about to delete. The check is good for no other. */
const toDeleteSchema = z.strictObject({ id: z.string().min(1) });
const addPasskeySchema = z.object({ name: passkeyNameSchema, answer: newPasskeySchema });

/** The owner's own passkeys and sessions. Every route needs a session, which `requireSession` sees to. */
export function ownerRoutes(ports: SignInPorts, cookie: SessionCookie) {
  const { store, now } = ports;
  return new Hono<ApiEnvironment>()
    .get('/passkeys', async (context) => {
      const passkeys = await store.listPasskeys();
      return context.json({
        passkeys: passkeys.map(({ id, name, createdAt, lastUsedAt }) => ({
          id,
          name,
          createdAt,
          lastUsedAt,
        })),
      });
    })
    .post('/passkeys/addition-options', async (context) =>
      context.json({ options: await askOwnerToConfirm(ports, context.var.session, 'add_passkey') }),
    )
    .post('/passkeys/options', async (context) => {
      const body = await readJsonBody(context, confirmedSchema);
      if (!body) return failure(context, 'invalid_input');
      const options = await startAddingPasskey(ports, context.var.session, body.proof);
      return options ? context.json({ options }) : failure(context, 'passkey_refused');
    })
    .post('/passkeys', async (context) => {
      const body = await readJsonBody(context, addPasskeySchema);
      if (!body) return failure(context, 'invalid_input');
      const isAdded = await addPasskey(ports, context.var.session, body);
      return isAdded ? context.body(null, 204) : failure(context, 'passkey_refused');
    })
    .post('/passkeys/deletion-options', async (context) => {
      const body = await readJsonBody(context, toDeleteSchema);
      if (!body) return failure(context, 'invalid_input');
      return context.json({
        options: await askOwnerToConfirm(ports, context.var.session, 'delete_passkey', body.id),
      });
    })
    .delete('/passkeys/:id', async (context) => {
      const body = await readJsonBody(context, confirmedSchema);
      if (!body) return failure(context, 'invalid_input');
      const request = { id: context.req.param('id'), proof: body.proof };
      const outcome = await deletePasskey(ports, context.var.session, request);
      return outcome === 'deleted' ? context.body(null, 204) : failure(context, outcome);
    })
    .get('/sessions', async (context) => {
      const sessions = await store.listSessions(now());
      return context.json({
        sessions: sessions.map(({ id, passkeyId, createdAt, updatedAt, expiresAt }) => ({
          id,
          passkeyId,
          createdAt,
          /** To within a day, because a session is not written to on every request. */
          lastUsedAt: updatedAt,
          expiresAt,
          isCurrent: id === context.var.session.id,
        })),
      });
    })
    .post('/sign-out', async (context) => {
      await store.deleteSession(context.var.session.id, {
        sessionId: context.var.session.id,
        now: now(),
      });
      cookie.clear(context);
      return context.body(null, 204);
    })
    .delete('/sessions/:id', async (context) => {
      const isDeleted = await store.deleteSession(context.req.param('id'), {
        sessionId: context.var.session.id,
        now: now(),
      });
      return isDeleted ? context.body(null, 204) : failure(context, 'not_found');
    });
}

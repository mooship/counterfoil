import { Hono } from 'hono';
import { z } from 'zod';
import { askToDeleteEverything, deleteEverything } from '#application/delete-everything.ts';
import type { LibraryDeletion } from '#application/ports/library-deletion.ts';
import type { SignInPorts } from '#application/sign-in/ports.ts';
import { passkeyProofSchema } from '#domain/passkey.ts';
import type { SessionCookie } from '../auth/session-cookie.ts';
import { type ApiEnvironment, failure } from '../failure.ts';
import { readJsonBody } from '../json-body.ts';

const confirmedSchema = z.strictObject({ proof: passkeyProofSchema });

/**
 * "Delete everything". Both routes need a session, which `requireSession` sees to, and the
 * second a passkey check made for it. There is no tool for it, so no app can ask for it.
 */
export function deletionRoutes(
  ports: SignInPorts & { deletion: LibraryDeletion },
  cookie: SessionCookie,
) {
  return new Hono<ApiEnvironment>()
    .post('/delete-everything/options', async (context) =>
      context.json({ options: await askToDeleteEverything(ports, context.var.session) }),
    )
    .post('/delete-everything', async (context) => {
      const body = await readJsonBody(context, confirmedSchema);
      if (!body) return failure(context, 'invalid_input');
      const outcome = await deleteEverything(ports, context.var.session, body.proof);
      if (outcome !== 'deleted') return failure(context, outcome);
      cookie.clear(context);
      // What the browser cached by itself. Not its storage, which would remove the service worker.
      context.header('Clear-Site-Data', '"cache"');
      return context.body(null, 204);
    });
}

import { Hono } from 'hono';
import { z } from 'zod';
import type { SignInPorts } from '#application/sign-in/ports.ts';
import { signIn, startSignIn } from '#application/sign-in/session.ts';
import { finishSetup, startSetup } from '#application/sign-in/set-up.ts';
import { newPasskeySchema, passkeyNameSchema, passkeyProofSchema } from '#domain/passkey.ts';
import { type ApiEnvironment, failure } from '../failure.ts';
import { readJsonBody } from '../json-body.ts';
import { readSession } from './guards.ts';
import type { SessionCookie } from './session-cookie.ts';

/** With the name, so that a bad one is refused before the device has made a passkey. */
const startSetupSchema = z.object({
  token: z.string().min(1).max(1000),
  name: passkeyNameSchema,
});
const finishSetupSchema = startSetupSchema.extend({ answer: newPasskeySchema });
const signInSchema = z.object({ proof: passkeyProofSchema });

/** The only routes under /api that work before signing in. */
export function publicAuthRoutes(ports: SignInPorts, cookie: SessionCookie) {
  return (
    new Hono<ApiEnvironment>()
      // Whether whoever asks is signed in. Not a refusal when not, which a browser writes to its
      // console, and no one has yet done anything wrong.
      .get('/session', async (context) =>
        (await readSession(context, ports, cookie)) ? context.json({}) : context.body(null, 204),
      )
      .post('/setup/options', async (context) => {
        const body = await readJsonBody(context, startSetupSchema);
        if (!body) return failure(context, 'invalid_input');
        const options = await startSetup(ports, body.token);
        return options ? context.json({ options }) : failure(context, 'setup_refused');
      })
      .post('/setup', async (context) => {
        const body = await readJsonBody(context, finishSetupSchema);
        if (!body) return failure(context, 'invalid_input');
        const isDone = await finishSetup(ports, body);
        return isDone ? context.body(null, 204) : failure(context, 'setup_refused');
      })
      .post('/sign-in/options', async (context) =>
        context.json({ options: await startSignIn(ports) }),
      )
      .post('/sign-in', async (context) => {
        const body = await readJsonBody(context, signInSchema);
        if (!body) return failure(context, 'invalid_input');
        const signedIn = await signIn(ports, body.proof, cookie.read(context));
        if (!signedIn) return failure(context, 'passkey_refused');
        cookie.write(context, signedIn.token, signedIn.expiresAt, ports.now());
        return context.body(null, 204);
      })
  );
}

import { Hono } from 'hono';
import { z } from 'zod';
import { askToConnect } from '#application/connected-apps/consent.ts';
import type { ConnectPorts } from '#application/connected-apps/ports.ts';
import { accessSchema } from '#domain/access.ts';
import { type ApiEnvironment, failure } from '../failure.ts';
import { readJsonBody } from '../json-body.ts';

const choiceSchema = z.object({ query: z.string().max(8000), access: accessSchema });

/** The apps that the owner has let in. Every route needs a session, which `requireSession` sees to. */
export function connectedAppRoutes(ports: ConnectPorts) {
  const { apps, now } = ports;
  return new Hono<ApiEnvironment>()
    .get('/', async (context) => {
      const connected = await apps.list(now());
      return context.json({
        connectedApps: connected.map(
          ({ id, clientName, redirectHost, scopes, createdAt, lastUsedAt, expiresAt }) => ({
            id,
            clientName,
            redirectHost,
            scopes,
            createdAt,
            lastUsedAt,
            expiresAt,
          }),
        ),
      });
    })
    .post('/connection-options', async (context) => {
      const body = await readJsonBody(context, choiceSchema);
      if (!body) return failure(context, 'invalid_input');
      return context.json({ options: await askToConnect(ports, context.var.session, body) });
    })
    .delete('/:id', async (context) =>
      (await apps.remove(context.req.param('id')))
        ? context.body(null, 204)
        : failure(context, 'not_found'),
    )
    .delete('/', async (context) => {
      await apps.removeAll();
      return context.body(null, 204);
    });
}

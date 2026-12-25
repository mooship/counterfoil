import { Hono } from 'hono';
import { z } from 'zod';
import { askToConnect } from '#application/connected-apps/consent.ts';
import type { ConnectPorts } from '#application/connected-apps/ports.ts';
import { accessSchema } from '#domain/access.ts';
import { type ApiEnvironment, failure } from '../failure.ts';
import { readJsonBody } from '../json-body.ts';
import { requestQuerySchema } from './query.ts';

const choiceSchema = z.object({ query: requestQuerySchema, access: accessSchema });

/** The apps that the owner has let in. Every route needs a session, which `requireSession` sees to. */
export function connectedAppRoutes(ports: ConnectPorts) {
  const { apps, now } = ports;
  return new Hono<ApiEnvironment>()
    .get('/connected-apps', async (context) => {
      const connected = await apps.list(now());
      return context.json({
        connectedApps: connected.map(
          ({ id, clientName, redirectHost, scopes, connectedAt, lastUsedAt, expiresAt }) => ({
            id,
            clientName,
            redirectHost,
            scopes,
            connectedAt,
            lastUsedAt,
            expiresAt,
          }),
        ),
      });
    })
    .post('/connected-apps/connection-options', async (context) => {
      const body = await readJsonBody(context, choiceSchema);
      if (!body) return failure(context, 'invalid_input');
      return context.json({ options: await askToConnect(ports, context.var.session, body) });
    })
    .delete('/connected-apps/:id', async (context) =>
      (await apps.remove(context.req.param('id')))
        ? context.body(null, 204)
        : failure(context, 'not_found'),
    );
}

import type { CallingApp } from '#application/ports/connected-apps.ts';

/**
 * Where the MCP server's tools go. The request has a good token by the time it is
 * here, and `app` says whose. Each tool checks for itself that `app.scopes` holds
 * the scope it needs. Until there are tools, this says only what the token allows.
 */
export async function answerMcp(_request: Request, app: CallingApp): Promise<Response> {
  return Response.json({ clientName: app.clientName, scopes: app.scopes });
}

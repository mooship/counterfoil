import { Hono } from 'hono';
import { z } from 'zod';
import type { ExportPorts } from '#application/export/files.ts';
import { readExportPart } from '#application/export/read-part.ts';
import { askToExport, isTicketGood, startExport } from '#application/export/start-export.ts';
import type { TimeZonePorts } from '#application/preferences.ts';
import type { SignInPorts } from '#application/sign-in/ports.ts';
import { exportLists } from '#domain/export-file.ts';
import { exportKindSchema } from '#domain/library-export.ts';
import { passkeyProofSchema } from '#domain/passkey.ts';
import { type ApiEnvironment, failure } from '../failure.ts';
import { readJsonBody } from '../json-body.ts';

const kindSchema = z.strictObject({ kind: exportKindSchema });
const startSchema = kindSchema.extend({ proof: passkeyProofSchema });
const partSchema = kindSchema.extend({
  ticket: z.string().min(1).max(500),
  /** What the part before this one gave as `Next-Part`, and nothing for the first. */
  from: z
    .strictObject({
      mark: z.string().max(500),
      section: z.int().min(0).max(exportLists.length),
      after: z.string().max(100),
    })
    .optional(),
});

/**
 * The owner's own copy of the library. Every route needs a session, which `requireSession` sees
 * to, and nothing of the library comes without a passkey check made for it.
 */
export function exportRoutes(
  signIn: SignInPorts,
  library: Pick<ExportPorts, 'copy'> & TimeZonePorts,
) {
  const ports = { ...signIn, ...library };
  return new Hono<ApiEnvironment>()
    .post('/export/options', async (context) => {
      const body = await readJsonBody(context, kindSchema);
      if (!body) return failure(context, 'invalid_input');
      return context.json({ options: await askToExport(ports, context.var.session, body.kind) });
    })
    .post('/export', async (context) => {
      const body = await readJsonBody(context, startSchema);
      if (!body) return failure(context, 'invalid_input');
      const started = await startExport(ports, context.var.session, body);
      return started ? context.json(started) : failure(context, 'passkey_refused');
    })
    .post('/export/part', async (context) => {
      const body = await readJsonBody(context, partSchema);
      if (!body) return failure(context, 'invalid_input');
      if (!(await isTicketGood(ports, context.var.session, body))) {
        return failure(context, 'export_expired');
      }
      const part = await readExportPart(ports, body.kind, body.from);
      if (part === 'library_changed') return failure(context, part);
      // As it is, because putting it into JSON would take as long as making it did.
      return context.body(part.text, 200, {
        'Content-Type': 'text/plain; charset=utf-8',
        ...(part.next && { 'Next-Part': JSON.stringify(part.next) }),
      });
    });
}

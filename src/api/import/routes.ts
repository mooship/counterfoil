import { Hono } from 'hono';
import { addPart } from '#application/import/add-part.ts';
import { checkImport } from '#application/import/check-import.ts';
import { askToImport, finishImport } from '#application/import/finish-import.ts';
import { type ImportPorts, startImport } from '#application/import/start-import.ts';
import type { SignInPorts } from '#application/sign-in/ports.ts';
import { importIdSchema, importPartSchema, startImportSchema } from '#domain/library-import.ts';
import { passkeyProofSchema } from '#domain/passkey.ts';
import { type ApiEnvironment, failure } from '../failure.ts';
import { readJsonBody } from '../json-body.ts';

const finishSchema = importIdSchema.extend({ proof: passkeyProofSchema });

/**
 * The way back in for an exported library. Every route needs a session, which `requireSession`
 * sees to. That is enough to have a file checked, and only while the library is empty. For it to
 * become the library takes a passkey check, made for that very file.
 */
export function importRoutes(ports: SignInPorts & ImportPorts) {
  const { imports } = ports;
  return new Hono<ApiEnvironment>()
    .get('/import', async (context) =>
      context.json({
        isLibraryEmpty: await imports.isLibraryEmpty(),
        ...(await imports.find()),
      }),
    )
    .post('/import', async (context) => {
      const file = await readJsonBody(context, startImportSchema);
      if (!file) return failure(context, 'invalid_input');
      // As of when it was asked for, which is not kept if a deletion came after.
      const started = await startImport({ ...ports, now: () => context.var.begunAt }, file);
      return started.ok ? context.json({ id: started.id }) : failure(context, started.code);
    })
    .post('/import/part', async (context) => {
      // Only a file that was cut off or edited has records that break the rules they were made by.
      const part = await readJsonBody(context, importPartSchema);
      if (!part) return failure(context, 'import_damaged');
      const refusal = await addPart(ports, part);
      return refusal ? failure(context, refusal) : context.body(null, 204);
    })
    .post('/import/check', async (context) => {
      const body = await readJsonBody(context, importIdSchema);
      if (!body) return failure(context, 'invalid_input');
      const checked = await checkImport(ports, body.id);
      return checked.ok ? context.json(checked.summary) : failure(context, checked.code);
    })
    .post('/import/options', async (context) => {
      const body = await readJsonBody(context, importIdSchema);
      if (!body) return failure(context, 'invalid_input');
      return context.json({ options: await askToImport(ports, context.var.session, body.id) });
    })
    .post('/import/finish', async (context) => {
      const body = await readJsonBody(context, finishSchema);
      if (!body) return failure(context, 'invalid_input');
      const refusal = await finishImport(ports, context.var.session, body);
      return refusal ? failure(context, refusal) : context.body(null, 204);
    })
    .delete('/import', async (context) => {
      const body = await readJsonBody(context, importIdSchema);
      if (!body) return failure(context, 'invalid_input');
      await imports.forget(body.id);
      return context.body(null, 204);
    });
}

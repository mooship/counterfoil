import type { Context } from 'hono';
import type { z } from 'zod';

/**
 * Reads a JSON body. Fields the schema does not name are refused and not
 * dropped, so that a client never believes something was saved when it was not.
 */
export async function readJsonBody<Shape extends z.ZodRawShape>(
  context: Context,
  schema: z.ZodObject<Shape>,
): Promise<z.ZodSafeParseResult<z.output<z.ZodObject<Shape, z.core.$strict>>>> {
  const isJson = /^application\/json\s*(;|$)/i.test(context.req.header('Content-Type') ?? '');
  // Undefined matches no object. Other content types could come from a plain HTML form.
  const body: unknown = isJson ? await context.req.json().catch(() => undefined) : undefined;
  return schema.strict().safeParse(body);
}

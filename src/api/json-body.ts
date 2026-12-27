import type { Context } from 'hono';
import type { z } from 'zod';
import { losesFields } from '#domain/loses-fields.ts';

/**
 * Reads a JSON body, or returns undefined if it is not valid. Fields the schema
 * does not name are refused and not dropped, so that a client never believes
 * something was saved when it was not.
 */
export async function readJsonBody<Output>(
  context: Context,
  schema: z.ZodType<Output>,
): Promise<Output | undefined> {
  // Other content types could come from a plain HTML form on another site.
  if (!/^application\/json\s*(;|$)/i.test(context.req.header('Content-Type') ?? ''))
    return undefined;
  const body: unknown = await context.req.json().catch(() => undefined);
  const { success, data } = schema.safeParse(body);
  return success && !losesFields(body, data) ? data : undefined;
}

import type { Context } from 'hono';
import type { z } from 'zod';

/** Whether reading `body` with a schema lost a field at any depth. */
function losesFields(body: unknown, read: unknown): boolean {
  if (typeof body !== 'object' || body === null) return false;
  if (typeof read !== 'object' || read === null) return true;
  // A list of names has no fields, and gets shorter when the same name is in it twice.
  if (Array.isArray(body) && !body.some((item) => typeof item === 'object')) return false;
  return Object.entries(body).some(
    ([name, value]) => !Object.hasOwn(read, name) || losesFields(value, Reflect.get(read, name)),
  );
}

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

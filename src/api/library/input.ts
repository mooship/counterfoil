import type { Context, MiddlewareHandler } from 'hono';
import type { z } from 'zod';
import { idempotencyKeySchema } from '#domain/idempotency-key.ts';
import { type ApiEnvironment, failure } from '../failure.ts';
import { readJsonBody } from '../json-body.ts';

/*
 * What a route takes, read before it runs. The types say what a client must send,
 * which is where those of the API client come from.
 */

/** A JSON body, and nothing in the address beside it. */
export function body<Schema extends z.ZodType<object>>(
  schema: Schema,
): MiddlewareHandler<
  ApiEnvironment,
  string,
  { in: { json: z.input<Schema> }; out: { json: z.output<Schema> } }
> {
  return async (context, next) => {
    const read = await readJsonBody(context, schema);
    if (!read || hasQuery(context)) return failure(context, 'invalid_input');
    context.req.addValidatedData('json', read);
    return next();
  };
}

/** The query of an address. Nothing private belongs in one, as addresses are kept in many places. */
export function query<Schema extends z.ZodType<object>>(
  schema: Schema,
): MiddlewareHandler<
  ApiEnvironment,
  string,
  { in: { query: z.input<Schema> }; out: { query: z.output<Schema> } }
> {
  return async (context, next) => {
    // A name given twice stays a list, which no schema here takes.
    const sent = Object.entries(context.req.queries()).map(([name, values = []]) => [
      name,
      values.length === 1 ? values[0] : values,
    ]);
    const { success, data } = schema.safeParse(Object.fromEntries(sent));
    if (!success) return failure(context, 'invalid_input');
    context.req.addValidatedData('query', data);
    return next();
  };
}

const hasQuery = (context: Context) => Object.keys(context.req.queries()).length > 0;

/** For a route that needs nothing but its path, so that no field is passed over in silence. */
export const noQuery: MiddlewareHandler<ApiEnvironment> = async (context, next) =>
  hasQuery(context) ? failure(context, 'invalid_input') : next();

const KEY = 'Idempotency-Key';

/**
 * The key of a write, with which it can be sent again and is done once. It is required,
 * so that no screen can forget it and log a viewing twice when an answer is lost.
 */
export const requestKey: MiddlewareHandler<
  ApiEnvironment,
  string,
  { in: { header: { [KEY]: string } }; out: { header: { key: string } } }
> = async (context, next) => {
  const { success, data } = idempotencyKeySchema.safeParse(context.req.header(KEY));
  if (!success) return failure(context, 'invalid_input');
  context.req.addValidatedData('header', { key: data });
  return next();
};

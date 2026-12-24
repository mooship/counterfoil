import { ZodError } from 'zod';
import { WriteMistake } from '#application/writes.ts';

/** The parts of a database error that come from the schema and never from a value. */
const safeDetail =
  /SQLITE_[A-Z_]+|(?:UNIQUE|FOREIGN KEY|NOT NULL|CHECK) constraint failed(?:: [a-z_]+(?:\.[a-z_]+)?)?/g;

function detailsIn(error: unknown): string[] {
  if (!(error instanceof Error)) return [];
  return [...(error.message.match(safeDetail) ?? []), ...detailsIn(error.cause)];
}

/** An error of our own, whose message holds no values. */
export class SafeError extends Error {}

/**
 * Drizzle puts the bound values in the message of an error, and those are what the
 * owner wrote or searched for. Errors are logged, so each is replaced by one that says
 * what failed and nothing else. Zod's errors, and our own about writes, hold no values.
 */
export function withSafeErrors<Port extends object>(port: Port): Port {
  return Object.fromEntries(
    Object.entries(port).map(([name, method]) => [
      name,
      async (...values: unknown[]) => {
        try {
          return await method(...values);
        } catch (error) {
          if ([ZodError, WriteMistake, SafeError].some((safe) => error instanceof safe))
            throw error;
          const details = [...new Set(detailsIn(error))].join(', ');
          throw new Error(`The database failed in ${name}: ${details || 'no known reason'}`);
        }
      },
    ]),
  ) as Port;
}

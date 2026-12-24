import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';

type Ran = { sql: string; values: unknown[] };

/**
 * A database that notes every statement as it runs, counting each one in a batch
 * as D1 does. `beforeBatch` runs once, just before the next batch is sent.
 */
export function watch(d1: D1Database) {
  const ran: Ran[] = [];
  const originals = new WeakMap<object, { statement: D1PreparedStatement; note: () => void }>();
  let beforeBatch: (() => Promise<void>) | undefined;
  let failure: Error | undefined;

  const wrap = (statement: D1PreparedStatement, sql: string, values: unknown[]) => {
    const note = () => {
      ran.push({ sql, values });
    };
    const noting =
      <Result>(run: () => Promise<Result>) =>
      () => {
        note();
        return failure ? Promise.reject(failure) : run();
      };
    const wrapped = {
      bind: (...bound: unknown[]) => wrap(statement.bind(...bound), sql, bound),
      run: noting(() => statement.run()),
      all: noting(() => statement.all()),
      raw: noting(() => statement.raw()),
    };
    originals.set(wrapped, { statement, note });
    return wrapped as unknown as D1PreparedStatement;
  };

  const watched = {
    prepare: (sql: string) => wrap(d1.prepare(sql), sql, []),
    async batch(statements: D1PreparedStatement[]) {
      const interrupt = beforeBatch;
      beforeBatch = undefined;
      await interrupt?.();
      const known = statements.map((statement) => {
        const original = originals.get(statement);
        if (!original) throw new Error('This statement came from another database');
        return original;
      });
      for (const { note } of known) note();
      if (failure) throw failure;
      return d1.batch(known.map(({ statement }) => statement));
    },
  } as unknown as D1Database;

  return {
    d1: watched,
    ran,
    /** Every statement from now on fails, until this is undone with `undefined`. */
    failWith(error: Error | undefined) {
      failure = error;
    },
    interruptNextBatch(interrupt: () => Promise<void>) {
      beforeBatch = interrupt;
    },
  };
}

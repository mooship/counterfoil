import type { DatabaseProbe } from '#application/ports/health.ts';

export function createD1DatabaseProbe(d1: D1Database): DatabaseProbe {
  return {
    async ping() {
      // A constant, so that asking once a minute reads no row of anyone's.
      await d1.prepare('SELECT 1').run();
    },
  };
}

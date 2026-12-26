import { Miniflare } from 'miniflare';
import { expect, test } from 'vitest';

// An experiment for #96, which is not to be merged as it is.
const sizes = [1, 64, 232, 600, 2000];
const ways = ['unread', 'cancelled', 'read'] as const;

test('closing a server, whatever is unread', { timeout: 280_000 }, async () => {
  const stalls: string[] = [];
  for (const way of ways) {
    for (const kb of sizes) {
      for (let round = 0; round < 12; round += 1) {
        const runtime = new Miniflare({
          cf: false,
          enableDevRegistry: false,
          workers: [
            {
              config: {
                name: 'example',
                compatibilityDate: '2026-12-01',
                manifest: {
                  mainModule: 'a.js',
                  modules: {
                    'a.js': {
                      type: 'esm',
                      contents: `export default { fetch: () => new Response(new Uint8Array(${kb} * 1024)) }`,
                    },
                  },
                },
              },
            },
          ],
        });
        const root = await runtime.ready;
        const kept = [];
        for (let request = 0; request < 3; request += 1) {
          const response = await runtime.dispatchFetch(root);
          if (way === 'read') await response.arrayBuffer();
          if (way === 'cancelled') await response.body?.cancel();
          kept.push(response);
        }
        const before = performance.now();
        const outcome = await Promise.race([
          runtime.dispose().then(() => 'closed'),
          new Promise((done) => setTimeout(done, 3000, 'stalled')),
        ]);
        if (outcome === 'stalled') {
          stalls.push(`${way} ${kb} KB round ${round}: ${process.getActiveResourcesInfo()}`);
          break;
        }
        const took = Math.round(performance.now() - before);
        if (took > 500) stalls.push(`${way} ${kb} KB round ${round}: slow, ${took} ms`);
        expect(kept).toHaveLength(3);
      }
    }
  }
  // Always fails, so that the log shows what was found.
  expect(stalls).toBe('the experiment has run');
});

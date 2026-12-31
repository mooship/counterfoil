import type { ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { playwright } from '@vitest/browser-playwright';
import type { Plugin } from 'vite';
import { defineConfig, mergeConfig } from 'vitest/config';
import { coverageExclusions, coverageFloors } from './coverage-policy.ts';
import viteConfig from './vite.config.ts';

/**
 * An image is asked for by the page itself, where no test can stand in for `fetch`. It is
 * left unanswered, so that it loads or fails only when a test says so. A browser holds few
 * connections to one server, so the oldest are let go.
 */
const unansweredImages: Plugin = {
  name: 'unanswered-images',
  configureServer(server) {
    const held: ServerResponse[] = [];
    server.middlewares.use('/api/image', (_request, response) => {
      held.push(response);
      if (held.length > 3) held.shift()?.destroy();
    });
  },
};

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      retry: 0,
      // GitHub's machines have four cores, and a worker here also keeps a browser, a database or a
      // build busy. With more workers, tests that take a second alone run out of time.
      ...(process.env['CI'] ? { maxWorkers: 2 } : {}),
      coverage: {
        provider: 'istanbul',
        include: ['src/**/*.{ts,tsx}', 'scripts/**/*.ts', '.claude/hooks/*.ts'],
        exclude: coverageExclusions,
        // One part of the tests cannot reach them. CI holds all parts together to them.
        ...(process.env['COVERAGE_OF_A_PART'] ? {} : { thresholds: coverageFloors }),
      },
      projects: [
        {
          extends: true,
          test: {
            name: 'node',
            include: ['{src,scripts,.claude/hooks}/**/*.test.ts'],
            exclude: ['src/client/**'],
            environment: 'node',
            // This package imports a module that only Workers have.
            server: { deps: { inline: ['@cloudflare/workers-oauth-provider'] } },
            alias: {
              'cloudflare:workers': fileURLToPath(
                new URL('scripts/connect/cloudflare-workers.ts', import.meta.url),
              ),
            },
          },
        },
        {
          extends: true,
          plugins: [unansweredImages],
          // Vite cannot see these before it runs, and would reload the tests when it finds them.
          optimizeDeps: {
            entries: ['src/client/**/*.{ts,tsx}'],
            include: ['@vanilla-extract/recipes/createRuntimeFn'],
          },
          test: {
            name: 'components',
            include: ['src/client/**/*.test.{ts,tsx}'],
            setupFiles: ['src/client/test-setup.ts'],
            browser: {
              enabled: true,
              headless: true,
              provider: playwright(),
              instances: [{ browser: 'chromium' }],
            },
          },
        },
      ],
    },
  }),
);

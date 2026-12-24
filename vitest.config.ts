import { fileURLToPath } from 'node:url';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig, mergeConfig } from 'vitest/config';
import { coverageExclusions, coverageFloors } from './coverage-policy.ts';
import viteConfig from './vite.config.ts';

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      retry: 0,
      coverage: {
        provider: 'istanbul',
        include: ['src/**/*.{ts,tsx}', 'scripts/**/*.ts', '.claude/hooks/*.ts'],
        exclude: coverageExclusions,
        thresholds: coverageFloors,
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
          // Vite cannot see these before it runs, and would reload the tests when it finds them.
          optimizeDeps: {
            // The compiled messages have declarations of their own, which the scan cannot read.
            entries: ['src/client/**/*.{ts,tsx}', '!src/client/paraglide/**'],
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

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
          },
        },
        {
          extends: true,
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

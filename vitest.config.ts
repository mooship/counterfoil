import { playwright } from '@vitest/browser-playwright';
import { defineConfig, mergeConfig } from 'vitest/config';
import { coverageFloors } from './coverage-floors.ts';
import viteConfig from './vite.config.ts';

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      retry: 0,
      coverage: {
        provider: 'istanbul',
        include: ['src/**/*.{ts,tsx}', 'scripts/**/*.ts'],
        // The only exclusions: entry points, which only wire things together, and test files.
        exclude: [
          'src/client/main.tsx',
          'scripts/commit-msg-hook.ts',
          '**/*.test.{ts,tsx}',
          '**/test-setup.ts',
        ],
        thresholds: coverageFloors,
      },
      projects: [
        {
          extends: true,
          test: {
            name: 'node',
            include: ['{src,scripts}/**/*.test.ts'],
            exclude: ['src/client/**'],
            environment: 'node',
          },
        },
        {
          extends: true,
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

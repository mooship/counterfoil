import { playwright } from '@vitest/browser-playwright';
import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      retry: 0,
      coverage: {
        provider: 'istanbul',
        include: ['src/**/*.{ts,tsx}', 'scripts/**/*.ts', '.claude/hooks/*.ts'],
        // The only exclusions: entry points, which only wire things together, and test files.
        exclude: [
          'src/client/main.tsx',
          'scripts/commit-msg-hook.ts',
          '.claude/hooks/check-command.ts',
          '**/*.test.{ts,tsx}',
          '**/test-setup.ts',
        ],
        thresholds: {
          lines: 85,
          branches: 85,
          'src/domain/**': { lines: 95, branches: 95 },
          'src/application/**': { lines: 95, branches: 95 },
        },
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

import type { PlaywrightTestConfig } from '@playwright/test';

/**
 * The pictures of /design (SPEC.md 8.5). Run by `pnpm visual`, in the pinned container only:
 * elsewhere the letters are drawn differently and every picture would differ.
 */
export default {
  testDir: './visual',
  testMatch: '**/*.test.ts',
  snapshotPathTemplate: '{testDir}/snapshots/{arg}{ext}',
  outputDir: './visual/results/failures',
  forbidOnly: true,
  retries: 0,
  // A picture that is missing is a failure, and not one to be written down.
  updateSnapshots: 'none',
  timeout: 120_000,
  reporter: [['list'], ['html', { open: 'never', outputFolder: './visual/results/report' }]],
  // No pixel may differ at all: a quiet line that changes colour is a change.
  expect: {
    timeout: 20_000,
    toHaveScreenshot: {
      threshold: 0,
      maxDiffPixels: 0,
      animations: 'disabled',
      caret: 'hide',
      scale: 'css',
    },
  },
  use: {
    baseURL: 'http://localhost:5199',
    // A phone, which the app is built for first. One pixel for each, to keep the files small.
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    locale: 'en-GB',
    timezoneId: 'UTC',
    serviceWorkers: 'block',
    launchOptions: {
      // Or what a processor can do would choose how a picture is drawn.
      args: [
        '--disable-skia-runtime-opts',
        '--font-render-hinting=none',
        '--disable-lcd-antialiasing',
      ],
    },
  },
  webServer: {
    command: 'pnpm exec vite --config vite.visual.config.ts --port 5199 --strictPort',
    url: 'http://localhost:5199/design',
    reuseExistingServer: false,
  },
} satisfies PlaywrightTestConfig;

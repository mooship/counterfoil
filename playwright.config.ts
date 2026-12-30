import type { PlaywrightTestConfig } from '@playwright/test';
import { devices } from './e2e/devices/test-setup.ts';

/** What needs a passkey of the browser's own, which only Chromium can be given. */
const PASSKEY = /passkey\.test\.ts$/;
const BUILD = /build\.setup\.test\.ts$/;

/** The journeys of SPEC.md 13.1, against the production build. */
export default {
  testDir: './e2e',
  testMatch: '**/*.test.ts',
  forbidOnly: true,
  retries: 0,
  fullyParallel: true,
  // Each test has a Worker and a browser of its own, and GitHub's machines have four cores.
  workers: process.env['CI'] ? 2 : 4,
  reporter: 'list',
  // Nothing is kept of a run, as what is in it is nobody's to read.
  preserveOutput: 'never',
  use: {
    trace: 'off',
    screenshot: 'off',
    video: 'off',
    // A worker's own requests would get past the interception that keeps a test off the network.
    serviceWorkers: 'block',
    // For what gets past that too: nothing answers here.
    proxy: { server: 'http://127.0.0.1:9', bypass: 'localhost,127.0.0.1' },
  },
  projects: [
    { name: 'build', testMatch: BUILD },
    {
      name: 'chromium',
      testIgnore: BUILD,
      dependencies: ['build'],
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'firefox',
      testIgnore: [BUILD, PASSKEY],
      dependencies: ['build'],
      use: { ...devices['Desktop Firefox'] },
    },
    {
      name: 'webkit',
      testIgnore: [BUILD, PASSKEY],
      dependencies: ['build'],
      use: { ...devices['iPhone 15'] },
    },
  ],
} satisfies PlaywrightTestConfig;

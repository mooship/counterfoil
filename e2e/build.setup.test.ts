import { test } from '@playwright/test';
import { prepare } from './test-setup.ts';

// biome-ignore lint/correctness/noEmptyPattern: Playwright reads what a test needs from here.
test('builds the app and migrates the template database', async ({}, info) => {
  info.setTimeout(120_000);
  await prepare();
});

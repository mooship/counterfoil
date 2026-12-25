import { chromium, type Page } from 'playwright';
import { expect, onTestFinished, test } from 'vitest';
import type { BuiltServer } from '../built-worker.ts';
import { openPage } from './browser.ts';

const ORIGIN = 'https://counterfoil.example';

test('leaving a page waits for the answers it still asked for, so that its server can close', async () => {
  const browser = await chromium.launch();
  onTestFinished(() => browser.close());
  const events: string[] = [];
  const asked = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const server = {
    fetch: async (path: string) => {
      if (path === '/') return new Response('An example');
      asked.resolve();
      await release.promise;
      events.push('answered');
      return new Response('late');
    },
  } as unknown as BuiltServer;
  const { page, leave } = await openPage(browser, server, ORIGIN);
  await page.goto(ORIGIN);
  await page.evaluate("void fetch('/slow').catch(() => {})");
  await asked.promise;

  const left = leave().then(() => events.push('left'));
  // Long enough for a browser that did not wait.
  await (await browser.newPage()).close();
  expect(events).toEqual([]);
  release.resolve();
  await left;

  expect(events).toEqual(['answered', 'left']);
  expect(page.isClosed()).toBe(true);
}, 30_000);

test('a page is left by itself when its test ends, before what started earlier', async () => {
  const browser = await chromium.launch();
  onTestFinished(() => browser.close());
  const server = { fetch: async () => new Response('An example') } as unknown as BuiltServer;
  let page: Page | undefined;
  onTestFinished(() => expect(page?.isClosed()).toBe(true));

  ({ page } = await openPage(browser, server, ORIGIN));

  expect(page.isClosed()).toBe(false);
}, 30_000);

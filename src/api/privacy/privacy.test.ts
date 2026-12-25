import { describe, expect, test } from 'vitest';
import type { ConnectPorts } from '#application/connected-apps/ports.ts';
import { createInMemoryCatalogue } from '#application/in-memory/catalogue.ts';
import { createInMemoryImages } from '#application/in-memory/images.ts';
import { createTestLibrary } from '#application/in-memory/use-cases.ts';
import { createApi } from '../api.ts';
import { securityHeaders } from '../security-headers.ts';

const SCRIPT_HOST = 'https://static.cloudflareinsights.com';
const strict = securityHeaders['Content-Security-Policy'];
const withAnalytics = strict.replace("script-src 'self'", `script-src 'self' ${SCRIPT_HOST}`);

const APP_PAGE =
  '<!doctype html><link rel="preload" href="/assets/font.woff2" as="font" crossorigin>' +
  '<link rel="stylesheet" href="/assets/index.css"><script src="/theme.js"></script>' +
  '<script type="module" src="/assets/index.js"></script><div id="root"></div>';

function exampleApi({
  webAnalytics = false,
  instanceName = 'Stubs',
  contactUrl = 'https://stubs.example/contact',
} = {}) {
  return createApi({
    instance: {
      instanceName,
      contactUrl,
      webAnalytics,
      publicOrigin: 'https://stubs.example',
      ports: {
        secrets: { hash: async (token: string) => token },
        store: { findSession: async () => null },
        now: () => new Date(0),
      } as unknown as ConnectPorts,
      library: {
        ...createTestLibrary().ports,
        seasons: createTestLibrary().seasons,
        catalogues: {
          wikidata: createInMemoryCatalogue([]),
          tvmaze: createInMemoryCatalogue([], { id: 'tvmaze' }),
        },
      },
      images: createInMemoryImages(),
      oauth: { answer: async () => new Response(null) },
      loadPage: async () => APP_PAGE,
      allowAttempt: async () => true,
      allowMcpRequest: async () => true,
    },
    log: () => {},
    now: () => 0,
    newRequestId: () => 'request-1',
  });
}

/** What a visitor reads, without the markup. */
async function textOf(api: ReturnType<typeof exampleApi>) {
  const html = await (await api.request('/privacy')).text();
  return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
}

describe.for([
  ['on', true, withAnalytics],
  ['off', false, strict],
] as const)('with analytics %s', ([, webAnalytics, pagePolicy]) => {
  test.for(['/', '/up-next', '/add', '/settings', '/titles/abc', '/privacy'])(
    '%s has the policy for pages',
    async (path) => {
      const response = await exampleApi({ webAnalytics }).request(path);

      expect(response.status).toBe(200);
      expect(response.headers.get('Content-Type')).toMatch(/^text\/html/);
      expect(response.headers.get('Content-Security-Policy')).toBe(pagePolicy);
      expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
    },
  );

  test.for([
    '/authorize',
    '/authorize?client_id=x',
    '/authorize/x',
    '/api/passkeys',
    '/api/auth/missing',
    '/api/missing',
    '/mcp',
    '/healthz',
    '/setup',
  ])('%s never allows the script', async (path) => {
    const response = await exampleApi({ webAnalytics }).request(path);

    expect(response.headers.get('Content-Security-Policy')).not.toContain('cloudflare');
  });
});

test('the privacy page needs no session, runs no script, and takes the look of the app', async () => {
  const response = await exampleApi().request('/privacy');
  const html = await response.text();

  expect(response.status).toBe(200);
  expect(html).toContain('<html lang="en-GB">');
  expect(html).toContain('<link rel="stylesheet" href="/assets/index.css">');
  expect(html).toContain('as="font"');
  expect(html).not.toContain('<script');
  expect(html).toContain('data-privacy');
});

test.for([true, false])('says what it must, with analytics %s', async (webAnalytics) => {
  const text = await textOf(exampleApi({ webAnalytics }));

  // Who runs it, and how to reach them.
  expect(text).toContain('Stubs is run by one person');
  expect(text).toContain('https://stubs.example/contact');
  // What is stored, where, and for how long.
  for (const words of ['reactions', 'passkey', 'Cloudflare', 'seven days', '30 days', '90 days'])
    expect(text).toContain(words);
  expect(text).toContain('record of every change');
  // Assistants, catalogues, logs, and leaving.
  expect(text).toContain('the company that provides the assistant');
  expect(text).toContain('under that company’s own terms');
  expect(text).toContain('Wikidata');
  expect(text).toContain('TVmaze');
  expect(text).toContain('one request in ten');
  expect(text).toContain('no button yet');
});

test('says that analytics is on, and what it does, only when it is', async () => {
  const on = await textOf(exampleApi({ webAnalytics: true }));
  const off = await textOf(exampleApi({ webAnalytics: false }));

  expect(on).toContain('Cloudflare Web Analytics is turned on');
  expect(on).toContain('no cookie');
  expect(off).toContain('Cloudflare Web Analytics is turned off');
  expect(off).not.toContain('is turned on');
});

test('escapes an odd name and address', async () => {
  const api = exampleApi({
    instanceName: `<img src=x onerror=alert(1)> & "Sam's" $&`,
    contactUrl: 'https://stubs.example/?a="><script>alert(1)</script>&b=$\'',
  });
  const html = await (await api.request('/privacy')).text();

  expect(html).not.toContain('<img');
  expect(html).not.toContain('<script');
  expect(html).toContain('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;Sam&#39;s&quot; $&amp;');
  expect(html).toContain('href="https://stubs.example/?a=%22%3E%3Cscript%3E');
});

test('shows a mail address as a person would write it', async () => {
  const api = exampleApi({ contactUrl: 'mailto:o%27brien+stubs@example.com?subject=Hello' });
  const html = await (await api.request('/privacy')).text();

  expect(html).toContain('href="mailto:o%27brien+stubs@example.com?subject=Hello"');
  expect(html).toContain('>o&#39;brien+stubs@example.com</a>');
});

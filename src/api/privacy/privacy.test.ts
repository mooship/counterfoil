import { describe, expect, test } from 'vitest';
import type { ConnectPorts } from '#application/connected-apps/ports.ts';
import { createInMemoryCatalogue } from '#application/in-memory/catalogue.ts';
import { createInMemoryImages } from '#application/in-memory/images.ts';
import { createInMemoryCopy } from '#application/in-memory/library-copy.ts';
import { createTestLibrary } from '#application/in-memory/use-cases.ts';
import { createApi } from '../api.ts';
import { securityHeaders } from '../security-headers.ts';
import type { SettingsPorts } from '../settings/routes.ts';
import { privacyWording } from './wording.ts';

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
      // The privacy page asks for none of these.
      settings: {} as SettingsPorts,
      copy: createInMemoryCopy().copy,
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
  test.for(['/privacy'])('%s has the policy for pages', async (path) => {
    const response = await exampleApi({ webAnalytics }).request(path);

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toMatch(/^text\/html/);
    expect(response.headers.get('Content-Security-Policy')).toBe(pagePolicy);
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
  });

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

test.for([
  ['Counterfoil', 'It is a free app that anyone can host for themselves.'],
  ['Stubs', 'It runs on Counterfoil, a free app.'],
] as const)('an instance named %s ends its introduction to suit', ([instanceName, ending]) => {
  const { intro } = privacyWording({ instanceName, webAnalytics: false });

  expect(intro).toEqual([
    `${instanceName} is one person’s private record of the films and series they watch. Only they, the owner, can sign in. ${ending}`,
  ]);
});

test('the privacy page needs no session, and takes the look and the chosen theme of the app', async () => {
  const response = await exampleApi().request('/privacy');
  const html = await response.text();

  expect(response.status).toBe(200);
  expect(html).toContain('<html lang="en-GB">');
  expect(html).toContain('<link rel="stylesheet" href="/assets/index.css">');
  expect(html).toContain('as="font"');
  expect(html.match(/<script[^>]*>/gi)).toEqual(['<script src="/theme.js">']);
  expect(html).toContain('data-privacy');
  expect(html.match(/<a href="\/">/g)).toHaveLength(2);
});

/** One phrase of each section, so that an emptied one is noticed. */
test.for([
  ['the start', 'Stubs is one person’s private record'],
  ['the way to the owner', 'https://stubs.example/contact'],
  ['visiting', 'You cannot sign up'],
  ['what is stored', 'a history of every change, with which app made it'],
  ['the browser', 'Signing in sets one cookie'],
  ['assistants', 'goes to the assistant’s company, under its terms'],
  ['what assistants may do', 'It can change it only if the owner allows that when connecting it.'],
  ['looking things up', 'asks Wikidata and TVmaze'],
  ['logs', 'Each request is logged'],
  ['counting visits', 'Cloudflare Web Analytics is'],
  ['how long', 'Cloudflare can restore deleted data'],
  ['backups', 'Weekly backups keep what was deleted for about 12 weeks.'],
  ['apps that changed something', 'The history keeps the name and ID of an app'],
  ['copies', 'The copy of the library also holds the history of changes'],
  [
    'what a copy leaves out',
    'Neither copy holds passkeys, sign-ins or anything that lets an app connect.',
  ],
  ['deleting', 'There is no button to delete everything yet.'],
])('says something of %s', async ([, words]) => {
  for (const webAnalytics of [true, false]) {
    expect(await textOf(exampleApi({ webAnalytics }))).toContain(words);
  }
});

/** The owner approved these words. If the app is to do otherwise, they are asked again. */
test('says what the browser keeps for use offline, and until when, in the approved words', () => {
  const { sections } = privacyWording({ instanceName: 'Stubs', webAnalytics: false });
  const browser = sections.find(({ heading }) => heading === 'In your browser');

  expect(browser?.paragraphs).toEqual([
    'Signing in sets one cookie, which keeps you signed in. If you choose a light or dark look, your browser remembers it. While an app is being connected, the browser also holds that request, until the tab is closed or you sign out.',
    "While the owner is signed in, the browser also keeps a copy of what was loaded from the library, which passkey and sign-in were used and when that sign-in ends, any changes not sent yet, and the ID numbers of recent changes, so that the app works without a connection. Signing out removes the cookie, the chosen look, that copy and those changes. If the browser does not remove them, the app says so. If a sign-in runs out or is ended from another device, they stay on this device until someone signs out or clears it there, or another library's copy replaces them. Until the app next reaches the server or, by the device's clock, that sign-in would have run out, 30 days after its last use and 90 at most, anyone who can unlock the device can open the app and read that copy.",
  ]);
});

test('says that analytics is on, and what it does, only when it is', async () => {
  const on = await textOf(exampleApi({ webAnalytics: true }));
  const off = await textOf(exampleApi({ webAnalytics: false }));

  expect(on).toContain('Cloudflare Web Analytics is on.');
  expect(on).toContain('no cookies');
  expect(off).toContain('Cloudflare Web Analytics is off.');
  expect(off).not.toContain('is on.');
});

test('escapes an odd name and address', async () => {
  const api = exampleApi({
    instanceName: `<img src=x onerror=alert(1)> & "Sam's" $&`,
    contactUrl: 'https://stubs.example/?a="><script>alert(1)</script>&b=$\'',
  });
  const html = await (await api.request('/privacy')).text();

  expect(html).not.toContain('<img');
  expect(html).not.toContain('<script>');
  expect(html).toContain('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;Sam&#39;s&quot; $&amp;');
  expect(html).toContain('href="https://stubs.example/?a=%22%3E%3Cscript%3E');
});

test('shows a mail address as a person would write it', async () => {
  const api = exampleApi({ contactUrl: 'mailto:o%27brien+stubs@example.com?subject=Hello' });
  const html = await (await api.request('/privacy')).text();

  expect(html).toContain('href="mailto:o%27brien+stubs@example.com?subject=Hello"');
  expect(html).toContain('>o&#39;brien+stubs@example.com</a>');
});

test('escapes a mail address that tries to end its own attribute', async () => {
  const api = exampleApi({ contactUrl: 'mailto:a"><img src=x>@b.c' });
  const html = await (await api.request('/privacy')).text();

  expect(html).not.toContain('<img');
  expect(html).toContain('href="mailto:a&quot;&gt;&lt;img src=x&gt;@b.c"');
  expect(html).toContain('>a&quot;&gt;&lt;img src=x&gt;@b.c</a>');
});

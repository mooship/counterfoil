import { expect, test } from 'vitest';
import { readConfiguration } from './configuration.ts';

const valid = {
  INSTANCE_NAME: 'Stubs',
  PUBLIC_ORIGIN: 'https://stubs.example',
  CONTACT_URL: 'https://stubs.example/contact',
  WEB_ANALYTICS: 'off',
  SETUP_TOKEN: 'an+invented+setup+token+for+the+tests+00001=',
};

test('reads a valid configuration', () => {
  expect(readConfiguration(valid)).toEqual({
    ok: true,
    configuration: {
      instanceName: 'Stubs',
      publicOrigin: 'https://stubs.example',
      contactUrl: 'https://stubs.example/contact',
      setupToken: 'an+invented+setup+token+for+the+tests+00001=',
      timeZone: 'UTC',
      redirectUris: [],
      sourceUrl: 'https://github.com/mooship/counterfoil',
    },
  });
});

test.for(['http://localhost:5173', 'https://localhost'])(
  'accepts the local origin %s',
  (origin) => {
    expect(readConfiguration({ ...valid, PUBLIC_ORIGIN: origin }).ok).toBe(true);
  },
);

test.for(Object.keys(valid))('names %s when it is missing', (name) => {
  expect(readConfiguration({ ...valid, [name]: undefined })).toEqual({
    ok: false,
    invalidNames: [name],
  });
});

test.for([
  ['INSTANCE_NAME', '   '],
  ['INSTANCE_NAME', 'x'.repeat(61)],
  ['PUBLIC_ORIGIN', 'stubs.example'],
  ['PUBLIC_ORIGIN', 'http://stubs.example'],
  ['PUBLIC_ORIGIN', 'https://stubs.example/'],
  ['PUBLIC_ORIGIN', 'https://stubs.example/app'],
  ['PUBLIC_ORIGIN', 'ftp://stubs.example'],
  ['CONTACT_URL', 'someone'],
  ['CONTACT_URL', 'javascript:alert(1)'],
  ['CONTACT_URL', 'mailto:'],
  ['CONTACT_URL', 'mailto:?subject=Hello'],
  ['WEB_ANALYTICS', 'yes'],
  ['SETUP_TOKEN', 'too-short'],
  // Long enough, but words that someone chose.
  ['SETUP_TOKEN', 'correct horse battery staple and a few more words'],
  ['TIME_ZONE', 'Middle/Earth'],
  ['EXTRA_REDIRECT_URIS', 'http://app.example/callback'],
  ['EXTRA_REDIRECT_URIS', 'https://*.app.example/callback'],
  ['EXTRA_REDIRECT_URIS', 'https://app.example/callback#part'],
  ['EXTRA_REDIRECT_URIS', 'https://APP.example/callback'],
  ['EXTRA_REDIRECT_URIS', 'https://app.example/a,https://app.example/b c'],
] as const)('refuses %s=%j without repeating the value', ([name, value]) => {
  const result = readConfiguration({ ...valid, [name]: value });

  expect(result).toEqual({ ok: false, invalidNames: [name] });
});

test('names every invalid value at once', () => {
  expect(readConfiguration({})).toEqual({ ok: false, invalidNames: Object.keys(valid) });
});

test("takes the owner's time zone, if there is one", () => {
  expect(readConfiguration({ ...valid, TIME_ZONE: 'Europe/Helsinki' })).toMatchObject({
    configuration: { timeZone: 'Europe/Helsinki' },
  });
});

test('takes addresses that apps may return to, exactly as they are', () => {
  const EXTRA_REDIRECT_URIS = 'https://app.example/callback  https://other.example/a?b=c';

  expect(readConfiguration({ ...valid, EXTRA_REDIRECT_URIS })).toMatchObject({
    configuration: {
      redirectUris: ['https://app.example/callback', 'https://other.example/a?b=c'],
    },
  });
});

test('reads where the source of this copy is', () => {
  const sourceUrl = 'https://code.stubs.example/counterfoil';

  expect(readConfiguration({ ...valid, SOURCE_URL: sourceUrl })).toMatchObject({
    ok: true,
    configuration: { sourceUrl },
  });
});

// Anyone who can open the app is sent there, signed in or not.
test.for([
  '',
  'stubs.example/code',
  'http://stubs.example/code',
  'https:stubs.example',
  'javascript:alert(1)',
  'mailto:owner@stubs.example',
  'https://someone:a-password@stubs.example/code',
  'https://token@stubs.example/code',
])('refuses %j as the address of the source', (SOURCE_URL) => {
  expect(readConfiguration({ ...valid, SOURCE_URL })).toEqual({
    ok: false,
    invalidNames: ['SOURCE_URL'],
  });
});

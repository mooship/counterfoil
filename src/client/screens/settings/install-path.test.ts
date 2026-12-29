import { expect, test } from 'vitest';
import { installPath } from './install-path.ts';

const apple = 'Apple Computer, Inc.';
const google = 'Google Inc.';
const webkit = 'AppleWebKit/605.1.15 (KHTML, like Gecko)';
const mac = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)`;
const gecko = (system: string) => `Mozilla/5.0 (${system}; rv:143.0) Gecko/20100101 Firefox/143.0`;

test.for([
  [
    'Safari on an iPhone',
    `Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) ${webkit}`,
    apple,
    5,
    'ios',
  ],
  [
    'an iPad, which claims to be a Mac',
    `${mac} ${webkit} Version/18.0 Safari/605.1.15`,
    apple,
    5,
    'ios',
  ],
  [
    'Firefox on an iPhone',
    `Mozilla/5.0 (iPhone) ${webkit} FxiOS/143.0 Mobile/15E148`,
    apple,
    5,
    'ios',
  ],
  ['Safari on a Mac', `${mac} ${webkit} Version/18.0 Safari/605.1.15`, apple, 0, 'mac-safari'],
  ['Firefox on Windows', gecko('Windows NT 10.0; Win64; x64'), '', 0, 'firefox-windows'],
  [
    'Firefox on a Windows touch screen',
    gecko('Windows NT 10.0; Win64; x64'),
    '',
    10,
    'firefox-windows',
  ],
  ['Firefox on Android', gecko('Android 15; Mobile'), '', 5, 'firefox-android'],
  ['Firefox on a Mac', gecko('Macintosh; Intel Mac OS X 10.15'), '', 0, 'firefox-without'],
  ['Firefox on Linux', gecko('X11; Linux x86_64'), '', 0, 'firefox-without'],
  ['Chrome on a Mac', `${mac} AppleWebKit/537.36 Chrome/140.0 Safari/537.36`, google, 0, 'other'],
  ['Chrome on Android', 'Mozilla/5.0 (Linux; Android 10; K) Chrome/140.0', google, 5, 'other'],
  [
    'GNOME Web, which names Apple',
    `Mozilla/5.0 (X11; Linux x86_64) ${webkit} Safari/605.1.15`,
    apple,
    0,
    'other',
  ],
] as const)('knows %s', ([, userAgent, vendor, maxTouchPoints, path]) => {
  expect(installPath({ userAgent, vendor, maxTouchPoints })).toBe(path);
});

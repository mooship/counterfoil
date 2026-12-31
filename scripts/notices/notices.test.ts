import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { thirdPartyNotices } from './notices.ts';

let root: string;

function write(file: string, text: string) {
  const path = join(root, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}

/** An installed package, and the module of it that ships. */
function install(
  name: string,
  details: Record<string, unknown> = {},
  files: Record<string, string> = { LICENSE: `The licence of ${name}` },
  code = '',
) {
  const folder = `node_modules/${name}`;
  write(
    `${folder}/package.json`,
    JSON.stringify({ name, version: '1.0.0', license: 'MIT', ...details }),
  );
  for (const [file, text] of Object.entries(files)) write(`${folder}/${file}`, text);
  return write(`${folder}/index.js`, code);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'counterfoil-notices-'));
});

afterEach(() => rmSync(root, { recursive: true }));

test('gives the name, version, licence and every notice of each package that ships', () => {
  const two = install('two', { version: '2.1.0', license: 'BSD-3-Clause' });
  const one = install('@scope/one', {}, { 'LICENSE.md': 'First text', NOTICE: 'Second text' });
  write('node_modules/left-out/package.json', '{"name":"left-out","version":"1.0.0"}');

  const text = thirdPartyNotices(root, [two, `${one}?url`, one]);

  expect(text).toContain('@scope/one 1.0.0\nLicence: MIT\n\nFirst text\n\nSecond text\n');
  expect(text).toContain('two 2.1.0\nLicence: BSD-3-Clause\n\nThe licence of two\n');
  expect(text.indexOf('@scope/one 1.0.0')).toBeLessThan(text.indexOf('two 2.1.0'));
  expect(text.match(/@scope\/one 1\.0\.0/g)).toHaveLength(1);
  expect(text).not.toContain('left-out');
});

test('code that a package copied by hand from another is named too', () => {
  install('@tanstack/router-core');
  const copy = write('node_modules/@tanstack/router-core/dist/esm/qss.js', '');

  const text = thirdPartyNotices(root, [copy]);

  expect(text).toContain('@tanstack/router-core 1.0.0\n');
  expect(text).toMatch(/qss in @tanstack\/router-core\nLicence: MIT\n\n[^=]*\(c\) Luke Edwards/);
});

test('has nothing of the app itself', () => {
  const own = [write('src/client/main.tsx', ''), write('package.json', '{}'), 'index.html'];

  expect(thirdPartyNotices(root, own)).not.toContain('Licence: ');
});

test('two versions of a package are both named', () => {
  const newer = install('twice', { version: '2.0.0' });
  write('node_modules/a/node_modules/twice/LICENSE', 'Old text');
  write(
    'node_modules/a/node_modules/twice/package.json',
    '{"name":"twice","version":"1.0.0","license":"MIT"}',
  );
  const older = write('node_modules/a/node_modules/twice/index.js', '');

  const text = thirdPartyNotices(root, [newer, older]);

  expect(text).toContain('twice 1.0.0\n');
  expect(text).toContain('twice 2.0.0\n');
});

describe('a package with no licence file', () => {
  test('stops the build, by name', () => {
    const bare = install('bare', {}, {});

    expect(() => thirdPartyNotices(root, [bare])).toThrow('bare 1.0.0 has no licence file');
  });

  test('a notice file alone is no licence', () => {
    const bare = install('bare', {}, { NOTICE: 'Made by someone' });

    expect(() => thirdPartyNotices(root, [bare])).toThrow('bare 1.0.0 has no licence file');
  });

  test('has the standard text and its author if it is on the list', () => {
    const orm = install('drizzle-orm', { license: 'Apache-2.0', author: 'Some Team' }, {});

    const text = thirdPartyNotices(root, [orm]);

    expect(text).toContain('Copyright (c) Some Team');
    expect(text).toContain('TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION');
  });

  test('on the list, it stops the build if it names no author', () => {
    const orm = install('drizzle-orm', { license: 'Apache-2.0' }, {});

    expect(() => thirdPartyNotices(root, [orm])).toThrow('drizzle-orm 1.0.0 names no author');
  });
});

test.for(['SSPL-1.0', 'GPL-2.0-only', 'UNLICENSED', undefined])(
  'a licence of %s stops the build',
  (license) => {
    const other = install('other', { license });

    expect(() => thirdPartyNotices(root, [other])).toThrow('other 1.0.0');
    expect(() => thirdPartyNotices(root, [other])).toThrow('not on the list');
  },
);

test('every fault is told at once', () => {
  const shipped = [install('first', {}, {}), install('second', { license: 'SSPL-1.0' })];

  expect(() => thirdPartyNotices(root, shipped)).toThrow(/first[\s\S]*second/);
});

describe('code that a package holds of another', () => {
  const region = (name: string, version: string) =>
    `//#region ../../node_modules/.pnpm/${name.replace('/', '+')}@${version}/node_modules/${name}/index.js\n`;

  test('is named from the marks in the file that ships', () => {
    const code = region('content-type', '1.0.5') + region('@cfworker/json-schema', '4.1.1');
    const holder = install('holder', {}, { LICENSE: 'Text' }, code);

    const text = thirdPartyNotices(root, [holder]);

    expect(text).toContain('content-type 1.0.5\nLicence: MIT\n');
    expect(text).toContain('Douglas Christopher Wilson');
    expect(text).toContain('@cfworker/json-schema 4.1.1\nLicence: MIT\n');
    expect(text).toContain('Jeremy Danyow');
  });

  test.for([
    ['unheard-of', '1.0.0'],
    ['content-type', '9.0.0'],
  ] as const)('stops the build if nobody has looked at %s %s', ([name, version]) => {
    const holder = install('holder', {}, { LICENSE: 'Text' }, region(name, version));

    expect(() => thirdPartyNotices(root, [holder])).toThrow(`${name} ${version}`);
  });
});

describe('code that a build tool puts in', () => {
  test('is named after its tool, without the licences of what only the tool holds', () => {
    install(
      'vite',
      {},
      { 'LICENSE.md': '# Vite\nOwn text\n# Licenses of bundled dependencies\nX' },
    );
    install('rolldown', {}, { LICENSE: 'Text', 'THIRD-PARTY-LICENSE': 'Derived from others' });
    install('@inlang/paraglide-js');

    const text = thirdPartyNotices(root, [
      '\0vite/preload-helper.js',
      '\0rolldown/runtime.js',
      '\0virtual:cloudflare/worker-entry',
      write('src/client/paraglide/runtime.js', ''),
    ]);

    expect(text).toContain('vite 1.0.0\nLicence: MIT\n\n# Vite\nOwn text\n');
    expect(text).not.toContain('bundled dependencies');
    expect(text).toContain('Derived from others');
    expect(text).toContain('@inlang/paraglide-js 1.0.0\n');
  });

  test('stops the build if it is not known', () => {
    expect(() => thirdPartyNotices(root, ['\0new/helper.js'])).toThrow('new/helper.js');
  });
});

describe('fonts', () => {
  test('the subsets in the app are under the licence of the typeface', () => {
    install('@fontsource-variable/archivo', { license: 'OFL-1.1' }, { LICENSE: 'Font text' });
    write('src/client/design/fonts/archivo-latin-text.woff2', '');

    const text = thirdPartyNotices(root, ['src/client/design/fonts/archivo-latin-text.woff2']);

    expect(text).toContain('@fontsource-variable/archivo 1.0.0\nLicence: OFL-1.1\n\nFont text\n');
  });

  test('another font in the app stops the build', () => {
    expect(() => thirdPartyNotices(root, ['src/client/design/fonts/other.ttf'])).toThrow(
      'other.ttf',
    );
  });
});

test('a file from outside the project stops the build', () => {
  expect(() => thirdPartyNotices(root, [join(tmpdir(), 'elsewhere.js')])).toThrow('elsewhere.js');
});

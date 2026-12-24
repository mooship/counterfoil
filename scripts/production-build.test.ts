import { execFileSync } from 'node:child_process';
import { globSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';

let folder: string;
let files: Map<string, string>;

// A separate process, because Vite would build for tests inside Vitest.
beforeAll(() => {
  mkdirSync('dist', { recursive: true });
  folder = mkdtempSync(join('dist', 'production-'));
  execFileSync('node_modules/.bin/vite', ['build', '--logLevel', 'error', '--outDir', folder], {
    env: { ...process.env, NODE_ENV: 'production' },
  });
  files = new Map(
    globSync(`${folder}/**/*.*`).map((file) => [
      relative(folder, file),
      readFileSync(file, 'utf8'),
    ]),
  );
});

afterAll(() => rmSync(folder, { recursive: true }));

test('leaves the design gallery out', () => {
  const everything = [...files.values()].join('\n');

  expect(everything).toContain('Counterfoil');
  expect(everything).not.toContain('Mark as watched');
  expect(everything).not.toContain('/design');
  expect(everything).not.toContain('Georgia');
});

test('preloads the Latin font and no other', () => {
  const html = files.get('index.html') ?? '';
  const preloads = [...html.matchAll(/<link[^>]*rel="preload"[^>]*>/g)].map(([link]) => link);

  expect(preloads).toHaveLength(1);
  const font = /href="\/([^"]+)"/.exec(preloads[0] ?? '')?.[1] ?? '';
  expect(font).toMatch(/archivo-latin-standard-normal.*\.woff2$/);
  expect(files.has(font)).toBe(true);
});

test('loads fonts from this site only', () => {
  const css = [...files].filter(([name]) => name.endsWith('.css')).map(([, source]) => source);

  expect(css.join('')).toContain('Archivo Variable');
  expect(css.join('')).not.toMatch(/url\(["']?(https?:)?\/\//);
});

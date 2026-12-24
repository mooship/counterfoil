import { globSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

test('no source file hides code from coverage with a comment', () => {
  const files = globSync('{src,scripts}/**/*.{ts,tsx}');
  const offenders = files.filter((file) =>
    /(istanbul|v8|c8|node:coverage)\s+ignore/.test(readFileSync(file, 'utf8')),
  );

  expect(files.length).toBeGreaterThan(0);
  expect(offenders).toEqual([]);
});

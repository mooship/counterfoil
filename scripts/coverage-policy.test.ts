import { globSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { coverageExclusions, coverageFloors } from '../coverage-policy.ts';
import vitestConfig from '../vitest.config.ts';

test('no source file hides code from coverage with a comment', () => {
  const files = globSync('{src,scripts,.claude/hooks}/**/*.{ts,tsx}');
  const offenders = files.filter((file) =>
    /(istanbul|v8|c8|node:coverage)\s+ignore/.test(readFileSync(file, 'utf8')),
  );

  expect(files.length).toBeGreaterThan(0);
  expect(offenders).toEqual([]);
});

test('the test run measures coverage against the agreed floors and exclusions', () => {
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'));

  expect(scripts['check:test']).toBe('vitest run --coverage');
  expect(vitestConfig).toMatchObject({
    test: {
      coverage: {
        include: ['src/**/*.{ts,tsx}', 'scripts/**/*.ts', '.claude/hooks/*.ts'],
        exclude: coverageExclusions,
        thresholds: coverageFloors,
      },
    },
  });
});

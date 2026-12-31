import { globSync, readFileSync } from 'node:fs';
import { expect, onTestFinished, test, vi } from 'vitest';
import { coverageExclusions, coverageFloors } from '../coverage-policy.ts';

test('no source file hides code from coverage with a comment', () => {
  const files = globSync('{src,scripts,.claude/hooks}/**/*.{ts,tsx}');
  const offenders = files.filter((file) =>
    /(istanbul|v8|c8|node:coverage)\s+ignore/.test(readFileSync(file, 'utf8')),
  );

  expect(files.length).toBeGreaterThan(0);
  expect(offenders).toEqual([]);
});

test('the test run measures coverage against the agreed floors and exclusions', async () => {
  // As every run has it but one part of the tests in CI, which this may be in.
  vi.stubEnv('COVERAGE_OF_A_PART', undefined);
  onTestFinished(() => void vi.unstubAllEnvs());
  const { default: vitestConfig } = await import('../vitest.config.ts');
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

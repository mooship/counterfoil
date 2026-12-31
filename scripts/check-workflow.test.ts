import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { IMAGE } from '../visual/image.ts';

const workflow = readFileSync('.github/workflows/ci.yml', 'utf8');
const jobOf = (id: string) =>
  new RegExp(`^ {2}${id}:\\n(?: {4}.*\\n| *\\n)+`, 'm').exec(workflow)?.[0] ?? '';
const [tests, check, node24] = [jobOf('tests'), jobOf('check'), jobOf('node-24')];

test('the required check runs whatever became of the tests, and fails first if a part did', () => {
  expect(check).toMatch(/^ {4}name: Check\n {4}needs: \[tests\]$/m);
  // Skipped, it would count as passed.
  expect(check).toMatch(/^ {4}if: always\(\)$/m);
  const firstStep = check.slice(check.indexOf('steps:'), check.indexOf('uses:'));
  expect(firstStep).toContain('run: test "$RESULT" = success\n');
  expect(firstStep).toMatch(/RESULT: \$\{\{ needs\.tests\.result \}\}\n/);
});

test('every part is run, and all of them are put together', () => {
  for (const job of [tests, node24]) {
    expect(job).toMatch(/^ {8}part: \[1, 2, 3\]$/m);
    expect(job).toContain('--shard="$PART/3"');
  }
  expect(check).toMatch(/run: test "\$\(find test-results\/parts .+\)" -eq 3\n/);
  expect(check).toContain('run: pnpm check:test --merge-reports=test-results/parts\n');
});

test('only a part may go without the floors of the coverage', () => {
  expect(workflow.match(/COVERAGE_OF_A_PART/g)).toHaveLength(1);
  expect(tests).toContain('COVERAGE_OF_A_PART: true\n');
});

test('nothing is passed over when it fails', () => {
  expect(workflow).not.toContain('continue-on-error');
  for (const job of [tests, check, node24]) expect(job).not.toMatch(/\|\| true|passWithNoTests/);
});

test('the journeys run in the image of the pictures', () => {
  expect(jobOf('journeys')).toContain(`image: ${IMAGE}\n`);
});

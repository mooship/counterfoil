import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const workflow = readFileSync('.github/workflows/ci.yml', 'utf8');
const job = /^ {2}visual:\n(?: {4}.*\n| *\n)+/m.exec(workflow)?.[0] ?? '';

test('CI compares the pictures of /design by the command that is run at home', () => {
  expect(job).toContain('run: node visual/run.ts\n');
  expect(job).not.toContain('--update');
});

test('the job can only read, holds no secret and cannot run for ever', () => {
  expect(job).toContain('permissions:\n      contents: read\n    steps:');
  expect(job).not.toMatch(/secrets\.|vars\.|github\.token/);
  expect(job).toMatch(/^ {4}timeout-minutes: \d+$/m);
  expect(job).toContain('persist-credentials: false');
});

test('a run that fails keeps what differs for a week, and nothing else', () => {
  const step = job.slice(job.indexOf('- name: Keep what differs'));
  expect(step).toMatch(/uses: actions\/upload-artifact@[0-9a-f]{40} # v\d+\.\d+\.\d+\n/);
  expect(step).toContain('if: failure()\n');
  expect(step).toContain('path: visual/results/\n');
  expect(step).toContain('retention-days: 7\n');
  expect(step).toContain('if-no-files-found: ignore\n');
});

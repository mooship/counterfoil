import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { commitMessageProblem, titleProblem } from './commit-message.ts';

test.for([
  'feat: log a viewing',
  'fix(mcp): return the current record on conflict',
  'feat(api)!: remove a route',
  'docs: explain setup\n\nA longer explanation.',
  'Merge branch main',
])('accepts %j', (message) => {
  expect(commitMessageProblem(message)).toBeNull();
});

test.for(['log a viewing', 'feature: log a viewing', 'feat:', 'feat:no space', ''])(
  'rejects %j',
  (message) => {
    expect(commitMessageProblem(message)).toContain('Start the message with a type');
  },
);

test.for(['Merge anything at all', 'Revert "feat: log a viewing"', 'fixup! feat: log a viewing'])(
  'accepts %j as a local commit but not as a pull request title',
  (message) => {
    expect(commitMessageProblem(message)).toBeNull();
    expect(titleProblem(message)).toContain('Start the message with a type');
  },
);

test('rejects a first line over 100 characters', () => {
  expect(commitMessageProblem(`feat: ${'a'.repeat(95)}`)).toContain('100 characters');
});

test('the hook command fails on a bad message', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'counterfoil-')), 'message');
  writeFileSync(file, 'no type here');

  const result = spawnSync('node', ['scripts/commit-msg-hook.ts', file], { encoding: 'utf8' });

  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Start the message with a type');
});

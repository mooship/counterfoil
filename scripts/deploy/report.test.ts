import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';

const workflow = readFileSync('.github/workflows/ci.yml', 'utf8');
const job = workflow.slice(workflow.indexOf('\n  report:'));
const weekly = readFileSync('.github/workflows/weekly-backup.yml', 'utf8');
const weeklyJob = weekly.slice(weekly.indexOf('\n  report:'));
/** What a job runs, as Bash gets it. */
const scriptOf = (text: string) =>
  text.slice(text.indexOf('run: |\n') + 7).replaceAll(/^ {10}/gm, '');

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'counterfoil-report-'));
  // Lists the open issues, and writes down everything else that it is asked for.
  const gh = `#!/bin/bash
if [ "$1" = api ]; then printf '%s' "$OPEN"; else
  printf '%s\\n' "$*" >> "${folder}/asked"
  if [ -n "$FAIL" ] && [[ "$*" == *"$FAIL"* ]]; then exit 1; fi
fi`;
  writeFileSync(join(folder, 'gh'), gh);
  chmodSync(join(folder, 'gh'), 0o755);
  writeFileSync(join(folder, 'git'), `#!/bin/bash\nprintf '%s\\trefs/heads/main\\n' "$HEAD"`);
  chmodSync(join(folder, 'git'), 0o755);
  writeFileSync(join(folder, 'asked'), '');
});
afterEach(() => rmSync(folder, { recursive: true }));

const good = 'Check: success, Workflows: success, Secrets: success, Deploy: success';
function report(changes: Record<string, string>, from = job): string {
  const environment = {
    TITLE: '',
    BODY: '',
    RESULTS: good,
    RUN: 'https://run.example/1',
    GUIDE: 'docs/deploying.md#when-a-run-fails',
    COMMIT: 'abc',
    HEAD: 'abc',
    REPOSITORY: 'https://github.example/a/b',
    OPEN: '',
    COPIES: '',
    OLD: '',
    FAIL: '',
    COPIES_GUIDE: 'docs/deploying.md#deleting-everything',
  };
  execFileSync('bash', ['-e', '-c', scriptOf(from)], {
    env: { PATH: `${folder}:${process.env['PATH']}`, ...environment, ...changes },
  });
  return readFileSync(join(folder, 'asked'), 'utf8');
}

test('the job that may write to issues has no secrets and no code', () => {
  expect(job).toContain('issues: write');
  expect(job).not.toMatch(/contents:|\{\{ *secrets|uses:/);
  expect(job).toContain('needs: [check, node-24, journeys, workflows, secrets, deploy]');
  expect(job).toContain('always()');
});

test.for([
  ['fails', 'Check: success, Workflows: success, Secrets: success, Deploy: failure'],
  ['is cut off', 'Check: success, Workflows: success, Secrets: success, Deploy: cancelled'],
  ['never starts', 'Check: failure, Workflows: success, Secrets: success, Deploy: skipped'],
])('a deployment that %s opens a plain issue, once', ([, RESULTS = '']) => {
  const asked = report({ RESULTS });
  expect(asked).toContain('issue create --title main is not deployed --body');
  expect(asked).toContain(RESULTS);
  expect(asked).toContain('https://run.example/1');
  expect(asked).toContain('docs/deploying.md#when-a-run-fails');

  writeFileSync(join(folder, 'asked'), '');
  expect(report({ RESULTS, OPEN: '7 main is not deployed\n' })).toBe('');
});

test('a rollback opens its own issue, once', () => {
  const failed = {
    TITLE: 'Deployment of abc1234 failed',
    BODY: 'Words',
    RESULTS: 'Deploy: failure',
  };
  // Another issue whose title only begins the same is another issue.
  const asked = report({ ...failed, OPEN: '3 Deployment of abc1234 failed again' });
  expect(asked).toBe(
    'issue create --title Deployment of abc1234 failed --body Words --label bug --label infra\n',
  );

  writeFileSync(join(folder, 'asked'), '');
  expect(report({ ...failed, OPEN: '3 Deployment of abc1234 failed' })).toBe('');
});

test('a run that works closes the plain issue, so that the next failure opens one, and no other', () => {
  expect(report({})).toBe('');
  const OPEN = '3 Deployment of abc1234 failed\n7 main is not deployed\n';
  expect(report({ OPEN })).toMatch(/^issue close 7 --comment .+\n$/s);
});

test('a run of an older commit leaves the plain issue open, as the newest may not be live', () => {
  const OPEN = '7 main is not deployed\n';
  expect(report({ OPEN, HEAD: 'def' })).toBe('');
  // As when GitHub does not answer.
  expect(report({ OPEN, HEAD: '' })).toBe('');
});

test('the job that reports on the weekly backup has no secrets and no code either', () => {
  expect(weeklyJob).toContain('issues: write');
  expect(weeklyJob).not.toMatch(/contents:|\{\{ *secrets|uses:/);
  expect(weeklyJob).toContain('needs: backup');
  expect(weeklyJob).toContain('always()');
});

test.for(['failure', 'cancelled', 'skipped'])(
  'a weekly backup that ends as %s opens an issue, and after that adds to it',
  (RESULT) => {
    const asked = report({ RESULT }, weeklyJob);
    expect(asked).toContain('issue create --title The weekly backup does not work --body');
    expect(asked).toContain('https://run.example/1');
    expect(asked).toContain('--label bug --label infra');

    writeFileSync(join(folder, 'asked'), '');
    const again = report({ RESULT, OPEN: '7 The weekly backup does not work\n' }, weeklyJob);
    expect(again).toMatch(/^issue comment 7 --body .+https:\/\/run\.example\/1.+\n$/s);
    expect(again).not.toContain('issue create');
  },
);

test('a weekly backup that works closes its own issue, and no other', () => {
  expect(report({ RESULT: 'success' }, weeklyJob)).toBe('');
  const OPEN = '3 main is not deployed\n7 The weekly backup does not work\n';
  expect(report({ RESULT: 'success', OPEN }, weeklyJob)).toMatch(/^issue close 7 --comment .+\n$/s);
});

const copies = 'Copies from before a deletion may still be kept';
const kept = { RESULT: 'success', COPIES: 'kept' };

test('copies that could not be removed open one issue, and each further failure adds to it', () => {
  const asked = report(kept, weeklyJob);
  expect(asked).toContain(`issue create --title ${copies} --body`);
  expect(asked).toContain('https://run.example/1');
  expect(asked).toContain('docs/deploying.md#deleting-everything');
  expect(asked).toContain('--label bug --label infra');
  // There is a new backup, so nothing may say otherwise.
  expect(asked).not.toContain('no new');
  expect(asked).not.toContain('does not work');
  // The issue is public.
  expect(asked).not.toMatch(/weekly\/|backup\/|KV|namespace|counterfoil-backups/);

  writeFileSync(join(folder, 'asked'), '');
  const again = report({ ...kept, OPEN: `8 ${copies}\n` }, weeklyJob);
  expect(again).toMatch(/^issue comment 8 --body .+https:\/\/run\.example\/1.+\n$/s);
  expect(again).not.toContain('issue create');
});

test('a run that has removed them closes that issue, and no other', () => {
  const OPEN = `3 main is not deployed\n8 ${copies}\n`;
  expect(report({ RESULT: 'success', OPEN }, weeklyJob)).toMatch(/^issue close 8 --comment .+\n$/s);
});

test('a run that made no backup says nothing of the copies', () => {
  const OPEN = `7 The weekly backup does not work\n8 ${copies}\n`;
  expect(report({ RESULT: 'failure', OPEN }, weeklyJob)).toMatch(/^issue comment 7 /);
  expect(readFileSync(join(folder, 'asked'), 'utf8')).not.toContain('issue close');
  expect(readFileSync(join(folder, 'asked'), 'utf8')).not.toContain('comment 8');
});

test('a backup that works closes the issue about backups, while the copies are still kept', () => {
  const OPEN = '7 The weekly backup does not work\n';
  const asked = report({ ...kept, OPEN }, weeklyJob);
  expect(asked).toContain('issue close 7 ');
  expect(asked).toContain(`issue create --title ${copies}`);
});

const old = 'Old weekly backups could not be removed';
const oldKept = { RESULT: 'success', OLD: 'kept' };

test('old backups that could not be removed open one issue, and each further failure adds to it', () => {
  const asked = report(oldKept, weeklyJob);
  expect(asked).toContain(`issue create --title ${old} --body`);
  expect(asked).toContain('https://run.example/1');
  expect(asked).toContain('[What to do](docs/deploying.md');
  expect(asked).toContain('--label bug --label infra');
  expect(asked).not.toContain('does not work');
  // The issue is public.
  expect(asked).not.toMatch(/weekly\/|backup\/|KV|namespace|counterfoil-backups/);

  writeFileSync(join(folder, 'asked'), '');
  const again = report({ ...oldKept, OPEN: `9 ${old}\n` }, weeklyJob);
  expect(again).toMatch(/^issue comment 9 --body .+https:\/\/run\.example\/1.+\n$/s);
});

test('a run that removed the old ones closes that issue, and one that made no backup does not', () => {
  const OPEN = `9 ${old}\n`;
  expect(report({ RESULT: 'success', OPEN }, weeklyJob)).toMatch(/^issue close 9 --comment .+\n$/s);
  writeFileSync(join(folder, 'asked'), '');
  expect(report({ RESULT: 'failure', OPEN }, weeklyJob)).not.toContain('issue close 9');
});

test.for<[string, Record<string, string>, string]>([
  ['the issue about backups cannot be opened', { RESULT: 'failure' }, 'does not work'],
  ['the issue about copies cannot be opened', kept, copies],
])('if %s, the one about old backups is still seen to', ([, changes, FAIL]) => {
  const OPEN = `9 ${old}\n`;
  const environment = { ...oldKept, ...changes, OLD: 'kept', OPEN, FAIL };

  expect(() => report(environment, weeklyJob)).toThrow();

  expect(readFileSync(join(folder, 'asked'), 'utf8')).toContain('issue comment 9 --body');
});

test('if the issue about old backups cannot be opened, the job fails', () => {
  expect(() => report({ ...oldKept, FAIL: old }, weeklyJob)).toThrow();
});

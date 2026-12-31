import { globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import { configurationNames } from '#infrastructure/configuration.ts';
import { limits } from './limits.ts';
import { backupSettingNames, settingNames } from './settings.ts';

const workflow = readFileSync('.github/workflows/ci.yml', 'utf8');
const job = workflow.slice(
  workflow.indexOf('\n  deploy:'),
  workflow.indexOf('\n  # Tells the owner'),
);
const beforeJobs = workflow.slice(0, workflow.indexOf('\njobs:'));

const expression = (text: string) => `\${{ ${text} }}`;

/** The lines of the job itself, and not of its steps. */
const settingsOfJob = job.slice(0, job.indexOf('\n    steps:'));

test('nothing goes live before every check has passed, or from anywhere but main', () => {
  expect(settingsOfJob).toMatch(/^ {4}needs: \[check, node-24, journeys, workflows, secrets\]$/m);
  expect(settingsOfJob).toMatch(
    /^ {4}if: github\.event_name == 'push' && github\.ref == 'refs\/heads\/main'$/m,
  );
  expect(settingsOfJob).toMatch(/^ {4}environment: production$/m);
});

test('a deployment is never stopped by the next one, and they take turns', () => {
  expect(settingsOfJob).toMatch(
    /^ {4}concurrency:\n {6}group: production\n {6}cancel-in-progress: false$/m,
  );
  expect(beforeJobs).toContain(
    `group: ci-${expression("github.event.pull_request.number || 'main'")}`,
  );
  expect(beforeJobs).toContain(
    `cancel-in-progress: ${expression("github.event_name == 'pull_request'")}`,
  );
});

test('the deployment gets every setting under its own name, and only one step gets them', () => {
  const variables = ['AGENT_PAUSED', 'WEB_ANALYTICS'];
  const step = job.slice(job.indexOf('node scripts/deploy-production.ts'));
  const given = [...step.matchAll(/^ {10}(\w+): (.+)$/gm)].map(([, name, value]) => [name, value]);

  const expected = [...settingNames, 'AGENT_PAUSED'].map((name) => [
    name,
    expression(`${variables.includes(name) ? 'vars' : 'secrets'}.${name}`),
  ]);
  expect(given.sort()).toEqual([...expected, ['GITHUB_TOKEN', expression('github.token')]].sort());
  expect(workflow.match(/\{\{ *secrets\./g)).toHaveLength(settingNames.length - 1);
});

test('everything that the app reads is a setting of the deployment', () => {
  expect(configurationNames).toContain('EXTRA_REDIRECT_URIS');
  expect(settingNames).toEqual(expect.arrayContaining([...configurationNames]));
});

test('every step together fits the time that GitHub gives the job', () => {
  const given = Number(/timeout-minutes: (\d+)/.exec(job)?.[1]);
  const { install, beforeChanging, migrate, upload, newSite, rollBack, site, cloudflare } = limits;
  const longest =
    install + beforeChanging + migrate + upload + newSite + rollBack + site + cloudflare;

  expect(given).toBeGreaterThanOrEqual(longest + 5);
});

describe('the weekly backup', () => {
  const weekly = readFileSync('.github/workflows/weekly-backup.yml', 'utf8');
  const backup = weekly.slice(
    weekly.indexOf('\n  backup:'),
    weekly.indexOf('\n  # Tells the owner'),
  );
  const beforeBackup = weekly.slice(0, weekly.indexOf('\njobs:'));

  test('runs every week and by hand, and only for main', () => {
    expect(beforeBackup).toMatch(/^ {4}- cron: "\d+ \d+ \* \* \d"$/m);
    expect(beforeBackup).toMatch(/^ {2}workflow_dispatch:$/m);
    expect(backup).toMatch(/^ {4}if: github\.ref == 'refs\/heads\/main'$/m);
    expect(backup).toMatch(/^ {4}environment: production$/m);
  });

  /**
   * GitHub lets one job of a group run and one wait, and drops the one that waits if another
   * comes. So there must never be a third: each workflow lets one run of its own begin at a time,
   * and nothing else may use the group.
   */
  test('takes turns with deployments, and can never make GitHub drop one', () => {
    const group = 'concurrency:\n      group: production\n      cancel-in-progress: false\n';
    expect(job).toContain(group);
    expect(backup).toContain(group);
    expect(beforeBackup).toMatch(/^ {2}group: weekly-backup\n {2}cancel-in-progress: false$/m);
    expect(beforeJobs).toContain("|| 'main' }}");

    const everything = globSync('.github/workflows/*.yml').map((path) =>
      readFileSync(path, 'utf8'),
    );
    expect(everything.join().match(/group: production\b/g)).toHaveLength(2);
  });

  test('is given only what it needs, in one step', () => {
    const step = backup.slice(backup.indexOf('node scripts/weekly-backup.ts'));
    const given = [...step.matchAll(/^ {10}(\w+): (.+)$/gm)].map(([, name, value]) => [
      name,
      value,
    ]);
    expect(given).toEqual([
      ['AGENT_PAUSED', expression('vars.AGENT_PAUSED')],
      ...backupSettingNames.map((name) => [name, expression(`secrets.${name}`)]),
    ]);
    expect(weekly.match(/\{\{ *secrets\./g)).toHaveLength(backupSettingNames.length);
    expect(backup).toMatch(/^ {4}permissions:\n {6}contents: read\n {4}steps:$/m);
  });

  test('hands on whether copies or old backups were kept, and no other word of the run', () => {
    const outputs = ['copies', 'old'].map(
      (name) => `      ${name}: ${expression(`steps.backup.outputs.${name}`)}\n`,
    );
    expect(backup).toContain(`\n    outputs:\n${outputs.join('')}    permissions:\n`);
    expect(weekly).toContain(`OLD: ${expression('needs.backup.outputs.old')}`);
    expect(backup).toMatch(/^ {8}id: backup\n {8}run: node scripts\/weekly-backup\.ts$/m);
    expect(weekly).toContain(`COPIES: ${expression('needs.backup.outputs.copies')}`);
  });

  /** Runs the script itself, with a backup that only says how it went. */
  async function runTheBackup(copiesKept: boolean, outputs: string) {
    vi.resetModules();
    vi.doMock('./weekly.ts', async (original) => ({
      ...(await original<typeof import('./weekly.ts')>()),
      backUpWeekly: async () => ({ ok: true, ...(copiesKept && { copiesKept }) }),
    }));
    vi.stubEnv('GITHUB_OUTPUT', outputs);
    onTestFinished(() => {
      vi.doUnmock('./weekly.ts');
      vi.unstubAllEnvs();
    });
    await import('../weekly-backup.ts');
  }

  test.for([
    [true, 'earlier=line\ncopies=kept\n'],
    [false, 'earlier=line\n'],
  ] as const)(
    'the script adds to the outputs of its step, copies kept: %s',
    async ([kept, text]) => {
      const folder = mkdtempSync(join(tmpdir(), 'counterfoil-outputs-'));
      onTestFinished(() => rmSync(folder, { recursive: true }));
      const outputs = join(folder, 'outputs');
      writeFileSync(outputs, 'earlier=line\n');

      await runTheBackup(kept, outputs);

      expect(readFileSync(outputs, 'utf8')).toBe(text);
    },
  );

  test('the script runs where there are no outputs to add to', async () => {
    await expect(runTheBackup(true, '')).resolves.toBeUndefined();
  });

  test('closes the issue about copies with no more than is known', () => {
    expect(weekly).toContain(
      'A later weekly run left nothing that was due and could be removed: $RUN',
    );
    expect(weekly).not.toContain('removed what was due');
  });

  test('uses the same pinned actions as the deployment', () => {
    const actions = (text: string) => text.match(/uses: \S+/g);
    expect(actions(backup)).toEqual(actions(job));
  });
});

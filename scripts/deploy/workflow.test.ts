import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { configurationNames } from '#infrastructure/configuration.ts';
import { limits } from './limits.ts';
import { settingNames } from './settings.ts';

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
  expect(settingsOfJob).toMatch(/^ {4}needs: \[check, node-24, workflows, secrets\]$/m);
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

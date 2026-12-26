import { expect, test } from 'vitest';
import { createTestLibrary } from './in-memory/use-cases.ts';
import { runNextJob, type ScheduledJob } from './run-next-job.ts';
import { beginStep } from './scheduled-run.ts';

const name = 'season_refresh';

function setUp() {
  const { jobs, newId, ports } = createTestLibrary();
  const { now } = ports;
  const ran: string[] = [];
  const job = (label: string, step: ScheduledJob['step']): ScheduledJob => ({
    name,
    step: () => {
      ran.push(label);
      return step();
    },
  });
  return { jobs, newId, now, ran, job };
}

const fail = async () => {
  throw new Error('private words');
};

test('the first job with something to do is the only one to do it', async () => {
  const { jobs, now, ran, job } = setUp();
  const scheduled = [
    job('idle', async () => false),
    job('busy', async () => true),
    job('late', async () => true),
  ];

  expect(await runNextJob(scheduled, { jobs, now })).toBeNull();
  expect(ran).toEqual(['idle', 'busy']);
});

test('a job that breaks off is noted by a code, and the next one still runs', async () => {
  const { jobs, newId, now, ran, job } = setUp();
  await beginStep({ jobs, newId, now }, name);

  const scheduled = [job('broken', fail), job('busy', async () => true)];
  expect(await runNextJob(scheduled, { jobs, now })).toBe('internal');

  expect(ran).toEqual(['broken', 'busy']);
  const runs = await jobs.listRuns();
  expect(runs).toMatchObject([{ name, errorCode: 'internal' }]);
  expect(JSON.stringify(runs)).not.toContain('private');
});

test('an error that cannot be stored is still given back', async () => {
  const { jobs, now, job } = setUp();

  expect(await runNextJob([job('broken', fail)], { jobs: { ...jobs, noteError: fail }, now })).toBe(
    'internal',
  );
});

import { afterAll, beforeAll, expect, test } from 'vitest';
import { createD1JobStore } from '#infrastructure/d1/job-store.ts';
import { openD1Storage } from './storage-under-test.ts';

let local: Awaited<ReturnType<typeof openD1Storage>>;

beforeAll(async () => {
  local = await openD1Storage();
}, 30_000);

afterAll(() => local.close());

// A rollback keeps the rows of a newer version, and Settings must still open.
test('a job that this version does not know of is left out of the runs', async () => {
  await local.d1
    .prepare(
      `INSERT INTO scheduled_jobs
        (name, step_id, started_at, steps_begun, done, failed, created_at, updated_at)
      VALUES ('from_later', 'step-1', 1, 0, 0, 0, 1, 1),
        ('season_refresh', 'step-2', 1, 0, 2, 0, 1, 1)`,
    )
    .run();

  const runs = await createD1JobStore(local.d1).listRuns();

  expect(runs.map(({ name }) => name)).toEqual(['season_refresh']);
});

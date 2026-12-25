import { afterAll, beforeAll, expect, test } from 'vitest';
import type { readTasteProfile } from '#application/read-taste-profile.ts';
import { getTasteProfileTool } from '#mcp/get-taste-profile.ts';
import type { McpPorts } from '#mcp/tool.ts';
import { openDatabase } from '../sign-in/instance.ts';
import { createExamples, saveAll } from '../storage/examples.ts';
import { createD1Storage } from '../storage/storage-under-test.ts';

let database: Awaited<ReturnType<typeof openDatabase>>;

beforeAll(async () => {
  database = await openDatabase();
}, 30_000);
afterAll(() => database.close());

/** About two sentences, which is as much as is usually said of a title. */
const said = 'Loved the slow first half and the sound of it, though the ending felt rushed to me.';

test('the taste profile of a library of 1,000 titles is small, with no list left empty', async () => {
  const make = createExamples();
  const writes = Array.from({ length: 1000 }, (_, place) => {
    const title = make.title({ name: `An invented title, number ${place}` });
    const stub = make.stub(title, {
      status: place % 9 === 0 ? 'dropped' : 'watched',
      rating: (place % 10) + 1,
      reaction: said,
    });
    const day = `2025-${String((place % 12) + 1).padStart(2, '0')}-10`;
    const viewings = [make.viewing(stub, day, { rating: (place % 10) + 1, reaction: said })];
    const suggestions =
      place % 10 === 0
        ? [make.suggestion(title, { outcome: 'dismissed', outcomeReason: said })]
        : [];
    return make.creation({ title, stub, viewings, suggestions });
  });
  const rules = Array.from({ length: 20 }, () => make.tasteRule());
  const { library, taste } = createD1Storage(database.d1);
  for (let start = 0; start < writes.length; start += 250) {
    await saveAll(library, writes.slice(start, start + 250));
  }
  await saveAll(library, [make.creation({ tasteRules: rules })]);

  const answer = await getTasteProfileTool.call(
    { taste } as unknown as McpPorts,
    { app: { clientId: 'app', clientName: 'App', scopes: ['library:read'] }, note: () => {} },
    {},
    new AbortController().signal,
  );

  const profile = answer.structuredContent as Awaited<ReturnType<typeof readTasteProfile>>;
  for (const list of Object.values(profile)) expect(list.items.length).toBeGreaterThan(0);
  expect(profile.rules.items).toHaveLength(20);
  // A token is about four characters of JSON like this, so at most some 10,000 tokens.
  const size = JSON.stringify(profile).length;
  expect(size).toBeLessThanOrEqual(40_000);
}, 60_000);

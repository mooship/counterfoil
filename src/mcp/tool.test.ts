import { expect, test, vi } from 'vitest';
import { z } from 'zod';
import type { CallingApp } from '#application/ports/connected-apps.ts';
import { logViewingsSchema } from '#domain/log-viewings.ts';
import { wordsFor } from './refusal-words.ts';
import { defineTool, type McpPorts, type ToolAnswer, withinSize } from './tool.ts';

const app: CallingApp = {
  clientId: 'app',
  clientName: 'App',
  begunAt: new Date(0),
  scopes: ['library:write'],
};
const output = z.object({ saved: z.int() });
const { signal } = new AbortController();

/** An invented tool that writes, with an input that the library has. */
function createExample(answer: ToolAnswer<{ saved: number }> = { ok: false, code: 'key_reused' }) {
  const run = vi.fn(async () => answer);
  const note = vi.fn();
  const tool = defineTool({
    name: 'example',
    title: 'Example',
    description: 'An example.',
    scope: 'library:write',
    input: logViewingsSchema,
    output,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    run,
  });
  const ports = {} as McpPorts;
  const call = async (sent: unknown) => {
    const { content, ...result } = await tool.call(ports, { app, note }, sent, signal);
    const [first] = content;
    return { ...result, text: first?.type === 'text' ? first.text : '' };
  };
  return { run, note, ports, call };
}

const titleId = '01a2a558-f400-7001-8000-ffffffffffff';

test('a tool is told who calls', async () => {
  const { run, ports, call, note } = createExample({
    ok: true,
    structured: { saved: 1 },
    text: 'Saved.',
  });

  const result = await call({ viewings: [{ titleId }] });

  expect(result).toEqual({ structuredContent: { saved: 1 }, text: 'Saved.' });
  expect(run).toHaveBeenCalledExactlyOnceWith(
    ports,
    { viewings: [expect.objectContaining({ titleId, rating: null })] },
    app,
    signal,
  );
  expect(note).not.toHaveBeenCalled();
});

test.each([
  [
    'key_reused',
    /^key_reused: This key came with another request before.* send it again with a new key/,
  ],
  [
    'title_not_found',
    /^title_not_found: No title in the library has this ID\. Look the title up with find_title/,
  ],
] as const)('a tool can refuse with %s, which is told and noted', async (code, words) => {
  const { call, note } = createExample({ ok: false, code });

  const { isError, text } = await call({ viewings: [{ titleId }] });

  expect(isError).toBe(true);
  expect(text).toMatch(words);
  expect(note.mock.calls).toEqual([[code]]);
});

test('what is wrong in a batch is told by its place', async () => {
  const { run, call } = createExample();

  const { text } = await call({
    viewings: [{ titleId }, { titleId, rating: 11 }, { titleId: 'private', watchedOn: 'private' }],
  });

  expect(text).toMatch(
    /Not valid: viewings\.1\.rating, viewings\.2\.titleId, viewings\.2\.watchedOn/,
  );
  expect(text).not.toContain('private');
  expect(run).not.toHaveBeenCalled();
});

test('a field that was made up is told by where it is, and not by its name', async () => {
  const { call } = createExample();

  const { text } = await call({ viewings: [{ titleId }, { titleId, private: 1 }] });

  expect(text).toMatch(/Not valid: viewings\.1\.$/);
});

test('a key that was made up is not repeated when it is part of a path', async () => {
  const note = vi.fn();
  const { call } = defineTool({
    name: 'example',
    title: 'Example',
    description: 'An example.',
    scope: 'library:write',
    input: z.strictObject({ marks: z.record(z.string(), z.strictObject({ rating: z.int() })) }),
    output,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    run: async () => ({ ok: true, structured: { saved: 0 }, text: '' }),
  });

  const result = await call(
    {} as McpPorts,
    { app, note },
    { marks: { private: { rating: 'x' } } },
    signal,
  );

  expect(JSON.stringify(result.content)).toContain('Not valid: marks.');
  expect(JSON.stringify(result.content)).not.toContain('private');
});

test('a thousand mistakes do not make a long answer', async () => {
  const { call } = createExample();

  const { text } = await call({ viewings: Array(1000).fill({ titleId: 'x', rating: 11 }) });

  expect(text.length).toBeLessThan(1500);
});

test.each([
  [10, 1000, [10]],
  [10, 6000, [10, 7, 5]],
  [10, 90_000, [10, 7, 5, 3, 2, 1]],
])('of %i items of %i characters, as many are read as fit', async (count, size, asked) => {
  const read = vi.fn((kept: number) => ({ items: Array(kept).fill('x'.repeat(size)) }));

  const { items } = await withinSize(count, 1, read);

  expect(read.mock.calls.map(([kept]) => kept)).toEqual(asked);
  expect(items).toHaveLength(asked.at(-1) ?? 0);
});

test('a refused replacement is not blamed on a change that may not have happened', () => {
  const { message, nextStep } = wordsFor('conflict');

  expect(message).toBe('Nothing was written.');
  expect(nextStep).toContain('or you did not send how you read it');
  // order_watchlist takes no seen.
  expect(nextStep).toContain('if the tool takes it');
});

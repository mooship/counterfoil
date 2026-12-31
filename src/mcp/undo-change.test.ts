import { expect, test } from 'vitest';
import { acceptedIn, createTestLibrary } from '#application/in-memory/use-cases.ts';
import { undoChangeTool } from './undo-change.ts';

test('an open suggestion in the way is said to be one, and not something newer', async () => {
  const library = createTestLibrary();
  const { id: titleId } = await library.addTitle();
  const item = { titleId, reason: 'You liked slow films' };
  // Two requests at the same moment can leave two open.
  const { save } = library.ports.library;
  library.ports.library.save = async (...writes) => {
    library.ports.library.save = save;
    await library.suggest([item]);
    return save(...writes);
  };
  const { suggestion } = acceptedIn(await library.suggest([item]));
  library.wait(1);
  const { writeId } = acceptedIn(
    await library.resolve([{ suggestionId: suggestion?.id, outcome: 'dismissed' }]),
  );

  const caller = { app: { scopes: ['library:write' as const] }, note: () => {} };
  const answer = await undoChangeTool.call(
    library.ports as unknown as Parameters<typeof undoChangeTool.call>[0],
    caller as unknown as Parameters<typeof undoChangeTool.call>[1],
    { writeId, idempotencyKey: '01a2a558-f400-7000-8000-000000000999' },
    new AbortController().signal,
  );

  const message = 'Nothing was undone, because another suggestion of this title is still open.';
  const nextStep =
    'Tell the owner to answer the open suggestion for this title first. Use resolve_suggestions only with the answer that they give, then undo this again.';
  expect(answer.structuredContent).toMatchObject({
    results: [{ code: 'newer_change', blockedBy: null }],
    refusals: [{ code: 'newer_change', message, nextStep }],
  });
  expect(JSON.stringify(answer.content)).not.toContain('newer depends');
});
